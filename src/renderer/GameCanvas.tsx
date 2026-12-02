import { useEffect, useRef, useState } from 'react';
import { Application, Container, Graphics } from 'pixi.js';
import {
  CAMPUS_SUPPORT_BY_ID,
  EXTERNAL_COOLING_BY_ID,
  HALL_INFRA_BY_ID,
  INTERNAL_COOLING_BY_ID,
  POWER_FACILITY_BY_ID,
  RACK_CATALOG_BY_ID,
} from '@/core/catalog';
import type {
  ContainmentEdge,
  DataHallGrid,
  HallTileKind,
  SimulationState,
} from '@/core/types';
import { AgentRenderer } from './AgentRenderer';
import { CameraController } from './CameraController';
import { CampusRenderer } from './CampusRenderer';
import { DataHallRenderer } from './DataHallRenderer';
import {
  CAMPUS_TILE_H,
  CAMPUS_TILE_W,
  HALL_TILE_H,
  HALL_TILE_W,
  drawIsoBox,
  drawIsoDiamond,
  getFootprintCenterIso,
  getTileEdgeSegment,
  gridToIso,
  isoToTile,
  pickContainmentEdge,
} from './isoMath';
import { OverlayRenderer } from './OverlayRenderer';
import type { GameCanvasProps, PlacementGhost } from './types';

function rectsOverlap(
  ax: number,
  ay: number,
  aw: number,
  ah: number,
  bx: number,
  by: number,
  bw: number,
  bh: number,
): boolean {
  return ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;
}

function isFloorLayerKind(kind: HallTileKind): boolean {
  return (
    kind !== 'busway' &&
    kind !== 'coolant_pipe' &&
    kind !== 'sensor' &&
    kind !== 'fire_suppression'
  );
}

function validateCampusPlacement(
  state: SimulationState,
  ghost: PlacementGhost,
  tx: number,
  ty: number,
): boolean {
  const { width, height, catalogId } = ghost;
  if (tx < 0 || ty < 0 || tx + width > state.campusWidth || ty + height > state.campusHeight) {
    return false;
  }
  for (const b of state.buildings) {
    if (rectsOverlap(tx, ty, width, height, b.x, b.y, b.width, b.height)) {
      return false;
    }
  }
  const powerSpec = POWER_FACILITY_BY_ID[catalogId];
  const coolSpec = EXTERNAL_COOLING_BY_ID[catalogId];
  const supportSpec = CAMPUS_SUPPORT_BY_ID[catalogId];
  const spec = powerSpec ?? coolSpec ?? supportSpec;
  if (!spec) return true;

  if (spec.requiresTechId && !state.research.unlockedTechIds.includes(spec.requiresTechId)) {
    return false;
  }
  if (coolSpec?.coastalOnly && !state.site.seawaterAvailable) return false;
  if (powerSpec?.geothermalOnly && !state.site.geothermalAvailable) return false;
  if (powerSpec?.requiresSmrLicense && !state.regulation.smrLicensed) return false;

  const cost = Math.round(spec.capexUsd * state.site.constructionCostMultiplier);
  if (state.finance.cashUsd < cost) return false;

  return true;
}

function validateHallPlacement(
  state: SimulationState,
  hall: DataHallGrid,
  ghost: PlacementGhost,
  tx: number,
  ty: number,
): boolean {
  if (ghost.containmentMode) {
    return tx >= 0 && ty >= 0 && tx < hall.width && ty < hall.height;
  }
  const { width, height, catalogId, kind } = ghost;
  if (tx < 0 || ty < 0 || tx + width > hall.width || ty + height > hall.height) {
    return false;
  }

  const resolvedKind: HallTileKind = kind ?? 'rack';
  const placingFloor = isFloorLayerKind(resolvedKind);

  for (const existing of hall.tiles) {
    if (!rectsOverlap(tx, ty, width, height, existing.x, existing.y, existing.width, existing.height)) {
      continue;
    }
    if (placingFloor && isFloorLayerKind(existing.kind)) {
      return false;
    }
    if (!placingFloor && existing.kind === resolvedKind) {
      return false;
    }
  }

  const rackSpec = resolvedKind === 'rack' ? RACK_CATALOG_BY_ID[catalogId] : undefined;
  const coolSpec = INTERNAL_COOLING_BY_ID[catalogId];
  const infraSpec = HALL_INFRA_BY_ID[catalogId];
  const spec = rackSpec ?? coolSpec ?? infraSpec;
  if (!spec) return true;

  if (spec.requiresTechId && !state.research.unlockedTechIds.includes(spec.requiresTechId)) {
    return false;
  }
  if (rackSpec?.requiresLightsOut && !hall.isSealedLightsOut && hall.era < 4) {
    return false;
  }
  const isGpuRack =
    rackSpec &&
    (rackSpec.id === 'rack_ai_train_100kw' ||
      rackSpec.id === 'rack_ai_infer_50kw' ||
      rackSpec.id === 'rack_immersion_200kw');
  const cost = Math.round(spec.capexUsd * (isGpuRack ? state.gpuPriceMultiplier : 1));
  if (state.finance.cashUsd < cost) return false;

  return true;
}

function resolveActiveHall(state: SimulationState, activeHallId: string | null): DataHallGrid | null {
  if (activeHallId && state.halls[activeHallId]) {
    return state.halls[activeHallId];
  }
  const first = Object.values(state.halls)[0];
  return first ?? null;
}

/**
 * Full-viewport React wrapper hosting the PixiJS v8 2D Isometric Renderer.
 * - StrictMode-safe async init/destroy (zero leaked WebGL contexts)
 * - Smooth camera pan/zoom/focus across Campus (Macro) and Data Hall (Micro)
 * - Placement ghost preview with green/red engineering validation
 * - Click-to-select, double-click Data Hall to enter Micro view, warning-badge jump
 */
export function GameCanvas(props: GameCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const propsRef = useRef<GameCanvasProps>(props);
  propsRef.current = props;

  const [webglError, setWebglError] = useState<string | null>(null);
  const [zoomHint, setZoomHint] = useState<'enter_hall' | 'exit_hall' | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let aborted = false;
    let app: Application | null = null;
    let resizeObserver: ResizeObserver | null = null;

    const camera = new CameraController();
    const worldContainer = new Container();
    const campusRenderer = new CampusRenderer();
    const hallRenderer = new DataHallRenderer();
    const overlayRenderer = new OverlayRenderer();
    const agentRenderer = new AgentRenderer();
    const ghostLayer = new Graphics();

    worldContainer.addChild(
      campusRenderer.root,
      hallRenderer.root,
      overlayRenderer.root,
      agentRenderer.root,
      ghostLayer,
    );

    let lastScaleKey = '';
    let lastSiteId = '';
    let lastFocusSeq = -1;
    let elapsedSec = 0;

    let hoveredTile: { x: number; y: number; fracX: number; fracY: number } | null = null;
    let hoveredBuildingId: string | null = null;
    let pointerButton = -1;
    let lastClickTime = 0;
    let lastClickBuildingId: string | null = null;

    const getCanvasLocalPoint = (e: MouseEvent | PointerEvent | WheelEvent) => {
      const rect = container.getBoundingClientRect();
      return {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
      };
    };

    const syncCameraContextIfChanged = (p: GameCanvasProps) => {
      const activeHall = resolveActiveHall(p.state, p.activeHallId);
      const scaleKey =
        p.cameraScale === 'hall' && activeHall ? `hall:${activeHall.hallId}` : 'campus';

      if (p.state.siteId !== lastSiteId) {
        lastSiteId = p.state.siteId;
        lastScaleKey = '';
        camera.resetSavedViews();
      }

      if (scaleKey !== lastScaleKey) {
        lastScaleKey = scaleKey;
        if (p.cameraScale === 'campus') {
          let focusGx = p.state.campusWidth * 0.5;
          let focusGy = p.state.campusHeight * 0.5;
          if (p.state.buildings.length > 0) {
            let minX = Infinity;
            let minY = Infinity;
            let maxX = -Infinity;
            let maxY = -Infinity;
            for (const b of p.state.buildings) {
              if (b.x < minX) minX = b.x;
              if (b.y < minY) minY = b.y;
              if (b.x + b.width > maxX) maxX = b.x + b.width;
              if (b.y + b.height > maxY) maxY = b.y + b.height;
            }
            focusGx = (minX + maxX) * 0.5;
            focusGy = (minY + maxY) * 0.5;
          }
          const center = gridToIso(focusGx, focusGy, CAMPUS_TILE_W, CAMPUS_TILE_H);
          // Slight vertical offset (-16px) accounts for extruded building height & top/bottom HUD chrome
          camera.switchContext('campus', null, center.x, center.y - 16, 0.9);
        } else if (activeHall) {
          const center = gridToIso(
            activeHall.width * 0.5,
            activeHall.height * 0.5,
            HALL_TILE_W,
            HALL_TILE_H,
          );
          camera.switchContext('hall', activeHall.hallId, center.x, center.y - 12, 1.02);
        }
      }

      if (p.focusRequest && p.focusRequest.seq !== lastFocusSeq) {
        lastFocusSeq = p.focusRequest.seq;
        const tw = p.focusRequest.scale === 'campus' ? CAMPUS_TILE_W : HALL_TILE_W;
        const th = p.focusRequest.scale === 'campus' ? CAMPUS_TILE_H : HALL_TILE_H;
        const pt = gridToIso(p.focusRequest.x + 0.5, p.focusRequest.y + 0.5, tw, th);
        camera.focusOn(pt.x, pt.y);
      }
    };

    const drawPlacementGhost = (p: GameCanvasProps, timeSec: number) => {
      ghostLayer.clear();
      const ghost = p.placementGhost;
      if (!ghost || !hoveredTile) return;
      if (ghost.scale !== p.cameraScale) return;

      const pulse = 0.7 + 0.3 * Math.sin(timeSec * 7);

      if (p.cameraScale === 'campus') {
        const valid = validateCampusPlacement(p.state, ghost, hoveredTile.x, hoveredTile.y);
        const fillColor = valid ? 0x10b981 : 0xef4444;
        const strokeColor = valid ? 0x34d399 : 0xf87171;
        drawIsoBox(
          ghostLayer,
          hoveredTile.x,
          hoveredTile.y,
          ghost.width,
          ghost.height,
          18,
          CAMPUS_TILE_W,
          CAMPUS_TILE_H,
          {
            top: fillColor,
            left: fillColor,
            right: fillColor,
            stroke: strokeColor,
            strokeAlpha: pulse,
            alpha: 0.36,
          },
        );
        drawIsoDiamond(
          ghostLayer,
          hoveredTile.x,
          hoveredTile.y,
          ghost.width,
          ghost.height,
          CAMPUS_TILE_W,
          CAMPUS_TILE_H,
          fillColor,
          0.18,
          strokeColor,
          0.95,
          2.2,
        );
      } else {
        const hall = resolveActiveHall(p.state, p.activeHallId);
        if (!hall) return;
        const valid = validateHallPlacement(p.state, hall, ghost, hoveredTile.x, hoveredTile.y);
        const fillColor = valid ? 0x10b981 : 0xef4444;
        const strokeColor = valid ? 0x34d399 : 0xf87171;

        if (ghost.containmentMode) {
          if (valid) {
            const edge: ContainmentEdge = pickContainmentEdge(hoveredTile.fracX, hoveredTile.fracY);
            const [p1, p2] = getTileEdgeSegment(
              hoveredTile.x,
              hoveredTile.y,
              edge,
              HALL_TILE_W,
              HALL_TILE_H,
            );
            const wallH = 32;
            ghostLayer
              .poly([p1.x, p1.y, p2.x, p2.y, p2.x, p2.y - wallH, p1.x, p1.y - wallH])
              .fill({ color: 0x38bdf8, alpha: 0.45 * pulse })
              .stroke({ width: 2.5, color: 0x7dd3fc, alpha: 0.95 });
          }
        } else {
          drawIsoBox(
            ghostLayer,
            hoveredTile.x + 0.08,
            hoveredTile.y + 0.08,
            ghost.width - 0.16,
            ghost.height - 0.16,
            ghost.kind === 'busway' || ghost.kind === 'coolant_pipe' ? 6 : 26,
            HALL_TILE_W,
            HALL_TILE_H,
            {
              top: fillColor,
              left: fillColor,
              right: fillColor,
              stroke: strokeColor,
              strokeAlpha: pulse,
              alpha: 0.38,
            },
            ghost.kind === 'busway' ? 36 : 0,
          );
          drawIsoDiamond(
            ghostLayer,
            hoveredTile.x,
            hoveredTile.y,
            ghost.width,
            ghost.height,
            HALL_TILE_W,
            HALL_TILE_H,
            fillColor,
            0.2,
            strokeColor,
            0.95,
            2,
          );

          // Show airflow / facing arrow for rotatable equipment
          if (ghost.kind === 'crac' || ghost.kind === 'crah' || ghost.kind === 'rack') {
            const c = getFootprintCenterIso(
              hoveredTile.x,
              hoveredTile.y,
              ghost.width,
              ghost.height,
              HALL_TILE_W,
              HALL_TILE_H,
            );
            const dv =
              ghost.rotation === 0
                ? { dx: 0, dy: -0.7 }
                : ghost.rotation === 90
                  ? { dx: 0.7, dy: 0 }
                  : ghost.rotation === 180
                    ? { dx: 0, dy: 0.7 }
                    : { dx: -0.7, dy: 0 };
            const tip = gridToIso(
              hoveredTile.x + ghost.width * 0.5 + dv.dx,
              hoveredTile.y + ghost.height * 0.5 + dv.dy,
              HALL_TILE_W,
              HALL_TILE_H,
            );
            ghostLayer
              .moveTo(c.x, c.y - 28)
              .lineTo(tip.x, tip.y - 28)
              .stroke({ width: 2.5, color: 0x38bdf8, alpha: 0.95 });
          }
        }
      }
    };

    const handlePointerDown = (e: PointerEvent) => {
      const pt = getCanvasLocalPoint(e);
      pointerButton = e.button;
      const p = propsRef.current;

      // Pan with left button (when not placing) or middle/right button (anytime)
      if (e.button === 1 || e.button === 2 || (e.button === 0 && !p.placementGhost)) {
        camera.startDrag(pt.x, pt.y);
      }
    };

    const handlePointerMove = (e: PointerEvent) => {
      const pt = getCanvasLocalPoint(e);
      const p = propsRef.current;

      if (camera.getIsDragging()) {
        camera.moveDrag(pt.x, pt.y);
      }

      const world = camera.screenToWorld(pt.x, pt.y);
      const tw = p.cameraScale === 'campus' ? CAMPUS_TILE_W : HALL_TILE_W;
      const th = p.cameraScale === 'campus' ? CAMPUS_TILE_H : HALL_TILE_H;
      const tile = isoToTile(world.x, world.y, tw, th);
      hoveredTile = tile;

      if (p.cameraScale === 'campus') {
        const b = campusRenderer.hitTestBuilding(tile.x, tile.y, world.x, world.y);
        hoveredBuildingId = b ? b.id : null;
      } else {
        hoveredBuildingId = null;
      }
    };

    const handlePointerUp = (e: PointerEvent) => {
      const pt = getCanvasLocalPoint(e);
      const wasDrag = camera.endDrag();
      const btn = pointerButton;
      pointerButton = -1;

      if (wasDrag) return;
      const p = propsRef.current;

      // Right-click cancels placement or clears selection
      if (btn === 2) {
        if (p.placementGhost) {
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        } else {
          p.onSelectTarget(null);
        }
        return;
      }

      if (btn !== 0) return;

      const world = camera.screenToWorld(pt.x, pt.y);
      const tw = p.cameraScale === 'campus' ? CAMPUS_TILE_W : HALL_TILE_W;
      const th = p.cameraScale === 'campus' ? CAMPUS_TILE_H : HALL_TILE_H;
      const tile = isoToTile(world.x, world.y, tw, th);

      // Placement mode click
      if (p.placementGhost && p.placementGhost.scale === p.cameraScale) {
        if (p.cameraScale === 'hall') {
          const hall = resolveActiveHall(p.state, p.activeHallId);
          if (!hall) return;
          if (p.placementGhost.containmentMode) {
            if (tile.x >= 0 && tile.y >= 0 && tile.x < hall.width && tile.y < hall.height) {
              const edge = pickContainmentEdge(tile.fracX, tile.fracY);
              p.onToggleContainmentEdge?.(hall.hallId, tile.x, tile.y, edge);
            }
          } else {
            p.onPlaceAt('hall', tile.x, tile.y, hall.hallId);
          }
        } else {
          p.onPlaceAt('campus', tile.x, tile.y);
        }
        return;
      }

      // Selection / Inspection / Enter Hall mode
      if (p.cameraScale === 'campus') {
        // 1. Clicking a warning badge on a Data Hall jumps directly into that hall!
        const warnHit = campusRenderer.hitTestWarningBadge(world.x, world.y);
        if (warnHit) {
          if (warnHit.linkedHallId) {
            p.onEnterHall(warnHit.linkedHallId);
          } else {
            p.onSelectTarget({ scale: 'campus', entityId: warnHit.buildingId });
          }
          return;
        }

        // 2. Clicking a Data Hall mini status badge
        const now = performance.now();
        const badgeHit = campusRenderer.hitTestHallBadge(world.x, world.y);
        if (badgeHit) {
          if (lastClickBuildingId === badgeHit.buildingId && now - lastClickTime < 380) {
            lastClickTime = 0;
            p.onEnterHall(badgeHit.hallId);
          } else {
            lastClickTime = now;
            lastClickBuildingId = badgeHit.buildingId;
            p.onSelectTarget({ scale: 'campus', entityId: badgeHit.buildingId, hallId: badgeHit.hallId });
          }
          return;
        }

        // 3. Clicking a building footprint/body
        const hitBldg = campusRenderer.hitTestBuilding(tile.x, tile.y, world.x, world.y);
        if (hitBldg) {
          if (
            hitBldg.kind === 'data_hall' &&
            hitBldg.linkedHallId &&
            lastClickBuildingId === hitBldg.id &&
            now - lastClickTime < 380
          ) {
            lastClickTime = 0;
            p.onEnterHall(hitBldg.linkedHallId);
          } else {
            lastClickTime = now;
            lastClickBuildingId = hitBldg.id;
            p.onSelectTarget({
              scale: 'campus',
              entityId: hitBldg.id,
              hallId: hitBldg.linkedHallId,
            });
          }
        } else {
          lastClickBuildingId = null;
          p.onSelectTarget(null);
        }
      } else {
        const hall = resolveActiveHall(p.state, p.activeHallId);
        if (!hall) return;
        const entity = hallRenderer.hitTestTileEntity(tile.x, tile.y, hall, p.hallLayer);
        if (entity) {
          p.onSelectTarget({ scale: 'hall', entityId: entity.id, hallId: hall.hallId });
        } else {
          p.onSelectTarget(null);
        }
      }
    };

    const handlePointerLeave = () => {
      camera.endDrag();
      hoveredTile = null;
      hoveredBuildingId = null;
    };

    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      const pt = getCanvasLocalPoint(e);
      camera.zoomAt(pt.x, pt.y, e.deltaY);
      setZoomHint(camera.getZoomThresholdHint());
    };

    const handleContextMenu = (e: MouseEvent) => {
      e.preventDefault();
    };

    container.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    container.addEventListener('pointerleave', handlePointerLeave);
    container.addEventListener('wheel', handleWheel, { passive: false });
    container.addEventListener('contextmenu', handleContextMenu);

    const initPixi = async () => {
      try {
        const instance = new Application();
        await instance.init({
          resizeTo: container,
          antialias: true,
          backgroundColor: 0x090d14,
          resolution: Math.min(window.devicePixelRatio || 1, 2),
          autoDensity: true,
        });

        if (aborted) {
          instance.destroy(true, { children: true });
          return;
        }

        app = instance;
        app.canvas.style.display = 'block';
        app.canvas.style.width = '100%';
        app.canvas.style.height = '100%';
        container.appendChild(app.canvas);
        app.stage.addChild(worldContainer);

        const rect = container.getBoundingClientRect();
        camera.setViewport(rect.width || 1280, rect.height || 720);
        syncCameraContextIfChanged(propsRef.current);

        resizeObserver = new ResizeObserver((entries) => {
          for (const entry of entries) {
            const { width, height } = entry.contentRect;
            if (width > 0 && height > 0) {
              camera.setViewport(width, height);
            }
          }
        });
        resizeObserver.observe(container);

        app.ticker.add((ticker) => {
          if (aborted) return;
          const dtSec = Math.min(0.1, ticker.deltaMS / 1000);
          elapsedSec += dtSec;

          const p = propsRef.current;
          syncCameraContextIfChanged(p);
          camera.update(dtSec, worldContainer);

          const activeHall = resolveActiveHall(p.state, p.activeHallId);

          if (p.cameraScale === 'campus') {
            campusRenderer.root.visible = true;
            hallRenderer.root.visible = false;
            const selBldg =
              p.selectedTarget?.scale === 'campus' ? p.selectedTarget.entityId : null;
            campusRenderer.render(p.state, selBldg, hoveredBuildingId, elapsedSec);
            overlayRenderer.render(p.overlayMode, 'campus', p.state, null, elapsedSec);
            agentRenderer.render(p.state, 'campus', null, dtSec, elapsedSec);
          } else {
            campusRenderer.root.visible = false;
            hallRenderer.root.visible = Boolean(activeHall);
            if (activeHall) {
              const selEntity =
                p.selectedTarget?.scale === 'hall' ? p.selectedTarget.entityId : null;
              hallRenderer.render(
                activeHall,
                p.state,
                p.hallLayer,
                selEntity,
                hoveredTile ? { x: hoveredTile.x, y: hoveredTile.y } : null,
                elapsedSec,
              );
              overlayRenderer.render(p.overlayMode, 'hall', p.state, activeHall, elapsedSec);
              agentRenderer.render(p.state, 'hall', activeHall.hallId, dtSec, elapsedSec);
            }
          }

          drawPlacementGhost(p, elapsedSec);
        });
      } catch (err) {
        if (!aborted) {
          setWebglError(
            err instanceof Error ? err.message : 'WebGL / PixiJS 2D Isometric Renderer 초기화 실패',
          );
        }
      }
    };

    void initPixi();

    return () => {
      aborted = true;
      container.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      container.removeEventListener('pointerleave', handlePointerLeave);
      container.removeEventListener('wheel', handleWheel);
      container.removeEventListener('contextmenu', handleContextMenu);

      if (resizeObserver) {
        resizeObserver.disconnect();
        resizeObserver = null;
      }

      if (app) {
        app.destroy(true, { children: true });
        app = null;
      } else {
        campusRenderer.destroy();
        hallRenderer.destroy();
        overlayRenderer.destroy();
        agentRenderer.destroy();
        ghostLayer.destroy();
        worldContainer.destroy({ children: true });
      }
    };
  }, []);

  // Graceful fallback if WebGL context is unavailable
  if (webglError) {
    return (
      <div className="relative flex h-full w-full items-center justify-center bg-[#090d14] text-slate-300 select-none">
        <div className="max-w-md rounded-lg border border-amber-500/40 bg-slate-950/90 p-5 text-center space-y-2">
          <div className="font-mono text-xs uppercase tracking-widest text-amber-400">
            WebGL Renderer Fallback
          </div>
          <p className="text-sm text-slate-200">
            2D 아이소메트릭 캔버스를 초기화할 수 없습니다. 시뮬레이션 HUD는 계속 작동합니다.
          </p>
          <p className="font-mono text-[11px] text-slate-500">{webglError}</p>
        </div>
      </div>
    );
  }

  const cursorClass = props.placementGhost
    ? 'cursor-crosshair'
    : 'cursor-grab active:cursor-grabbing';

  return (
    <div
      ref={containerRef}
      className={`relative h-full w-full overflow-hidden bg-[#090d14] select-none ${cursorClass}`}
      data-testid="game-canvas"
      data-scale={props.cameraScale}
    >
      {/* Subtle dual-scale zoom threshold hint pill */}
      {zoomHint === 'enter_hall' && props.cameraScale === 'campus' && (
        <button
          type="button"
          onClick={() => {
            const firstHall = Object.values(props.state.halls)[0];
            if (firstHall) props.onEnterHall(firstHall.hallId);
            setZoomHint(null);
          }}
          className="pointer-events-auto absolute bottom-20 left-1/2 -translate-x-1/2 rounded-full border border-cyan-500/50 bg-slate-950/85 px-3.5 py-1 font-mono text-xs text-cyan-300 shadow-lg backdrop-blur hover:bg-cyan-950/80 transition"
        >
          데이터홀 내부로 진입 (더블클릭 또는 Tab)
        </button>
      )}
      {zoomHint === 'exit_hall' && props.cameraScale === 'hall' && (
        <button
          type="button"
          onClick={() => {
            props.onExitHall();
            setZoomHint(null);
          }}
          className="pointer-events-auto absolute bottom-20 left-1/2 -translate-x-1/2 rounded-full border border-cyan-500/50 bg-slate-950/85 px-3.5 py-1 font-mono text-xs text-cyan-300 shadow-lg backdrop-blur hover:bg-cyan-950/80 transition"
        >
          캠퍼스 외부 뷰로 복귀 (Tab)
        </button>
      )}
    </div>
  );
}
