import { Container, Graphics, Text } from 'pixi.js';
import {
  ContainmentBit,
  type DataHallGrid,
  type HallLayer,
  type HallTileEntity,
  type RobotUnit,
  type SimulationState,
} from '@/core/types';
import {
  HALL_TILE_H,
  HALL_TILE_W,
  clamp,
  coolantTempToColor,
  drawIsoBox,
  drawIsoDiamond,
  drawIsoShadow,
  getFootprintCenterIso,
  getFootprintIsoCorners,
  getTileEdgeSegment,
  gridToIso,
} from './isoMath';

const BUS_A_COLOR = 0x06b6d4; // Cyan
const BUS_B_COLOR = 0xf97316; // Orange

/**
 * Renders the Micro 1×1m Isometric Data Hall View:
 * - Raised floor grid & concrete industrial enclosure walls
 * - 3 Layer Modes: 'equipment' | 'floor_pipes' | 'ceiling_power'
 * - Detailed server racks (with LED/load bars & heat glow), CRAC/CRAH, CDU, immersion, PDU, UPS, etc.
 * - N/E/S/W containment barrier glass walls
 * - Underfloor chilled-water/coolant pipes & overhead Bus A/B busways
 * - Fire & leak animated indicators
 * - Moody dark Lights-Out atmosphere with N2 tint & sweeping blue robot headlights
 */
export class DataHallRenderer {
  public readonly root = new Container();

  private readonly floorLayer = new Graphics();
  private readonly subFloorPipeLayer = new Graphics();
  private readonly equipmentLayer = new Graphics();
  private readonly containmentLayer = new Graphics();
  private readonly ceilingPowerLayer = new Graphics();
  private readonly hazardLayer = new Graphics();
  private readonly lightsOutLayer = new Graphics();
  private readonly selectionLayer = new Graphics();
  private readonly headerLabel: Text;

  private cachedFloorKey = '';

  constructor() {
    this.headerLabel = new Text({
      text: '',
      style: {
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
        fontSize: 12,
        fontWeight: '700',
        fill: 0x94a3b8,
        letterSpacing: 1.5,
      },
    });
    this.headerLabel.anchor.set(0.5, 1);

    this.root.addChild(
      this.floorLayer,
      this.subFloorPipeLayer,
      this.equipmentLayer,
      this.containmentLayer,
      this.ceilingPowerLayer,
      this.hazardLayer,
      this.lightsOutLayer,
      this.selectionLayer,
      this.headerLabel,
    );
  }

  public render(
    hall: DataHallGrid,
    state: SimulationState,
    hallLayer: HallLayer,
    selectedEntityId: string | null,
    hoveredTile: { x: number; y: number } | null,
    timeSec: number,
  ): void {
    const lightsOut = hall.isSealedLightsOut;

    // 1. Static raised-floor & walls (rebuilt when hall dimensions, layer, or Lights-Out changes)
    const floorKey = `${hall.hallId}:${hall.width}x${hall.height}:${hallLayer}:${lightsOut ? 1 : 0}`;
    if (floorKey !== this.cachedFloorKey) {
      this.cachedFloorKey = floorKey;
      this.drawFloorAndWalls(hall, hallLayer, lightsOut);
    }

    // Update stencil header label cleanly only when text changes
    const headerStr = `${hall.name.toUpperCase()}  •  ${hall.width}×${hall.height}m  •  TIER ${hall.hallTier}${
      lightsOut ? '  •  LIGHTS-OUT N2 SEALED' : ''
    }`;
    if (this.headerLabel.text !== headerStr) {
      this.headerLabel.text = headerStr;
      this.headerLabel.style.fill = lightsOut ? 0x38bdf8 : 0x94a3b8;
    }
    const northCorner = gridToIso(0, 0, HALL_TILE_W, HALL_TILE_H);
    this.headerLabel.position.set(northCorner.x, northCorner.y - 46);

    // 2. Underfloor coolant pipes (highlighted in 'floor_pipes', subtle in 'equipment')
    this.drawUnderfloorPipes(hall, hallLayer, timeSec);

    // 3. Floor equipment (full crisp in 'equipment', ghosted in 'floor_pipes' / 'ceiling_power')
    const equipAlpha = hallLayer === 'equipment' ? 1 : hallLayer === 'floor_pipes' ? 0.22 : 0.28;
    this.drawFloorEquipment(hall, equipAlpha, lightsOut, timeSec);

    // 4. Containment barrier walls (N/E/S/W bitmask)
    this.drawContainmentWalls(hall, hallLayer === 'equipment' ? 0.9 : 0.35);

    // 5. Overhead ceiling Bus A/B busways & sensors
    this.drawCeilingPower(hall, hallLayer, timeSec);

    // 6. Animated fire & leak indicators
    this.drawHazards(hall, timeSec);

    // 7. Moody Lights-Out dark atmosphere & sweeping blue robot headlights
    this.drawLightsOutAtmosphere(hall, state.robots, timeSec);

    // 8. Selection & hover tile highlight
    this.drawSelectionAndHover(hall, selectedEntityId, hoveredTile, timeSec);
  }

  /**
   * Picks the best HallTileEntity at (tileX, tileY) respecting active HallLayer priority.
   */
  public hitTestTileEntity(
    tileX: number,
    tileY: number,
    hall: DataHallGrid,
    hallLayer: HallLayer,
  ): HallTileEntity | null {
    const matches = hall.tiles.filter(
      (t) => tileX >= t.x && tileX < t.x + t.width && tileY >= t.y && tileY < t.y + t.height,
    );
    if (matches.length === 0) return null;
    if (matches.length === 1) return matches[0];

    const scoreKind = (kind: HallTileEntity['kind']): number => {
      if (hallLayer === 'ceiling_power') {
        if (kind === 'busway') return 10;
        if (kind === 'sensor' || kind === 'fire_suppression') return 8;
        if (kind === 'pdu' || kind === 'ups') return 6;
        return 2;
      }
      if (hallLayer === 'floor_pipes') {
        if (kind === 'coolant_pipe') return 10;
        if (kind === 'cdu' || kind === 'immersion_hx') return 8;
        return 2;
      }
      // 'equipment' mode
      if (kind === 'rack' || kind === 'crac' || kind === 'crah' || kind === 'cdu' || kind === 'immersion_hx') {
        return 10;
      }
      if (kind === 'pdu' || kind === 'ups' || kind === 'robot_dock' || kind === 'containment_door') {
        return 8;
      }
      return 3;
    };

    matches.sort((a, b) => scoreKind(b.kind) - scoreKind(a.kind));
    return matches[0];
  }

  // ============================================================================
  // 1. Raised Floor & Back Walls
  // ============================================================================

  private drawFloorAndWalls(hall: DataHallGrid, hallLayer: HallLayer, lightsOut: boolean): void {
    const g = this.floorLayer;
    g.clear();
    const tw = HALL_TILE_W;
    const th = HALL_TILE_H;
    const w = hall.width;
    const h = hall.height;

    const floorBase = lightsOut
      ? 0x0b1220
      : hallLayer === 'floor_pipes'
        ? 0x0d1824
        : 0x182230;
    const floorAlt = lightsOut
      ? 0x0e1728
      : hallLayer === 'floor_pipes'
        ? 0x102030
        : 0x1d2939;
    const wallHeight = 36;

    // Raised-floor plenum slab depth
    drawIsoBox(
      g,
      0,
      0,
      w,
      h,
      14,
      tw,
      th,
      {
        top: floorBase,
        left: 0x0f172a,
        right: 0x090d14,
        stroke: lightsOut ? 0x0284c7 : 0x334155,
        strokeAlpha: 0.7,
      },
      -14,
    );

    // Back-left (West: x=0, y=0..h) & Back-right (North: y=0, x=0..w) interior concrete walls
    const n = gridToIso(0, 0, tw, th);
    const e = gridToIso(w, 0, tw, th);
    const wPt = gridToIso(0, h, tw, th);

    // West interior wall
    g.poly([
      wPt.x,
      wPt.y,
      n.x,
      n.y,
      n.x,
      n.y - wallHeight,
      wPt.x,
      wPt.y - wallHeight,
    ]).fill({ color: lightsOut ? 0x0a1322 : 0x1e293b, alpha: 0.95 });
    // North interior wall
    g.poly([
      n.x,
      n.y,
      e.x,
      e.y,
      e.x,
      e.y - wallHeight,
      n.x,
      n.y - wallHeight,
    ]).fill({ color: lightsOut ? 0x070e1a : 0x162030, alpha: 0.95 });

    // Wall top industrial steel trim & subtle N2 cyan light strip
    const trimColor = lightsOut ? 0x0ea5e9 : 0x475569;
    g.moveTo(wPt.x, wPt.y - wallHeight)
      .lineTo(n.x, n.y - wallHeight)
      .lineTo(e.x, e.y - wallHeight)
      .stroke({ width: 2.2, color: trimColor, alpha: lightsOut ? 0.85 : 0.72 });

    // Glowing architectural cyan LED cove strip along interior back walls
    const coveColor = lightsOut ? 0x0284c7 : 0x38bdf8;
    g.moveTo(wPt.x, wPt.y - wallHeight + 6)
      .lineTo(n.x, n.y - wallHeight + 6)
      .lineTo(e.x, e.y - wallHeight + 6)
      .stroke({ width: 1.5, color: coveColor, alpha: lightsOut ? 0.65 : 0.32 });

    // Industrial steel structural wall pilasters every 3 tiles
    for (let y = 2; y < h; y += 3) {
      const p = gridToIso(0, y, tw, th);
      g.moveTo(p.x, p.y)
        .lineTo(p.x, p.y - wallHeight)
        .stroke({ width: 2.5, color: lightsOut ? 0x0f172a : 0x334155, alpha: 0.85 });
    }
    for (let x = 2; x < w; x += 3) {
      const p = gridToIso(x, 0, tw, th);
      g.moveTo(p.x, p.y)
        .lineTo(p.x, p.y - wallHeight)
        .stroke({ width: 2.5, color: lightsOut ? 0x090d16 : 0x263244, alpha: 0.85 });
    }

    // Raised floor 1x1m alternating tile pattern & perforated cold-aisle vent grates
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if ((x + y) % 2 === 1) {
          drawIsoDiamond(g, x, y, 1, 1, tw, th, floorAlt, 0.78);
        }
        // Subtle metallic floor vent perforation cluster every alternate aisle
        if (hallLayer !== 'floor_pipes' && x % 2 === 1 && y % 2 === 0) {
          const c = gridToIso(x + 0.5, y + 0.5, tw, th);
          const dotColor = lightsOut ? 0x1e3a5f : 0x475569;
          g.circle(c.x - 4, c.y, 1.1).fill({ color: dotColor, alpha: 0.55 });
          g.circle(c.x, c.y - 2, 1.1).fill({ color: dotColor, alpha: 0.55 });
          g.circle(c.x + 4, c.y, 1.1).fill({ color: dotColor, alpha: 0.55 });
          g.circle(c.x, c.y + 2, 1.1).fill({ color: dotColor, alpha: 0.55 });
        }
      }
    }

    // Crisp 1x1m tile grid lines
    for (let x = 0; x <= w; x++) {
      const a = gridToIso(x, 0, tw, th);
      const b = gridToIso(x, h, tw, th);
      g.moveTo(a.x, a.y).lineTo(b.x, b.y);
    }
    for (let y = 0; y <= h; y++) {
      const a = gridToIso(0, y, tw, th);
      const b = gridToIso(w, y, tw, th);
      g.moveTo(a.x, a.y).lineTo(b.x, b.y);
    }
    g.stroke({
      width: 1,
      color: hallLayer === 'floor_pipes' ? 0x0ea5e9 : lightsOut ? 0x1e3a5f : 0x334155,
      alpha: hallLayer === 'floor_pipes' ? 0.35 : 0.42,
    });
  }

  // ============================================================================
  // 2. Underfloor Coolant Pipes (floor_pipes layer)
  // ============================================================================

  private drawUnderfloorPipes(hall: DataHallGrid, hallLayer: HallLayer, timeSec: number): void {
    const g = this.subFloorPipeLayer;
    g.clear();
    const tw = HALL_TILE_W;
    const th = HALL_TILE_H;
    const isFocused = hallLayer === 'floor_pipes';
    const alpha = isFocused ? 0.95 : 0.25;

    // Collect pipe & liquid-cooling connected tile positions
    const pipeMap = new Set<string>();
    const pipeEntities: HallTileEntity[] = [];
    for (const t of hall.tiles) {
      if (t.kind === 'coolant_pipe' || t.kind === 'cdu' || t.kind === 'immersion_hx') {
        pipeEntities.push(t);
        for (let dy = 0; dy < t.height; dy++) {
          for (let dx = 0; dx < t.width; dx++) {
            pipeMap.add(`${t.x + dx},${t.y + dy}`);
          }
        }
      }
    }

    if (pipeEntities.length === 0) return;

    const dirs = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ];

    for (const t of pipeEntities) {
      for (let dy = 0; dy < t.height; dy++) {
        for (let dx = 0; dx < t.width; dx++) {
          const tx = t.x + dx;
          const ty = t.y + dy;
          const idx = ty * hall.width + tx;
          const temp = hall.coolantTemp[idx] ?? 18;
          const flow = hall.coolantFlow[idx] ?? 0;
          const supplyColor = coolantTempToColor(Math.min(28, temp));
          const returnColor = coolantTempToColor(Math.max(32, temp + 8));
          const c = gridToIso(tx + 0.5, ty + 0.5, tw, th);

          // Highlight underfloor trench diamond in floor_pipes mode
          if (isFocused) {
            drawIsoDiamond(g, tx + 0.08, ty + 0.08, 0.84, 0.84, tw, th, 0x0c4a6e, 0.28, supplyColor, 0.35, 1);
          }

          // Twin parallel pipes (cold supply + warm return)
          let hasNeighbor = false;
          for (const [ox, oy] of dirs) {
            if (pipeMap.has(`${tx + ox},${ty + oy}`)) {
              hasNeighbor = true;
              const nc = gridToIso(tx + 0.5 + ox * 0.5, ty + 0.5 + oy * 0.5, tw, th);
              // Supply line
              g.moveTo(c.x - 2, c.y - 2).lineTo(nc.x - 2, nc.y - 2).stroke({
                width: isFocused ? 4 : 2.5,
                color: supplyColor,
                alpha,
              });
              // Return line
              g.moveTo(c.x + 2, c.y + 2).lineTo(nc.x + 2, nc.y + 2).stroke({
                width: isFocused ? 3.5 : 2,
                color: returnColor,
                alpha: alpha * 0.85,
              });

              // Animated coolant flow droplet pulse when focused
              if (isFocused && flow > 0.05) {
                const phase = (timeSec * (1.2 + Math.min(3, flow * 0.5)) + (tx + ty) * 0.17) % 1;
                const fx = c.x + (nc.x - c.x) * phase;
                const fy = c.y + (nc.y - c.y) * phase;
                g.circle(fx - 2, fy - 2, 2.5).fill({ color: 0xe0f2fe, alpha: 0.9 });
              }
            }
          }

          // Joint manifold hub
          g.circle(c.x, c.y, hasNeighbor ? (isFocused ? 4.5 : 3) : 5).fill({
            color: supplyColor,
            alpha,
          });
        }
      }
    }
  }

  // ============================================================================
  // 3. Floor Equipment (Racks, CRAC/CRAH, CDU, Immersion, PDU, UPS, etc.)
  // ============================================================================

  private drawFloorEquipment(
    hall: DataHallGrid,
    alpha: number,
    lightsOut: boolean,
    timeSec: number,
  ): void {
    const g = this.equipmentLayer;
    g.clear();

    const floorTiles = hall.tiles
      .filter(
        (t) =>
          t.kind !== 'busway' &&
          t.kind !== 'coolant_pipe' &&
          t.kind !== 'sensor' &&
          t.kind !== 'fire_suppression',
      )
      .sort((a, b) => a.x + a.y + (a.width + a.height) * 0.5 - (b.x + b.y + (b.width + b.height) * 0.5));

    for (const t of floorTiles) {
      this.drawSingleFloorEntity(g, t, hall, alpha, lightsOut, timeSec);
    }
  }

  private drawSingleFloorEntity(
    g: Graphics,
    t: HallTileEntity,
    hall: DataHallGrid,
    alpha: number,
    lightsOut: boolean,
    timeSec: number,
  ): void {
    const tw = HALL_TILE_W;
    const th = HALL_TILE_H;

    drawIsoShadow(g, t.x + 0.08, t.y + 0.08, t.width - 0.16, t.height - 0.16, tw, th, 3, 0.25 * alpha);

    switch (t.kind) {
      case 'rack':
        this.drawServerRack(g, t, hall, alpha, lightsOut, timeSec);
        break;
      case 'crac':
      case 'crah':
        this.drawAirHandler(g, t, alpha, timeSec);
        break;
      case 'cdu':
        this.drawCdu(g, t, alpha, timeSec);
        break;
      case 'immersion_hx':
        this.drawImmersionHx(g, t, alpha, timeSec);
        break;
      case 'pdu':
        this.drawPdu(g, t, alpha, timeSec);
        break;
      case 'ups':
        this.drawUps(g, t, alpha, timeSec);
        break;
      case 'containment_door':
        this.drawContainmentDoor(g, t, alpha);
        break;
      case 'robot_dock':
        this.drawRobotDock(g, t, alpha, timeSec);
        break;
    }
  }

  private drawServerRack(
    g: Graphics,
    t: HallTileEntity,
    hall: DataHallGrid,
    alpha: number,
    lightsOut: boolean,
    timeSec: number,
  ): void {
    const tw = HALL_TILE_W;
    const th = HALL_TILE_H;
    const idx = t.y * hall.width + t.x;
    const tileTemp = Math.max(t.tempC, hall.airTemp[idx] ?? t.tempC);
    const loadRatio = t.ratedKw > 0 ? clamp(t.currentLoadKw / t.ratedKw, 0, 1) : 0;

    const isImmersion = t.catalogId.includes('immersion');
    const isAiGpu = t.catalogId.includes('ai_') || t.ratedKw >= 40;

    // Subtle heat glow underneath / around overheated racks (> 32°C)
    if (tileTemp > 32) {
      const heatIntensity = clamp((tileTemp - 32) / 18, 0, 1);
      const heatPulse = 0.7 + 0.3 * Math.sin(timeSec * 6 + t.x);
      drawIsoDiamond(
        g,
        t.x - 0.08,
        t.y - 0.08,
        t.width + 0.16,
        t.height + 0.16,
        tw,
        th,
        tileTemp >= 42 ? 0xef4444 : 0xf97316,
        heatIntensity * 0.35 * heatPulse * alpha,
      );
    }

    if (isImmersion) {
      // Horizontal 2-Phase Cryo-Blue Immersion Vat Tank
      const box = drawIsoBox(g, t.x + 0.1, t.y + 0.1, t.width - 0.2, t.height - 0.2, 20, tw, th, {
        top: 0x0f2942,
        left: 0x1e293b,
        right: 0x0f172a,
        stroke: 0x38bdf8,
        strokeAlpha: 0.85,
        alpha,
      });
      // Glowing dielectric liquid window on top
      const shimmer = 0.65 + 0.35 * Math.sin(timeSec * 3.5 + t.x + t.y);
      g.poly([
        (box.topN.x + box.topS.x) * 0.5,
        box.topN.y + 4,
        box.topE.x - 6,
        (box.topN.y + box.topS.y) * 0.5,
        (box.topN.x + box.topS.x) * 0.5,
        box.topS.y - 4,
        box.topW.x + 6,
        (box.topN.y + box.topS.y) * 0.5,
      ]).fill({ color: 0x06b6d4, alpha: 0.55 * shimmer * alpha });
      return;
    }

    // Standard / Hyperscale / AI GPU Server Cabinet
    const topColor = lightsOut ? 0x111827 : isAiGpu ? 0x1e2538 : 0x273244;
    const leftColor = lightsOut ? 0x090d16 : isAiGpu ? 0x141b2d : 0x1a2232;
    const rightColor = lightsOut ? 0x050810 : 0x0f172a;
    const accentColor = isAiGpu ? 0x818cf8 : t.busGroup === 'B' ? BUS_B_COLOR : BUS_A_COLOR;

    const box = drawIsoBox(g, t.x + 0.14, t.y + 0.14, t.width - 0.28, t.height - 0.28, 34, tw, th, {
      top: topColor,
      left: leftColor,
      right: rightColor,
      stroke: t.isOffline ? 0x64748b : accentColor,
      strokeAlpha: t.isOffline ? 0.3 : lightsOut ? 0.7 : 0.45,
      alpha,
    });

    // Server blade slots & blinking telemetry LEDs on front-left (SW) face
    const ledColor = t.isOnFire
      ? 0xef4444
      : t.isOffline
        ? 0x475569
        : t.throttledRatio > 0 || tileTemp >= 38
          ? 0xf59e0b
          : isAiGpu
            ? 0x38bdf8
            : 0x10b981;

    const fx0 = box.w.x + 4;
    const fy0 = box.w.y - 4;
    const fx1 = box.s.x - 3;
    const fy1 = box.s.y - 4;

    const ledAlpha = lightsOut ? 1 : alpha;
    for (let row = 0; row < 5; row++) {
      const yOff = row * 5.2;
      const blink =
        t.isOffline
          ? 0.25
          : 0.55 + 0.45 * Math.sin(timeSec * (5 + row * 1.3) + t.x * 3 + t.y * 5);
      // Horizontal blade bezel
      g.moveTo(fx0, fy0 - yOff)
        .lineTo(fx1, fy1 - yOff)
        .stroke({ width: 1.5, color: 0x334155, alpha: 0.65 * alpha });
      // Blinking status LED dots (dual-column telemetry)
      if (row < Math.ceil(loadRatio * 5) || t.isOffline || loadRatio === 0) {
        g.circle(fx0 + 2.5, fy0 - yOff - 0.5, 1.5).fill({
          color: loadRatio === 0 && !t.isOffline ? 0x38bdf8 : ledColor,
          alpha: blink * ledAlpha,
        });
        if (!t.isOffline && loadRatio > 0.2) {
          const blink2 = 0.4 + 0.6 * Math.sin(timeSec * (8 + row * 1.9) + t.x * 7 + t.y);
          g.circle(fx0 + 7.5, fy0 - yOff + 1.8, 1.1).fill({
            color: isAiGpu ? 0xa5b4fc : 0x38bdf8,
            alpha: blink2 * 0.85 * ledAlpha,
          });
        }
      }
    }

    // Vertical utilization load bar on front-right (SE) edge
    const barBaseX = box.s.x + 5;
    const barBaseY = box.s.y - 4;
    const barH = 24;
    g.moveTo(barBaseX, barBaseY)
      .lineTo(barBaseX, barBaseY - barH)
      .stroke({ width: 3, color: 0x020617, alpha: 0.85 * alpha });
    if (loadRatio > 0 && !t.isOffline) {
      const barColor = t.throttledRatio > 0 ? 0xf59e0b : loadRatio > 0.85 ? 0x38bdf8 : 0x22c55e;
      g.moveTo(barBaseX, barBaseY)
        .lineTo(barBaseX, barBaseY - barH * loadRatio)
        .stroke({ width: 2.2, color: barColor, alpha: ledAlpha });
    }

    // Dual-bus / single-bus roof indicator pips
    const rc = getFootprintCenterIso(t.x, t.y, t.width, t.height, tw, th);
    if (t.busAConnected) {
      g.circle(rc.x - 4, rc.y - 34, 2).fill({ color: BUS_A_COLOR, alpha: ledAlpha });
    }
    if (t.busBConnected) {
      g.circle(rc.x + 4, rc.y - 34, 2).fill({ color: BUS_B_COLOR, alpha: ledAlpha });
    }
  }

  private drawAirHandler(
    g: Graphics,
    t: HallTileEntity,
    alpha: number,
    timeSec: number,
  ): void {
    const tw = HALL_TILE_W;
    const th = HALL_TILE_H;
    const isCrah = t.kind === 'crah';

    drawIsoBox(g, t.x + 0.1, t.y + 0.1, t.width - 0.2, t.height - 0.2, 28, tw, th, {
      top: isCrah ? 0x38bdf8 : 0x64748b,
      left: isCrah ? 0x0284c7 : 0x475569,
      right: isCrah ? 0x0369a1 : 0x334155,
      stroke: 0xbae6fd,
      strokeAlpha: 0.65,
      alpha,
    });

    // Top fan grille & rotating louver indicator
    const c = getFootprintCenterIso(t.x, t.y, t.width, t.height, tw, th);
    g.ellipse(c.x, c.y - 28, 12, 6).fill({ color: 0x0f172a, alpha: 0.85 * alpha });
    const ang = t.isOffline ? 0 : timeSec * 7 + t.x;
    g.moveTo(c.x - Math.cos(ang) * 9, c.y - 28 - Math.sin(ang) * 4.5)
      .lineTo(c.x + Math.cos(ang) * 9, c.y - 28 + Math.sin(ang) * 4.5)
      .stroke({ width: 2, color: 0x7dd3fc, alpha });

    // Directional cool airflow wisps matching rotation (0=N, 90=E, 180=S, 270=W)
    if (!t.isOffline) {
      const dirVec =
        t.rotation === 0
          ? { dx: 0, dy: -1 }
          : t.rotation === 90
            ? { dx: 1, dy: 0 }
            : t.rotation === 180
              ? { dx: 0, dy: 1 }
              : { dx: -1, dy: 0 };

      for (let i = 0; i < 2; i++) {
        const ph = (timeSec * 1.6 + i * 0.5) % 1;
        const pStart = gridToIso(
          t.x + t.width * 0.5 + dirVec.dx * (0.4 + ph * 1.1),
          t.y + t.height * 0.5 + dirVec.dy * (0.4 + ph * 1.1),
          tw,
          th,
        );
        const pEnd = gridToIso(
          t.x + t.width * 0.5 + dirVec.dx * (0.8 + ph * 1.1),
          t.y + t.height * 0.5 + dirVec.dy * (0.8 + ph * 1.1),
          tw,
          th,
        );
        g.moveTo(pStart.x, pStart.y - 6)
          .lineTo(pEnd.x, pEnd.y - 6)
          .stroke({ width: 2, color: 0x38bdf8, alpha: (1 - ph) * 0.65 * alpha });
      }
    }
  }

  private drawCdu(g: Graphics, t: HallTileEntity, alpha: number, timeSec: number): void {
    const tw = HALL_TILE_W;
    const th = HALL_TILE_H;
    drawIsoBox(g, t.x + 0.1, t.y + 0.1, t.width - 0.2, t.height - 0.2, 28, tw, th, {
      top: 0x0e7490,
      left: 0x155e75,
      right: 0x164e63,
      stroke: 0x67e8f9,
      strokeAlpha: 0.75,
      alpha,
    });
    const c = getFootprintCenterIso(t.x, t.y, t.width, t.height, tw, th);
    const pulse = 0.6 + 0.4 * Math.sin(timeSec * 4);
    g.circle(c.x - 6, c.y - 29, 3.5).fill({ color: 0x38bdf8, alpha: pulse * alpha });
    g.circle(c.x + 6, c.y - 29, 3.5).fill({ color: 0xe879f9, alpha: pulse * alpha });
  }

  private drawImmersionHx(g: Graphics, t: HallTileEntity, alpha: number, timeSec: number): void {
    const tw = HALL_TILE_W;
    const th = HALL_TILE_H;
    drawIsoBox(g, t.x + 0.1, t.y + 0.1, t.width - 0.2, t.height - 0.2, 24, tw, th, {
      top: 0x4f46e5,
      left: 0x3730a3,
      right: 0x1e1b4b,
      stroke: 0xa5b4fc,
      strokeAlpha: 0.7,
      alpha,
    });
    const c = getFootprintCenterIso(t.x, t.y, t.width, t.height, tw, th);
    g.ellipse(c.x, c.y - 25, 11, 5).stroke({
      width: 2,
      color: 0x38bdf8,
      alpha: (0.6 + 0.4 * Math.sin(timeSec * 3)) * alpha,
    });
  }

  private drawPdu(g: Graphics, t: HallTileEntity, alpha: number, timeSec: number): void {
    const tw = HALL_TILE_W;
    const th = HALL_TILE_H;
    const busColor = t.busGroup === 'B' ? BUS_B_COLOR : BUS_A_COLOR;
    drawIsoBox(g, t.x + 0.12, t.y + 0.12, t.width - 0.24, t.height - 0.24, 26, tw, th, {
      top: 0x334155,
      left: 0x1e293b,
      right: 0x0f172a,
      stroke: busColor,
      strokeAlpha: 0.85,
      alpha,
    });
    const c = getFootprintCenterIso(t.x, t.y, t.width, t.height, tw, th);
    g.circle(c.x, c.y - 26, 3.5).fill({
      color: busColor,
      alpha: (0.65 + 0.35 * Math.sin(timeSec * 5)) * alpha,
    });
  }

  private drawUps(g: Graphics, t: HallTileEntity, alpha: number, timeSec: number): void {
    const tw = HALL_TILE_W;
    const th = HALL_TILE_H;
    const busColor = t.busGroup === 'B' ? BUS_B_COLOR : BUS_A_COLOR;
    drawIsoBox(g, t.x + 0.1, t.y + 0.1, t.width - 0.2, t.height - 0.2, 24, tw, th, {
      top: 0x1e293b,
      left: 0x0f172a,
      right: 0x090d16,
      stroke: busColor,
      strokeAlpha: 0.7,
      alpha,
    });
    const c = getFootprintCenterIso(t.x, t.y, t.width, t.height, tw, th);
    g.rect(c.x - 10, c.y - 26, 20, 4).fill({
      color: 0x10b981,
      alpha: (0.7 + 0.3 * Math.sin(timeSec * 2.5)) * alpha,
    });
  }

  private drawContainmentDoor(g: Graphics, t: HallTileEntity, alpha: number): void {
    const tw = HALL_TILE_W;
    const th = HALL_TILE_H;
    drawIsoBox(g, t.x + 0.08, t.y + 0.08, t.width - 0.16, t.height - 0.16, 30, tw, th, {
      top: 0x38bdf8,
      left: 0x0284c7,
      right: 0x0369a1,
      stroke: 0xbae6fd,
      strokeAlpha: 0.85,
      alpha: 0.32 * alpha,
    });
  }

  private drawRobotDock(g: Graphics, t: HallTileEntity, alpha: number, timeSec: number): void {
    const tw = HALL_TILE_W;
    const th = HALL_TILE_H;
    drawIsoBox(g, t.x + 0.12, t.y + 0.12, t.width - 0.24, t.height - 0.24, 5, tw, th, {
      top: 0x1e293b,
      left: 0x0f172a,
      right: 0x090d16,
      stroke: 0x22d3ee,
      strokeAlpha: 0.8,
      alpha,
    });
    const c = getFootprintCenterIso(t.x, t.y, t.width, t.height, tw, th);
    const pulse = 0.5 + 0.5 * Math.sin(timeSec * 4);
    g.ellipse(c.x, c.y - 5.5, 11, 5.5).stroke({
      width: 2,
      color: 0x22d3ee,
      alpha: (0.55 + 0.45 * pulse) * alpha,
    });
  }

  // ============================================================================
  // 4. Containment Barrier Walls (N/E/S/W bitmask)
  // ============================================================================

  private drawContainmentWalls(hall: DataHallGrid, alpha: number): void {
    const g = this.containmentLayer;
    g.clear();
    const tw = HALL_TILE_W;
    const th = HALL_TILE_H;
    const wallH = 30;

    const edges: Array<{ bit: number; edge: 'N' | 'E' | 'S' | 'W' }> = [
      { bit: ContainmentBit.NORTH, edge: 'N' },
      { bit: ContainmentBit.WEST, edge: 'W' },
      { bit: ContainmentBit.EAST, edge: 'E' },
      { bit: ContainmentBit.SOUTH, edge: 'S' },
    ];

    for (let y = 0; y < hall.height; y++) {
      for (let x = 0; x < hall.width; x++) {
        const mask = hall.containmentMask[y * hall.width + x];
        if (!mask) continue;

        for (const { bit, edge } of edges) {
          if ((mask & bit) === 0) continue;
          // Avoid double-drawing shared interior edges: only draw S/E on boundary or if neighbor doesn't have N/W
          if (edge === 'S' && y + 1 < hall.height && (hall.containmentMask[(y + 1) * hall.width + x] & ContainmentBit.NORTH)) {
            continue;
          }
          if (edge === 'E' && x + 1 < hall.width && (hall.containmentMask[y * hall.width + (x + 1)] & ContainmentBit.WEST)) {
            continue;
          }

          const [p1, p2] = getTileEdgeSegment(x, y, edge, tw, th);
          g.poly([p1.x, p1.y, p2.x, p2.y, p2.x, p2.y - wallH, p1.x, p1.y - wallH]).fill({
            color: 0x38bdf8,
            alpha: 0.22 * alpha,
          });
          g.moveTo(p1.x, p1.y - wallH)
            .lineTo(p2.x, p2.y - wallH)
            .stroke({ width: 2, color: 0x7dd3fc, alpha: 0.85 * alpha });
          g.moveTo(p1.x, p1.y)
            .lineTo(p1.x, p1.y - wallH)
            .moveTo(p2.x, p2.y)
            .lineTo(p2.x, p2.y - wallH)
            .stroke({ width: 1.2, color: 0xbae6fd, alpha: 0.65 * alpha });
        }
      }
    }
  }

  // ============================================================================
  // 5. Overhead Ceiling Busways (Bus A Cyan / Bus B Orange) & Sensors
  // ============================================================================

  private drawCeilingPower(hall: DataHallGrid, hallLayer: HallLayer, timeSec: number): void {
    const g = this.ceilingPowerLayer;
    g.clear();
    const tw = HALL_TILE_W;
    const th = HALL_TILE_H;
    const isFocused = hallLayer === 'ceiling_power';
    const busAlpha = isFocused ? 0.96 : 0.3;
    const ceilH = 40;

    // Collect Bus A and Bus B grid cells for clean continuous rail rendering
    const busACells = new Set<string>();
    const busBCells = new Set<string>();
    for (const t of hall.tiles) {
      if (t.kind === 'busway' || t.kind === 'pdu' || t.kind === 'ups') {
        const key = `${t.x},${t.y}`;
        if (t.busGroup === 'A' || t.busGroup === 'SHARED') busACells.add(key);
        if (t.busGroup === 'B' || t.busGroup === 'SHARED') busBCells.add(key);
      }
    }

    const drawBusRails = (cells: Set<string>, color: number, offsetPx: number) => {
      for (const key of cells) {
        const [tx, ty] = key.split(',').map(Number);
        const c = gridToIso(tx + 0.5, ty + 0.5, tw, th);
        const cy = c.y - ceilH;

        const neighbors = [
          [1, 0],
          [0, 1],
        ];
        for (const [dx, dy] of neighbors) {
          if (cells.has(`${tx + dx},${ty + dy}`)) {
            const nc = gridToIso(tx + dx + 0.5, ty + dy + 0.5, tw, th);
            g.moveTo(c.x + offsetPx, cy)
              .lineTo(nc.x + offsetPx, nc.y - ceilH)
              .stroke({ width: isFocused ? 4.5 : 2.5, color, alpha: busAlpha });

            if (isFocused) {
              const ph = (timeSec * 1.8 + (tx + ty) * 0.2) % 1;
              const px = c.x + (nc.x - c.x) * ph + offsetPx;
              const py = cy + (nc.y - ceilH - cy) * ph;
              g.circle(px, py, 2.5).fill({ color: 0xffffff, alpha: 0.85 });
            }
          }
        }

        // Busway tap node
        g.circle(c.x + offsetPx, cy, isFocused ? 4 : 2.2).fill({ color, alpha: busAlpha });
      }
    };

    drawBusRails(busACells, BUS_A_COLOR, -4);
    drawBusRails(busBCells, BUS_B_COLOR, 4);

    // Overhead drop whips down to connected racks in ceiling_power mode
    if (isFocused) {
      for (const t of hall.tiles) {
        if (t.kind !== 'rack') continue;
        const c = gridToIso(t.x + 0.5, t.y + 0.5, tw, th);
        if (t.busAConnected) {
          g.moveTo(c.x - 4, c.y - ceilH)
            .lineTo(c.x - 4, c.y - 32)
            .stroke({ width: 2, color: BUS_A_COLOR, alpha: 0.85 });
        }
        if (t.busBConnected) {
          g.moveTo(c.x + 4, c.y - ceilH)
            .lineTo(c.x + 4, c.y - 32)
            .stroke({ width: 2, color: BUS_B_COLOR, alpha: 0.85 });
        }
      }
    }

    // Ceiling sensors & fire suppression nozzles
    for (const t of hall.tiles) {
      if (t.kind === 'sensor') {
        const c = gridToIso(t.x + 0.5, t.y + 0.5, tw, th);
        const sy = c.y - ceilH + 2;
        const pulse = 0.5 + 0.5 * Math.sin(timeSec * 4 + t.x);
        g.circle(c.x, sy, isFocused ? 5 : 3.2).fill({ color: 0x38bdf8, alpha: isFocused ? 0.95 : 0.7 });
        g.ellipse(c.x, sy, 9 + pulse * 4, 4.5 + pulse * 2).stroke({
          width: 1,
          color: 0x38bdf8,
          alpha: (1 - pulse) * (isFocused ? 0.7 : 0.35),
        });
      } else if (t.kind === 'fire_suppression') {
        const c = gridToIso(t.x + 0.5, t.y + 0.5, tw, th);
        const sy = c.y - ceilH + 2;
        g.circle(c.x, sy, isFocused ? 5 : 3.5).fill({ color: 0xef4444, alpha: isFocused ? 0.95 : 0.75 });
        g.circle(c.x, sy, isFocused ? 2.2 : 1.5).fill({ color: 0xfef2f2, alpha: 0.9 });
      }
    }
  }

  // ============================================================================
  // 6. Fire & Coolant Leak Animated Indicators
  // ============================================================================

  private drawHazards(hall: DataHallGrid, timeSec: number): void {
    const g = this.hazardLayer;
    g.clear();
    const tw = HALL_TILE_W;
    const th = HALL_TILE_H;

    // Fire tiles
    const fireSet = new Set<number>(hall.fireTiles);
    for (const t of hall.tiles) {
      if (t.isOnFire) fireSet.add(t.y * hall.width + t.x);
    }

    for (const idx of fireSet) {
      const fx = idx % hall.width;
      const fy = Math.floor(idx / hall.width);
      const c = gridToIso(fx + 0.5, fy + 0.5, tw, th);
      const flick = Math.sin(timeSec * 16 + idx) * 4;
      g.circle(c.x, c.y - 20, 14 + flick * 0.4).fill({ color: 0xef4444, alpha: 0.35 });
      g.poly([c.x, c.y - 44 - flick, c.x - 10, c.y - 16, c.x + 10, c.y - 16]).fill({
        color: 0xf97316,
        alpha: 0.92,
      });
      g.poly([c.x, c.y - 34 - flick * 0.6, c.x - 5, c.y - 16, c.x + 5, c.y - 16]).fill({
        color: 0xfef08a,
        alpha: 0.95,
      });
    }

    // Leak tiles
    const leakSet = new Set<number>(hall.leakTiles);
    for (let i = 0; i < hall.pipeLeakMask.length; i++) {
      if (hall.pipeLeakMask[i] > 0) leakSet.add(i);
    }
    for (const t of hall.tiles) {
      if (t.hasLeak) leakSet.add(t.y * hall.width + t.x);
    }

    for (const idx of leakSet) {
      const lx = idx % hall.width;
      const ly = Math.floor(idx / hall.width);
      const c = gridToIso(lx + 0.5, ly + 0.5, tw, th);
      const ripple = (timeSec * 1.4 + idx * 0.2) % 1;
      g.ellipse(c.x, c.y, 12, 6).fill({ color: 0x0ea5e9, alpha: 0.45 });
      g.ellipse(c.x, c.y, 10 + ripple * 16, 5 + ripple * 8).stroke({
        width: 2,
        color: 0x38bdf8,
        alpha: (1 - ripple) * 0.9,
      });
    }
  }

  // ============================================================================
  // 7. Moody Lights-Out Atmosphere + Blue Robot Headlights
  // ============================================================================

  private drawLightsOutAtmosphere(
    hall: DataHallGrid,
    robots: RobotUnit[],
    timeSec: number,
  ): void {
    const g = this.lightsOutLayer;
    g.clear();

    if (!hall.isSealedLightsOut) return;

    const tw = HALL_TILE_W;
    const th = HALL_TILE_H;
    const { n, e, s, w } = getFootprintIsoCorners(0, 0, hall.width, hall.height, tw, th);

    // Moody midnight-blue sealed darkness veil
    g.poly([n.x, n.y - 36, e.x, e.y - 36, e.x, e.y, s.x, s.y, w.x, w.y, w.x, w.y - 36]).fill({
      color: 0x020617,
      alpha: 0.34,
    });

    // Subtle N2 inert gas perimeter glow
    const n2Pulse = 0.45 + 0.25 * Math.sin(timeSec * 2);
    g.poly([n.x, n.y, e.x, e.y, s.x, s.y, w.x, w.y]).stroke({
      width: 2.5,
      color: 0x0ea5e9,
      alpha: n2Pulse,
    });

    // Subtle sweeping blue robot headlights piercing the Lights-Out darkness
    for (const r of robots) {
      if (r.location !== 'hall' || r.hallId !== hall.hallId) continue;
      const pos = gridToIso(r.x + 0.5, r.y + 0.5, tw, th);

      let dirX = Math.cos(timeSec * 0.8 + pos.x * 0.01);
      let dirY = Math.sin(timeSec * 0.8 + pos.x * 0.01) * 0.5;
      if (r.path.length > 0) {
        const nextPt = gridToIso(r.path[0].x + 0.5, r.path[0].y + 0.5, tw, th);
        const vx = nextPt.x - pos.x;
        const vy = nextPt.y - pos.y;
        const len = Math.hypot(vx, vy);
        if (len > 1) {
          dirX = vx / len;
          dirY = vy / len;
        }
      }

      const coneLen = 68;
      const perpX = -dirY * 22;
      const perpY = dirX * 22;
      const tipX = pos.x + dirX * coneLen;
      const tipY = pos.y - 6 + dirY * coneLen;

      g.poly([
        pos.x,
        pos.y - 8,
        tipX + perpX,
        tipY + perpY,
        tipX - perpX,
        tipY - perpY,
      ]).fill({ color: 0x38bdf8, alpha: 0.17 });
      g.circle(pos.x, pos.y - 8, 12).fill({ color: 0x0ea5e9, alpha: 0.18 });
    }
  }

  // ============================================================================
  // 8. Selection & Hover Highlight
  // ============================================================================

  private drawSelectionAndHover(
    hall: DataHallGrid,
    selectedEntityId: string | null,
    hoveredTile: { x: number; y: number } | null,
    timeSec: number,
  ): void {
    const g = this.selectionLayer;
    g.clear();
    const tw = HALL_TILE_W;
    const th = HALL_TILE_H;

    if (
      hoveredTile &&
      hoveredTile.x >= 0 &&
      hoveredTile.x < hall.width &&
      hoveredTile.y >= 0 &&
      hoveredTile.y < hall.height
    ) {
      drawIsoDiamond(g, hoveredTile.x, hoveredTile.y, 1, 1, tw, th, 0x38bdf8, 0.1, 0x7dd3fc, 0.45, 1.2);
    }

    if (selectedEntityId) {
      const sel = hall.tiles.find((t) => t.id === selectedEntityId);
      if (sel) {
        const pulse = 0.65 + 0.35 * Math.sin(timeSec * 5.5);
        drawIsoDiamond(
          g,
          sel.x - 0.06,
          sel.y - 0.06,
          sel.width + 0.12,
          sel.height + 0.12,
          tw,
          th,
          0x22d3ee,
          0.16,
          0x38bdf8,
          pulse,
          2.2,
        );
      }
    }
  }

  public destroy(): void {
    this.root.destroy({ children: true });
  }
}
