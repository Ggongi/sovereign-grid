import { Container, Graphics, Text } from 'pixi.js';
import type {
  CampusBuilding,
  DataHallGrid,
  SimulationState,
  SiteId,
} from '@/core/types';
import {
  CAMPUS_TILE_H,
  CAMPUS_TILE_W,
  clamp,
  drawIsoBox,
  drawIsoCylinder,
  drawIsoDiamond,
  drawIsoShadow,
  getFootprintCenterIso,
  getFootprintIsoCorners,
  gridToIso,
  lerpColor,
} from './isoMath';

interface SitePalette {
  outerBg: number;
  unpurchasedFill: number;
  unpurchasedStroke: number;
  groundFill: number;
  groundAlt: number;
  gridLine: number;
  parcelBorder: number;
  roadFill: number;
  roadStripe: number;
  accentFeature: number;
}

const SITE_PALETTES: Record<SiteId, SitePalette> = {
  urban: {
    outerBg: 0x0b111b,
    unpurchasedFill: 0x101824,
    unpurchasedStroke: 0x1e293b,
    groundFill: 0x17212b,
    groundAlt: 0x1a262f,
    gridLine: 0x243447,
    parcelBorder: 0x38bdf8,
    roadFill: 0x1f2937,
    roadStripe: 0x64748b,
    accentFeature: 0x14532d,
  },
  nordic: {
    outerBg: 0x0c131d,
    unpurchasedFill: 0x16202e,
    unpurchasedStroke: 0x2c3e55,
    groundFill: 0x243342,
    groundAlt: 0x2b3c4d,
    gridLine: 0x3b5166,
    parcelBorder: 0x7dd3fc,
    roadFill: 0x273444,
    roadStripe: 0x94a3b8,
    accentFeature: 0xcbd5e1,
  },
  desert: {
    outerBg: 0x140f0b,
    unpurchasedFill: 0x211912,
    unpurchasedStroke: 0x3b2d20,
    groundFill: 0x302419,
    groundAlt: 0x382a1d,
    gridLine: 0x4c3a28,
    parcelBorder: 0xf59e0b,
    roadFill: 0x2a2623,
    roadStripe: 0x92785c,
    accentFeature: 0x78350f,
  },
  coastal: {
    outerBg: 0x071422,
    unpurchasedFill: 0x0d2136,
    unpurchasedStroke: 0x163854,
    groundFill: 0x1b2a36,
    groundAlt: 0x1e303e,
    gridLine: 0x2b4457,
    parcelBorder: 0x22d3ee,
    roadFill: 0x26323d,
    roadStripe: 0x64748b,
    accentFeature: 0x0369a1,
  },
};

interface PooledHallBadge {
  container: Container;
  bg: Graphics;
  label: Text;
  lastText: string;
  lastBorderColor: number;
  hallId: string;
  buildingId: string;
  bounds: { x: number; y: number; w: number; h: number };
}

interface PooledWarningBadge {
  container: Container;
  bg: Graphics;
  icon: Text;
  lastIcon: string;
  buildingId: string;
  linkedHallId?: string;
  worldX: number;
  worldY: number;
  radius: number;
}

export interface WarningHitResult {
  buildingId: string;
  linkedHallId?: string;
}

/**
 * Renders the Macro 2D Isometric Campus View:
 * - Site-specific terrain, coastal ocean / snow / desert / urban detail
 * - Grid lines, parcel borders, service roads, gates
 * - All 24 CampusBuildingKind procedural 3D isometric buildings with animations
 * - Pooled floating Data Hall mini status badges & flashing warning icons
 */
export class CampusRenderer {
  public readonly root = new Container();

  private readonly terrainLayer = new Graphics();
  private readonly animatedTerrainLayer = new Graphics();
  private readonly conduitLayer = new Graphics();
  private readonly buildingLayer = new Graphics();
  private readonly atmosphereLayer = new Graphics();
  private readonly selectionLayer = new Graphics();
  private readonly badgeLayer = new Container();

  private hallBadges = new Map<string, PooledHallBadge>();
  private warningBadges = new Map<string, PooledWarningBadge>();

  private cachedTerrainKey = '';
  private sortedBuildings: CampusBuilding[] = [];

  constructor() {
    this.root.addChild(
      this.terrainLayer,
      this.animatedTerrainLayer,
      this.conduitLayer,
      this.buildingLayer,
      this.atmosphereLayer,
      this.selectionLayer,
      this.badgeLayer,
    );
  }

  public render(
    state: SimulationState,
    selectedBuildingId: string | null,
    hoveredBuildingId: string | null,
    timeSec: number,
  ): void {
    const palette = SITE_PALETTES[state.siteId];

    // 1. Rebuild static terrain only when site or campus geometry changes
    const terrainKey = `${state.siteId}:${state.campusWidth}x${state.campusHeight}:${state.purchasedParcels}`;
    if (terrainKey !== this.cachedTerrainKey) {
      this.cachedTerrainKey = terrainKey;
      this.drawStaticTerrain(state, palette);
    }

    // 2. Subtle animated terrain effects (coastal waves / daylight tint)
    this.drawAnimatedTerrain(state, timeSec);

    // 2b. Inter-building power & cooling conduit network with live energy pulses
    this.drawCampusConduits(state, timeSec);

    // 3. Depth-sorted procedural buildings
    this.sortedBuildings = [...state.buildings].sort((a, b) => {
      const da = a.x + a.y + (a.width + a.height) * 0.5;
      const db = b.x + b.y + (b.width + b.height) * 0.5;
      return da - db;
    });

    this.buildingLayer.clear();
    this.selectionLayer.clear();

    for (const b of this.sortedBuildings) {
      const hall = b.linkedHallId ? state.halls[b.linkedHallId] : undefined;
      this.drawBuilding(this.buildingLayer, b, state, hall, timeSec);

      if (b.id === selectedBuildingId || b.id === hoveredBuildingId) {
        const isSel = b.id === selectedBuildingId;
        const pulse = 0.65 + 0.35 * Math.sin(timeSec * 5);
        drawIsoDiamond(
          this.selectionLayer,
          b.x - 0.12,
          b.y - 0.12,
          b.width + 0.24,
          b.height + 0.24,
          CAMPUS_TILE_W,
          CAMPUS_TILE_H,
          isSel ? 0x22d3ee : 0x94a3b8,
          isSel ? 0.12 : 0.06,
          isSel ? 0x38bdf8 : 0xcbd5e1,
          isSel ? pulse : 0.5,
          isSel ? 2.5 : 1.5,
        );
      }
    }

    // 3b. Dynamic day/night streetlamps, patrol vehicles, and weather atmosphere
    this.drawAtmosphereAndLife(state, timeSec);

    // 4. Pooled floating Data Hall badges & Warning indicators
    this.syncBadges(state, timeSec);
  }

  /**
   * Returns clicked warning badge if pointer hits one (for instant zoom-in to hall!).
   */
  public hitTestWarningBadge(worldX: number, worldY: number): WarningHitResult | null {
    for (const badge of this.warningBadges.values()) {
      if (!badge.container.visible) continue;
      const dist = Math.hypot(worldX - badge.worldX, worldY - badge.worldY);
      if (dist <= badge.radius + 8) {
        return {
          buildingId: badge.buildingId,
          linkedHallId: badge.linkedHallId,
        };
      }
    }
    return null;
  }

  /**
   * Returns clicked Data Hall mini badge if pointer hits one.
   */
  public hitTestHallBadge(worldX: number, worldY: number): { hallId: string; buildingId: string } | null {
    for (const badge of this.hallBadges.values()) {
      if (!badge.container.visible) continue;
      const b = badge.bounds;
      if (worldX >= b.x && worldX <= b.x + b.w && worldY >= b.y && worldY <= b.y + b.h) {
        return { hallId: badge.hallId, buildingId: badge.buildingId };
      }
    }
    return null;
  }

  /**
   * Picks the front-most building under a tile or isometric world coordinate.
   */
  public hitTestBuilding(tileX: number, tileY: number, worldX: number, worldY: number): CampusBuilding | null {
    // First check exact tile footprint
    for (let i = this.sortedBuildings.length - 1; i >= 0; i--) {
      const b = this.sortedBuildings[i];
      if (tileX >= b.x && tileX < b.x + b.width && tileY >= b.y && tileY < b.y + b.height) {
        return b;
      }
    }
    // Second check elevated visual roof hitboxes (front-to-back)
    for (let i = this.sortedBuildings.length - 1; i >= 0; i--) {
      const b = this.sortedBuildings[i];
      const center = getFootprintCenterIso(b.x, b.y, b.width, b.height, CAMPUS_TILE_W, CAMPUS_TILE_H);
      const halfW = ((b.width + b.height) * CAMPUS_TILE_W) * 0.25;
      const elev = this.getBuildingElevation(b);
      if (
        Math.abs(worldX - center.x) <= halfW &&
        worldY >= center.y - elev - 18 &&
        worldY <= center.y + 12
      ) {
        return b;
      }
    }
    return null;
  }

  public getBuildingElevation(b: CampusBuilding): number {
    switch (b.kind) {
      case 'data_hall':
        return 34;
      case 'smr':
        return 46;
      case 'wind_turbine':
        return 70;
      case 'centrifugal_tower':
        return 36;
      case 'hv_substation':
        return 30;
      case 'gas_turbine':
        return 28;
      case 'rd_center':
        return 30;
      case 'geothermal':
        return 34;
      case 'solar_array':
        return 8;
      case 'green_park':
        return 6;
      case 'drone_pad':
        return 6;
      case 'sound_barrier':
        return 22;
      default:
        return 22;
    }
  }

  // ============================================================================
  // Static & Animated Terrain
  // ============================================================================

  private drawStaticTerrain(state: SimulationState, palette: SitePalette): void {
    const g = this.terrainLayer;
    g.clear();

    const w = state.campusWidth;
    const h = state.campusHeight;
    const maxW = Math.min(state.site.maxGridWidth, w + 12);
    const maxH = Math.min(state.site.maxGridHeight, h + 12);

    // Coastal ocean backdrop along South-East edge
    if (state.siteId === 'coastal') {
      drawIsoDiamond(g, -6, -6, maxW + 14, maxH + 14, CAMPUS_TILE_W, CAMPUS_TILE_H, 0x07233b, 0.92);
      // Reinforced concrete seawall apron
      drawIsoBox(
        g,
        -0.6,
        -0.6,
        w + 1.2,
        h + 1.2,
        8,
        CAMPUS_TILE_W,
        CAMPUS_TILE_H,
        { top: 0x263545, left: 0x1a2634, right: 0x111a24, stroke: 0x38bdf8, strokeAlpha: 0.25 },
        -8,
      );
    }

    // Unpurchased expandable land boundary (subtle ghost parcel silhouette)
    if (maxW > w || maxH > h) {
      drawIsoDiamond(
        g,
        0,
        0,
        maxW,
        maxH,
        CAMPUS_TILE_W,
        CAMPUS_TILE_H,
        palette.unpurchasedFill,
        0.55,
        palette.unpurchasedStroke,
        0.4,
        1.5,
      );
    }

    // Purchased Campus Platform Slab (extruded industrial concrete earth base)
    drawIsoBox(
      g,
      0,
      0,
      w,
      h,
      10,
      CAMPUS_TILE_W,
      CAMPUS_TILE_H,
      {
        top: palette.groundFill,
        left: lerpColor(palette.groundFill, 0x020617, 0.45),
        right: lerpColor(palette.groundFill, 0x020617, 0.65),
        stroke: palette.parcelBorder,
        strokeAlpha: 0.45,
      },
      -10,
    );

    // Subtle checkerboard parcel shading & site textures
    const pSize = Math.max(4, state.site.parcelSize || 8);
    for (let py = 0; py < h; py += pSize) {
      for (let px = 0; px < w; px += pSize) {
        const pw = Math.min(pSize, w - px);
        const ph = Math.min(pSize, h - py);
        if (((px / pSize) + (py / pSize)) % 2 === 1) {
          drawIsoDiamond(g, px, py, pw, ph, CAMPUS_TILE_W, CAMPUS_TILE_H, palette.groundAlt, 0.55);
        }
        // Parcel border line
        drawIsoDiamond(
          g,
          px,
          py,
          pw,
          ph,
          CAMPUS_TILE_W,
          CAMPUS_TILE_H,
          0x000000,
          0,
          palette.parcelBorder,
          0.22,
          1,
        );
      }
    }

    // Perimeter industrial service road loop (1-tile inside edge)
    if (w >= 12 && h >= 12) {
      // North road strip
      drawIsoDiamond(g, 1, 1, w - 2, 1, CAMPUS_TILE_W, CAMPUS_TILE_H, palette.roadFill, 0.72);
      // West road strip
      drawIsoDiamond(g, 1, 1, 1, h - 2, CAMPUS_TILE_W, CAMPUS_TILE_H, palette.roadFill, 0.72);
      // South road strip
      drawIsoDiamond(g, 1, h - 2, w - 2, 1, CAMPUS_TILE_W, CAMPUS_TILE_H, palette.roadFill, 0.72);
      // East road strip
      drawIsoDiamond(g, w - 2, 1, 1, h - 2, CAMPUS_TILE_W, CAMPUS_TILE_H, palette.roadFill, 0.72);

      // Center access driveway from south edge
      const gateX = Math.floor(w * 0.5) - 1;
      drawIsoDiamond(g, gateX, h - 2, 2, 2.8, CAMPUS_TILE_W, CAMPUS_TILE_H, palette.roadFill, 0.85);
      // Dashed yellow entry stripes
      const p0 = gridToIso(gateX + 1, h - 1.5, CAMPUS_TILE_W, CAMPUS_TILE_H);
      const p1 = gridToIso(gateX + 1, h + 0.6, CAMPUS_TILE_W, CAMPUS_TILE_H);
      g.moveTo(p0.x, p0.y).lineTo(p1.x, p1.y).stroke({ width: 1.5, color: 0xf59e0b, alpha: 0.6 });
    }

    // Fine 1-tile isometric grid lines
    for (let x = 0; x <= w; x++) {
      const a = gridToIso(x, 0, CAMPUS_TILE_W, CAMPUS_TILE_H);
      const b = gridToIso(x, h, CAMPUS_TILE_W, CAMPUS_TILE_H);
      g.moveTo(a.x, a.y).lineTo(b.x, b.y);
    }
    for (let y = 0; y <= h; y++) {
      const a = gridToIso(0, y, CAMPUS_TILE_W, CAMPUS_TILE_H);
      const b = gridToIso(w, y, CAMPUS_TILE_W, CAMPUS_TILE_H);
      g.moveTo(a.x, a.y).lineTo(b.x, b.y);
    }
    g.stroke({ width: 1, color: palette.gridLine, alpha: 0.38 });

    // Site-specific perimeter props (decorative trees / snow drifts / desert boulders)
    this.drawSitePerimeterProps(g, state, palette);

    // Crisp outer campus perimeter security fence line
    drawIsoDiamond(
      g,
      0,
      0,
      w,
      h,
      CAMPUS_TILE_W,
      CAMPUS_TILE_H,
      0x000000,
      0,
      palette.parcelBorder,
      0.7,
      2,
    );
  }

  private drawSitePerimeterProps(g: Graphics, state: SimulationState, palette: SitePalette): void {
    const w = state.campusWidth;
    const h = state.campusHeight;

    if (state.siteId === 'urban') {
      // Green urban buffer shrubs along north-west road edge
      for (let i = 1; i < w - 1; i += 3) {
        const p = gridToIso(i + 0.5, -0.7, CAMPUS_TILE_W, CAMPUS_TILE_H);
        g.circle(p.x, p.y - 4, 5).fill({ color: palette.accentFeature, alpha: 0.85 });
        g.circle(p.x - 2, p.y - 6, 3.5).fill({ color: 0x15803d, alpha: 0.8 });
      }
    } else if (state.siteId === 'nordic') {
      // Frosted pine silhouettes & snow drifts along edges
      for (let i = 2; i < w; i += 4) {
        const p = gridToIso(i, -1.1, CAMPUS_TILE_W, CAMPUS_TILE_H);
        g.poly([p.x, p.y - 16, p.x - 6, p.y - 2, p.x + 6, p.y - 2]).fill({ color: 0x1e3a34, alpha: 0.9 });
        g.poly([p.x, p.y - 16, p.x - 3, p.y - 9, p.x + 3, p.y - 9]).fill({ color: 0xe2e8f0, alpha: 0.7 });
      }
      for (let j = 2; j < h; j += 4) {
        const p = gridToIso(-1.1, j, CAMPUS_TILE_W, CAMPUS_TILE_H);
        g.ellipse(p.x, p.y, 12, 5).fill({ color: 0xcbd5e1, alpha: 0.25 });
      }
    } else if (state.siteId === 'desert') {
      // Arid ochre rock ridges outside perimeter
      for (let i = 2; i < w; i += 5) {
        const p = gridToIso(i, -1.3, CAMPUS_TILE_W, CAMPUS_TILE_H);
        g.ellipse(p.x, p.y, 14, 6).fill({ color: 0x573b24, alpha: 0.55 });
        g.ellipse(p.x - 3, p.y - 2, 7, 3.5).fill({ color: 0x785032, alpha: 0.6 });
      }
    }
  }

  private drawAnimatedTerrain(state: SimulationState, timeSec: number): void {
    const g = this.animatedTerrainLayer;
    g.clear();

    if (state.siteId === 'coastal') {
      const w = state.campusWidth;
      const h = state.campusHeight;
      // Animated shoreline wave crests along SE & SW water border
      for (let i = 0; i < 6; i++) {
        const offset = 1.6 + i * 1.4 + Math.sin(timeSec * 1.6 + i) * 0.25;
        const a = gridToIso(w + offset, 0, CAMPUS_TILE_W, CAMPUS_TILE_H);
        const b = gridToIso(w + offset, h + 1, CAMPUS_TILE_W, CAMPUS_TILE_H);
        g.moveTo(a.x, a.y).lineTo(b.x, b.y).stroke({
          width: 1.5,
          color: 0x38bdf8,
          alpha: 0.16 + 0.08 * Math.sin(timeSec * 2 + i),
        });
      }
    }
  }

  private drawCampusConduits(state: SimulationState, timeSec: number): void {
    const g = this.conduitLayer;
    g.clear();

    const halls = state.buildings.filter(
      (b) => b.kind === 'data_hall' && b.constructionRemainingDays <= 0,
    );
    if (halls.length === 0) return;

    const tw = CAMPUS_TILE_W;
    const th = CAMPUS_TILE_H;

    const powerKinds = new Set([
      'grid_substation',
      'hv_substation',
      'ups_bank',
      'diesel_gen',
      'gas_turbine',
      'solar_array',
      'wind_turbine',
      'bess',
      'sofc',
      'geothermal',
      'smr',
    ]);
    const coolingKinds = new Set([
      'air_chiller',
      'centrifugal_tower',
      'economizer',
      'dry_cooler',
      'seawater_hx',
      'district_heating',
    ]);

    for (const src of state.buildings) {
      if (src.constructionRemainingDays > 0 || src.isOffline) continue;
      const isPower = powerKinds.has(src.kind);
      const isCooling = coolingKinds.has(src.kind);
      if (!isPower && !isCooling) continue;

      // Connect to nearest active Data Hall via crisp L-shaped isometric conduit
      const sx = src.x + src.width * 0.5;
      const sy = src.y + src.height * 0.5;
      let nearest = halls[0];
      let bestDist = Infinity;
      for (const h of halls) {
        const hx = h.x + h.width * 0.5;
        const hy = h.y + h.height * 0.5;
        const d = Math.hypot(hx - sx, hy - sy);
        if (d < bestDist) {
          bestDist = d;
          nearest = h;
        }
      }

      const hx = nearest.x + nearest.width * 0.5;
      const hy = nearest.y + nearest.height * 0.5;
      const p0 = gridToIso(sx, sy, tw, th);
      const pm = gridToIso(hx, sy, tw, th);
      const p1 = gridToIso(hx, hy, tw, th);

      const conduitColor = isCooling
        ? 0x38bdf8
        : src.busGroup === 'B'
          ? 0xf97316
          : 0x06b6d4;
      const isFlowing = !src.isTripped && (src.currentLoadKw > 1 || state.totalItKw > 1);

      // Outer subtle glow trench
      g.moveTo(p0.x, p0.y)
        .lineTo(pm.x, pm.y)
        .lineTo(p1.x, p1.y)
        .stroke({ width: 4.5, color: conduitColor, alpha: isFlowing ? 0.16 : 0.06 });

      // Crisp inner conduit line
      g.moveTo(p0.x, p0.y)
        .lineTo(pm.x, pm.y)
        .lineTo(p1.x, p1.y)
        .stroke({ width: 1.4, color: conduitColor, alpha: isFlowing ? 0.55 : 0.22 });

      // Animated energy / coolant pulse orb traveling from source -> hall
      if (isFlowing) {
        const speed = isCooling ? 0.35 : 0.48;
        const phase = (timeSec * speed + (src.x * 0.13 + src.y * 0.07)) % 1;
        let ox: number;
        let oy: number;
        if (phase < 0.5) {
          const t = phase * 2;
          ox = p0.x + (pm.x - p0.x) * t;
          oy = p0.y + (pm.y - p0.y) * t;
        } else {
          const t = (phase - 0.5) * 2;
          ox = pm.x + (p1.x - pm.x) * t;
          oy = pm.y + (p1.y - pm.y) * t;
        }
        g.circle(ox, oy, 4.5).fill({ color: conduitColor, alpha: 0.25 });
        g.circle(ox, oy, 2.2).fill({ color: 0xe0f2fe, alpha: 0.92 });
      }
    }
  }

  private drawAtmosphereAndLife(state: SimulationState, timeSec: number): void {
    const g = this.atmosphereLayer;
    g.clear();

    const w = state.campusWidth;
    const h = state.campusHeight;
    const tw = CAMPUS_TILE_W;
    const th = CAMPUS_TILE_H;
    const hour = state.weather.hourOfDay;

    // Compute smooth night factor (0 = full day, 1 = deep night) & dusk/dawn warm glow
    let nightFactor = 0;
    let sunsetWarmth = 0;
    if (hour < 5.5 || hour >= 20) {
      nightFactor = 1;
    } else if (hour < 7.5) {
      nightFactor = 1 - (hour - 5.5) / 2;
      sunsetWarmth = Math.sin(((hour - 5.5) / 2) * Math.PI);
    } else if (hour >= 17.5 && hour < 20) {
      nightFactor = (hour - 17.5) / 2.5;
      sunsetWarmth = Math.sin(((hour - 17.5) / 2.5) * Math.PI);
    }

    // Perimeter streetlamps + warm/cyan night light pools along the service road
    if (w >= 12 && h >= 12) {
      const lampSpots: [number, number][] = [];
      for (let x = 2; x < w - 2; x += 4) {
        lampSpots.push([x, 1.1], [x, h - 1.1]);
      }
      for (let y = 3; y < h - 3; y += 4) {
        lampSpots.push([1.1, y], [w - 1.1, y]);
      }
      for (const [lx, ly] of lampSpots) {
        const pt = gridToIso(lx, ly, tw, th);
        // Slim lamp post
        g.moveTo(pt.x, pt.y).lineTo(pt.x, pt.y - 10).stroke({ width: 1.2, color: 0x64748b, alpha: 0.75 });
        if (nightFactor > 0.15) {
          // Soft ground light pool + glowing bulb
          g.ellipse(pt.x, pt.y, 14, 7).fill({
            color: 0xfde68a,
            alpha: 0.13 * nightFactor,
          });
          g.circle(pt.x, pt.y - 10, 2.2).fill({
            color: 0xfef3c7,
            alpha: 0.85 * nightFactor,
          });
        }
      }

      // Autonomous campus service vehicles cruising smoothly along perimeter loop
      const perimLen = (w - 3) * 2 + (h - 3) * 2;
      for (let v = 0; v < 2; v++) {
        const dist = ((timeSec * 1.45 + v * (perimLen * 0.5)) % perimLen);
        let vx = 1.5;
        let vy = 1.5;
        let dx = 1;
        let dy = 0;
        const seg1 = w - 3;
        const seg2 = seg1 + (h - 3);
        const seg3 = seg2 + (w - 3);
        if (dist < seg1) {
          vx = 1.5 + dist;
          vy = 1.5;
          dx = 1;
          dy = 0;
        } else if (dist < seg2) {
          vx = w - 1.5;
          vy = 1.5 + (dist - seg1);
          dx = 0;
          dy = 1;
        } else if (dist < seg3) {
          vx = w - 1.5 - (dist - seg2);
          vy = h - 1.5;
          dx = -1;
          dy = 0;
        } else {
          vx = 1.5;
          vy = h - 1.5 - (dist - seg3);
          dx = 0;
          dy = -1;
        }
        const vp = gridToIso(vx, vy, tw, th);
        const vHead = gridToIso(vx + dx * 0.6, vy + dy * 0.6, tw, th);
        // Subtle headlight cone
        g.moveTo(vp.x, vp.y - 2)
          .lineTo(vHead.x, vHead.y - 2)
          .stroke({
            width: nightFactor > 0.2 ? 5 : 2.5,
            color: 0x38bdf8,
            alpha: 0.18 + 0.25 * nightFactor,
          });
        // Compact autonomous electric shuttle body
        g.ellipse(vp.x, vp.y - 2, 4.5, 2.6).fill({ color: 0xe2e8f0, alpha: 0.92 });
        g.circle(vp.x, vp.y - 3, 1.5).fill({ color: 0x22d3ee, alpha: 0.95 });
      }
    }

    // Subtle day/night & weather atmospheric tint over campus footprint
    if (nightFactor > 0.05) {
      drawIsoDiamond(g, -2, -2, w + 4, h + 4, tw, th, 0x030712, nightFactor * 0.24);
    }
    if (sunsetWarmth > 0.08) {
      drawIsoDiamond(g, -2, -2, w + 4, h + 4, tw, th, 0xf97316, sunsetWarmth * 0.07);
    }
    if (state.weather.heatDomeActive) {
      drawIsoDiamond(g, -2, -2, w + 4, h + 4, tw, th, 0xef4444, 0.07 + 0.03 * Math.sin(timeSec * 2.5));
    } else if (state.weather.polarVortexActive) {
      drawIsoDiamond(g, -2, -2, w + 4, h + 4, tw, th, 0x38bdf8, 0.08);
      // Drifting snow specks
      for (let i = 0; i < 24; i++) {
        const sx = ((i * 3.7 + timeSec * 0.9) % (w + 2)) - 1;
        const sy = ((i * 2.3 + timeSec * 0.55) % (h + 2)) - 1;
        const sp = gridToIso(sx, sy, tw, th);
        g.circle(sp.x, sp.y - 30 - (i % 5) * 8, 1.5).fill({ color: 0xe0f2fe, alpha: 0.65 });
      }
    }
  }

  // ============================================================================
  // Procedural 24 CampusBuildingKind Renderers
  // ============================================================================

  private drawBuilding(
    g: Graphics,
    b: CampusBuilding,
    state: SimulationState,
    hall: DataHallGrid | undefined,
    timeSec: number,
  ): void {
    const tw = CAMPUS_TILE_W;
    const th = CAMPUS_TILE_H;
    const underConstruction = b.constructionRemainingDays > 0;
    const alpha = underConstruction ? 0.62 : 1;

    // Ground drop shadow
    drawIsoShadow(g, b.x, b.y, b.width, b.height, tw, th, 5, 0.28);

    // Concrete foundation pad
    drawIsoDiamond(g, b.x, b.y, b.width, b.height, tw, th, 0x0f172a, 0.85, 0x334155, 0.5, 1);

    const center = getFootprintCenterIso(b.x, b.y, b.width, b.height, tw, th);

    switch (b.kind) {
      case 'data_hall':
        this.drawDataHallBuilding(g, b, hall, timeSec, alpha);
        break;
      case 'grid_substation':
        this.drawSubstation(g, b, false, timeSec, alpha);
        break;
      case 'hv_substation':
        this.drawSubstation(g, b, true, timeSec, alpha);
        break;
      case 'ups_bank':
        this.drawUpsBank(g, b, timeSec, alpha);
        break;
      case 'diesel_gen':
        this.drawDieselGen(g, b, timeSec, alpha);
        break;
      case 'gas_turbine':
        this.drawGasTurbine(g, b, timeSec, alpha);
        break;
      case 'solar_array':
        this.drawSolarArray(g, b, state, timeSec, alpha);
        break;
      case 'wind_turbine':
        this.drawWindTurbine(g, b, state, timeSec, alpha);
        break;
      case 'bess':
        this.drawBess(g, b, timeSec, alpha);
        break;
      case 'sofc':
        this.drawSofc(g, b, timeSec, alpha);
        break;
      case 'geothermal':
        this.drawGeothermal(g, b, timeSec, alpha);
        break;
      case 'smr':
        this.drawSmr(g, b, timeSec, alpha);
        break;
      case 'air_chiller':
        this.drawAirChiller(g, b, timeSec, alpha);
        break;
      case 'centrifugal_tower':
        this.drawCoolingTower(g, b, timeSec, alpha);
        break;
      case 'economizer':
        this.drawEconomizer(g, b, timeSec, alpha);
        break;
      case 'dry_cooler':
        this.drawDryCooler(g, b, timeSec, alpha);
        break;
      case 'seawater_hx':
        this.drawSeawaterHx(g, b, timeSec, alpha);
        break;
      case 'district_heating':
        this.drawDistrictHeating(g, b, timeSec, alpha);
        break;
      case 'sound_barrier':
        this.drawSoundBarrier(g, b, alpha);
        break;
      case 'green_park':
        this.drawGreenPark(g, b, timeSec, alpha);
        break;
      case 'rd_center':
        this.drawRdCenter(g, b, timeSec, alpha);
        break;
      case 'staff_lounge':
        this.drawStaffLounge(g, b, alpha);
        break;
      case 'drone_pad':
        this.drawDronePad(g, b, timeSec, alpha);
        break;
      case 'security_gate':
        this.drawSecurityGate(g, b, timeSec, alpha);
        break;
      case 'optical_ixp':
        this.drawOpticalIxp(g, b, timeSec, alpha);
        break;
    }

    // Status LED & bus color corner indicator
    if (!underConstruction) {
      const statusColor = b.isOnFire
        ? 0xef4444
        : b.isTripped || b.isOffline
          ? 0xf59e0b
          : b.health < 50
            ? 0xf97316
            : 0x10b981;
      const ledPulse = b.isOnFire || b.isTripped ? 0.4 + 0.6 * Math.abs(Math.sin(timeSec * 8)) : 0.9;
      const elev = this.getBuildingElevation(b);
      g.circle(center.x, center.y - elev - 4, 3).fill({ color: statusColor, alpha: ledPulse });
    }

    // Construction scaffolding & hazard border
    if (underConstruction) {
      const c = getFootprintIsoCorners(b.x, b.y, b.width, b.height, tw, th);
      g.poly([c.n.x, c.n.y, c.e.x, c.e.y, c.s.x, c.s.y, c.w.x, c.w.y]).stroke({
        width: 2,
        color: 0xf59e0b,
        alpha: 0.85,
      });
      // Vertical steel scaffold poles
      const h = 24;
      for (const pt of [c.n, c.e, c.s, c.w]) {
        g.moveTo(pt.x, pt.y).lineTo(pt.x, pt.y - h).stroke({ width: 1.5, color: 0xfbbf24, alpha: 0.7 });
      }
      g.poly([c.n.x, c.n.y - h, c.e.x, c.e.y - h, c.s.x, c.s.y - h, c.w.x, c.w.y - h]).stroke({
        width: 1,
        color: 0xfbbf24,
        alpha: 0.55,
      });
    }

    // Building-level fire flame animation
    if (b.isOnFire) {
      const elev = this.getBuildingElevation(b);
      const flick = Math.sin(timeSec * 14 + b.x) * 3;
      g.circle(center.x, center.y - elev + 2, 10 + flick * 0.4).fill({ color: 0xef4444, alpha: 0.45 });
      g.poly([
        center.x,
        center.y - elev - 18 - flick,
        center.x - 8,
        center.y - elev + 2,
        center.x + 8,
        center.y - elev + 2,
      ]).fill({ color: 0xf97316, alpha: 0.9 });
      g.poly([
        center.x,
        center.y - elev - 10 - flick * 0.5,
        center.x - 4,
        center.y - elev + 2,
        center.x + 4,
        center.y - elev + 2,
      ]).fill({ color: 0xfef08a, alpha: 0.95 });
    }
  }

  private drawDataHallBuilding(
    g: Graphics,
    b: CampusBuilding,
    hall: DataHallGrid | undefined,
    timeSec: number,
    alpha: number,
  ): void {
    const tw = CAMPUS_TILE_W;
    const th = CAMPUS_TILE_H;
    const era = hall?.era ?? 1;
    const lightsOut = hall?.isSealedLightsOut ?? false;

    const paletteByEra =
      era >= 4 || lightsOut
        ? { top: 0x1e293b, left: 0x0f172a, right: 0x090d16, accent: 0x38bdf8 }
        : era === 3
          ? { top: 0x293548, left: 0x1e293b, right: 0x131b29, accent: 0x818cf8 }
          : era === 2
            ? { top: 0x3b4d63, left: 0x28374a, right: 0x1b2636, accent: 0x0ea5e9 }
            : { top: 0x475569, left: 0x334155, right: 0x1e293b, accent: 0x22d3ee };

    const box = drawIsoBox(g, b.x + 0.15, b.y + 0.15, b.width - 0.3, b.height - 0.3, 30, tw, th, {
      top: paletteByEra.top,
      left: paletteByEra.left,
      right: paletteByEra.right,
      stroke: paletteByEra.accent,
      strokeAlpha: lightsOut ? 0.85 : 0.45,
      alpha,
    });

    // Architectural roof penthouse / parapet rim
    drawIsoBox(g, b.x + 0.45, b.y + 0.45, b.width - 0.9, b.height - 0.9, 5, tw, th, {
      top: lerpColor(paletteByEra.top, 0x94a3b8, 0.15),
      left: paletteByEra.left,
      right: paletteByEra.right,
      stroke: 0x64748b,
      strokeAlpha: 0.35,
      alpha,
    }, 30);

    // Rooftop HVAC / cooling pods
    const podCols = Math.max(1, Math.floor((b.width - 1.5) / 1.8));
    for (let i = 0; i < podCols; i++) {
      const px = b.x + 0.8 + i * 1.6;
      const py = b.y + 0.9;
      drawIsoBox(g, px, py, 0.9, 0.9, 5, tw, th, {
        top: 0x64748b,
        left: 0x475569,
        right: 0x334155,
        stroke: 0x94a3b8,
        strokeAlpha: 0.35,
        alpha,
      }, 35);
      // Spinning fan dot
      const pc = getFootprintCenterIso(px, py, 0.9, 0.9, tw, th);
      const ang = timeSec * 4 + i;
      g.moveTo(pc.x - Math.cos(ang) * 4, pc.y - 40 - Math.sin(ang) * 2)
        .lineTo(pc.x + Math.cos(ang) * 4, pc.y - 40 + Math.sin(ang) * 2)
        .stroke({ width: 1.5, color: 0x0f172a, alpha: 0.85 });
    }

    // Glowing architectural cyan/indigo accent lightbar along SW & SE eaves
    const glow = lightsOut ? 0.75 + 0.25 * Math.sin(timeSec * 3) : 0.78;
    g.moveTo(box.topW.x, box.topW.y + 4)
      .lineTo(box.topS.x, box.topS.y + 4)
      .lineTo(box.topE.x, box.topE.y + 4)
      .stroke({ width: 2.2, color: paletteByEra.accent, alpha: glow * alpha });

    // Architectural glass curtain-wall window strips & vertical steel mullions on SW & SE facades
    const windowColor = lightsOut ? 0x0284c7 : era >= 3 ? 0x818cf8 : 0x38bdf8;
    const windowAlpha = (lightsOut ? 0.35 : 0.52) * alpha;
    for (const rowOffset of [11, 19]) {
      // SW facade horizontal window ribbon
      g.moveTo(box.topW.x + 5, box.topW.y + rowOffset)
        .lineTo(box.topS.x - 5, box.topS.y + rowOffset)
        .stroke({ width: 2.6, color: windowColor, alpha: windowAlpha });
      // SE facade horizontal window ribbon
      g.moveTo(box.topS.x + 5, box.topS.y + rowOffset)
        .lineTo(box.topE.x - 5, box.topE.y + rowOffset)
        .stroke({ width: 2.6, color: windowColor, alpha: windowAlpha * 0.78 });
    }
    // Vertical facade structural fins (SW & SE)
    for (let f = 1; f <= 3; f++) {
      const t = f / 4;
      const fxL = box.topW.x + (box.topS.x - box.topW.x) * t;
      const fyL = box.topW.y + (box.topS.y - box.topW.y) * t;
      g.moveTo(fxL, fyL + 6).lineTo(fxL, fyL + 28).stroke({
        width: 1,
        color: 0x0f172a,
        alpha: 0.6 * alpha,
      });
      const fxR = box.topS.x + (box.topE.x - box.topS.x) * t;
      const fyR = box.topS.y + (box.topE.y - box.topS.y) * t;
      g.moveTo(fxR, fyR + 6).lineTo(fxR, fyR + 28).stroke({
        width: 1,
        color: 0x020617,
        alpha: 0.65 * alpha,
      });
    }

    // Rooftop dual-bus A/B power trunk conduits
    const roofBusA1 = gridToIso(b.x + 0.6, b.y + b.height - 0.7, tw, th);
    const roofBusA2 = gridToIso(b.x + b.width - 0.6, b.y + b.height - 0.7, tw, th);
    g.moveTo(roofBusA1.x, roofBusA1.y - 31)
      .lineTo(roofBusA2.x, roofBusA2.y - 31)
      .stroke({ width: 2, color: 0x06b6d4, alpha: 0.75 * alpha });
    const roofBusB1 = gridToIso(b.x + 0.6, b.y + b.height - 1.0, tw, th);
    const roofBusB2 = gridToIso(b.x + b.width - 0.6, b.y + b.height - 1.0, tw, th);
    g.moveTo(roofBusB1.x, roofBusB1.y - 31)
      .lineTo(roofBusB2.x, roofBusB2.y - 31)
      .stroke({ width: 1.8, color: 0xf97316, alpha: 0.65 * alpha });

    // Glowing security bay door & ground light spill on SE facade
    const doorMidX = (box.s.x + box.e.x) * 0.5;
    const doorMidY = (box.s.y + box.e.y) * 0.5;
    g.ellipse(doorMidX + 4, doorMidY + 2, 11, 5).fill({
      color: 0x38bdf8,
      alpha: 0.2 * alpha,
    });
    g.poly([
      doorMidX - 6,
      doorMidY - 1,
      doorMidX + 6,
      doorMidY - 4,
      doorMidX + 6,
      doorMidY - 14,
      doorMidX - 6,
      doorMidY - 11,
    ]).fill({ color: lightsOut ? 0x0284c7 : 0x38bdf8, alpha: 0.75 * alpha });
  }

  private drawSubstation(
    g: Graphics,
    b: CampusBuilding,
    isHv: boolean,
    timeSec: number,
    alpha: number,
  ): void {
    const tw = CAMPUS_TILE_W;
    const th = CAMPUS_TILE_H;
    const busColor = b.busGroup === 'B' ? 0xf97316 : 0x06b6d4;

    // Gravel yard
    drawIsoDiamond(g, b.x + 0.1, b.y + 0.1, b.width - 0.2, b.height - 0.2, tw, th, 0x1e293b, 0.9 * alpha);

    // Main step-down transformer blocks
    const count = isHv ? 3 : 2;
    for (let i = 0; i < count; i++) {
      const tx = b.x + 0.4 + i * ((b.width - 0.9) / count);
      const ty = b.y + 0.5;
      drawIsoBox(g, tx, ty, 0.9, b.height * 0.45, isHv ? 20 : 16, tw, th, {
        top: 0x475569,
        left: 0x334155,
        right: 0x1e293b,
        stroke: busColor,
        strokeAlpha: 0.55,
        alpha,
      });
      // Porcelain bushings
      const bc = getFootprintCenterIso(tx, ty, 0.9, b.height * 0.45, tw, th);
      const topY = bc.y - (isHv ? 20 : 16);
      for (let k = -1; k <= 1; k++) {
        g.moveTo(bc.x + k * 5, topY)
          .lineTo(bc.x + k * 5, topY - (isHv ? 11 : 7))
          .stroke({ width: 2, color: 0xe2e8f0, alpha: 0.9 * alpha });
        g.circle(bc.x + k * 5, topY - (isHv ? 11 : 7), 1.8).fill({
          color: busColor,
          alpha: (0.5 + 0.5 * Math.sin(timeSec * 6 + k + i)) * alpha,
        });
      }
    }

    // Steel overhead gantry frame
    const p1 = gridToIso(b.x + 0.3, b.y + b.height - 0.5, tw, th);
    const p2 = gridToIso(b.x + b.width - 0.3, b.y + b.height - 0.5, tw, th);
    const gh = isHv ? 30 : 22;
    g.moveTo(p1.x, p1.y).lineTo(p1.x, p1.y - gh)
      .lineTo(p2.x, p2.y - gh).lineTo(p2.x, p2.y)
      .stroke({ width: 2, color: 0x94a3b8, alpha: 0.8 * alpha });

    // Glowing busbar line across gantry
    g.moveTo(p1.x, p1.y - gh + 2).lineTo(p2.x, p2.y - gh + 2).stroke({
      width: 2.5,
      color: busColor,
      alpha: 0.85 * alpha,
    });
  }

  private drawUpsBank(g: Graphics, b: CampusBuilding, timeSec: number, alpha: number): void {
    const tw = CAMPUS_TILE_W;
    const th = CAMPUS_TILE_H;
    const busColor = b.busGroup === 'B' ? 0xf97316 : 0x06b6d4;
    const soc = b.storageMwh && b.storageMwh > 0 ? clamp((b.currentSocMwh ?? b.storageMwh) / b.storageMwh, 0, 1) : 1;

    drawIsoBox(g, b.x + 0.2, b.y + 0.2, b.width - 0.4, b.height - 0.4, 18, tw, th, {
      top: 0x334155,
      left: 0x1e293b,
      right: 0x0f172a,
      stroke: busColor,
      strokeAlpha: 0.6,
      alpha,
    });

    // Battery SoC roof bar
    const c = getFootprintCenterIso(b.x, b.y, b.width, b.height, tw, th);
    const barW = 28;
    g.rect(c.x - barW * 0.5, c.y - 23, barW, 5).fill({ color: 0x020617, alpha: 0.85 * alpha });
    g.rect(c.x - barW * 0.5 + 1, c.y - 22, (barW - 2) * soc, 3).fill({
      color: soc > 0.35 ? 0x10b981 : 0xf59e0b,
      alpha: (0.75 + 0.25 * Math.sin(timeSec * 3)) * alpha,
    });
  }

  private drawDieselGen(g: Graphics, b: CampusBuilding, timeSec: number, alpha: number): void {
    const tw = CAMPUS_TILE_W;
    const th = CAMPUS_TILE_H;
    const isRunning = b.currentLoadKw > 0 && !b.isOffline && !b.isTripped;

    // Industrial yellow-slate generator housing
    drawIsoBox(g, b.x + 0.2, b.y + 0.2, b.width - 0.4, b.height * 0.58, 17, tw, th, {
      top: 0xca8a04,
      left: 0xa16207,
      right: 0x713f12,
      stroke: 0xfef08a,
      strokeAlpha: 0.4,
      alpha,
    });

    // Cylindrical diesel day-tank beside housing
    const tankPos = gridToIso(b.x + b.width * 0.5, b.y + b.height * 0.78, tw, th);
    drawIsoCylinder(g, tankPos.x, tankPos.y, 12, 6, 10, 0x64748b, 0x475569, 0x334155, 0x94a3b8, alpha);

    // Exhaust stack
    const stackPos = gridToIso(b.x + 0.7, b.y + 0.5, tw, th);
    g.moveTo(stackPos.x, stackPos.y - 16)
      .lineTo(stackPos.x, stackPos.y - 30)
      .stroke({ width: 3.5, color: 0x94a3b8, alpha });

    // Animated diesel exhaust smoke particles when running!
    if (isRunning) {
      for (let i = 0; i < 4; i++) {
        const phase = (timeSec * 1.4 + i * 0.25) % 1;
        const px = stackPos.x + phase * 10 + Math.sin(timeSec * 3 + i) * 3;
        const py = stackPos.y - 32 - phase * 26;
        const r = 3 + phase * 7;
        g.circle(px, py, r).fill({ color: 0x475569, alpha: (1 - phase) * 0.55 });
      }
    }
  }

  private drawGasTurbine(g: Graphics, b: CampusBuilding, timeSec: number, alpha: number): void {
    const tw = CAMPUS_TILE_W;
    const th = CAMPUS_TILE_H;
    const isRunning = b.currentLoadKw > 0 && !b.isOffline;

    // Main sleek silver-steel turbine hall
    drawIsoBox(g, b.x + 0.2, b.y + 0.3, b.width - 0.5, b.height - 0.6, 20, tw, th, {
      top: 0x64748b,
      left: 0x475569,
      right: 0x334155,
      stroke: 0xf97316,
      strokeAlpha: 0.45,
      alpha,
    });

    // Twin vertical HRSG exhaust stacks
    for (let i = 0; i < 2; i++) {
      const sp = gridToIso(b.x + 0.9 + i * 1.2, b.y + 0.8, tw, th);
      drawIsoCylinder(g, sp.x, sp.y - 18, 5, 2.5, 16, 0x94a3b8, 0x64748b, 0x475569, 0xcbd5e1, alpha);
      if (isRunning) {
        const phase = (timeSec * 1.8 + i * 0.5) % 1;
        g.circle(sp.x + phase * 6, sp.y - 36 - phase * 18, 4 + phase * 5).fill({
          color: 0xe2e8f0,
          alpha: (1 - phase) * 0.38,
        });
      }
    }
  }

  private drawSolarArray(
    g: Graphics,
    b: CampusBuilding,
    state: SimulationState,
    timeSec: number,
    alpha: number,
  ): void {
    const tw = CAMPUS_TILE_W;
    const th = CAMPUS_TILE_H;
    const irradiance = state.weather.solarIrradiance;
    const dust = clamp(b.dustPenalty, 0, 0.5);

    const basePanel = lerpColor(0x0f2547, 0x2563eb, irradiance * 0.75);
    const panelColor = lerpColor(basePanel, 0x78553a, dust * 1.3);
    const sheenPhase = 0.5 + 0.5 * Math.sin(timeSec * 1.8 + b.x * 0.7);

    const rows = Math.max(2, Math.floor(b.height));
    const cols = Math.max(2, Math.floor(b.width));
    const cellW = (b.width - 0.3) / cols;
    const cellH = (b.height - 0.3) / rows;

    for (let ry = 0; ry < rows; ry++) {
      for (let rx = 0; rx < cols; rx++) {
        const px = b.x + 0.15 + rx * cellW;
        const py = b.y + 0.15 + ry * cellH;
        drawIsoBox(g, px + 0.05, py + 0.05, cellW - 0.1, cellH - 0.12, 4, tw, th, {
          top: lerpColor(panelColor, 0x60a5fa, sheenPhase * irradiance * 0.3),
          left: 0x1e293b,
          right: 0x0f172a,
          stroke: 0x93c5fd,
          strokeAlpha: 0.35 + irradiance * 0.25,
          alpha,
        });
      }
    }
  }

  private drawWindTurbine(
    g: Graphics,
    b: CampusBuilding,
    state: SimulationState,
    timeSec: number,
    alpha: number,
  ): void {
    const tw = CAMPUS_TILE_W;
    const th = CAMPUS_TILE_H;
    const c = getFootprintCenterIso(b.x, b.y, b.width, b.height, tw, th);

    // Reinforced octagonal concrete footing
    drawIsoCylinder(g, c.x, c.y, 14, 7, 5, 0x475569, 0x334155, 0x1e293b, 0x94a3b8, alpha);

    // Tapered white tubular steel tower
    const hubY = c.y - 68;
    g.poly([c.x - 5, c.y - 4, c.x + 5, c.y - 4, c.x + 2.2, hubY, c.x - 2.2, hubY]).fill({
      color: 0xe2e8f0,
      alpha,
    });
    g.poly([c.x, c.y - 4, c.x + 5, c.y - 4, c.x + 2.2, hubY, c.x, hubY]).fill({
      color: 0x94a3b8,
      alpha,
    });

    // Nacelle
    g.roundRect(c.x - 6, hubY - 4, 12, 7, 3).fill({ color: 0xf8fafc, alpha });

    // Rotating 3-blade rotor
    const windSpeed = b.isOffline || b.isTripped ? 0.1 : Math.max(0.4, state.weather.windSpeedMs * 0.32);
    const baseAngle = timeSec * windSpeed + b.x * 1.3;
    const bladeLen = 28;
    for (let i = 0; i < 3; i++) {
      const ang = baseAngle + (i * Math.PI * 2) / 3;
      const tipX = c.x + Math.cos(ang) * bladeLen;
      const tipY = hubY + Math.sin(ang) * bladeLen * 0.88;
      const sideX = -Math.sin(ang) * 2.5;
      const sideY = Math.cos(ang) * 2.5;
      g.poly([
        c.x + sideX,
        hubY + sideY,
        tipX,
        tipY,
        c.x - sideX * 0.4,
        hubY - sideY * 0.4,
      ]).fill({ color: 0xf1f5f9, alpha: 0.95 * alpha });
    }
    // Red aviation warning light on hub
    g.circle(c.x, hubY, 2.5).fill({
      color: Math.sin(timeSec * 3.5) > 0 ? 0xef4444 : 0x64748b,
      alpha,
    });
  }

  private drawBess(g: Graphics, b: CampusBuilding, timeSec: number, alpha: number): void {
    const tw = CAMPUS_TILE_W;
    const th = CAMPUS_TILE_H;
    const soc = b.storageMwh && b.storageMwh > 0 ? clamp((b.currentSocMwh ?? 0) / b.storageMwh, 0, 1) : 0.5;
    const cols = Math.max(2, Math.floor(b.width));
    const colW = (b.width - 0.4) / cols;

    for (let i = 0; i < cols; i++) {
      const bx = b.x + 0.2 + i * colW;
      const box = drawIsoBox(g, bx + 0.06, b.y + 0.2, colW - 0.12, b.height - 0.4, 15, tw, th, {
        top: 0x1e293b,
        left: 0x0f172a,
        right: 0x090d16,
        stroke: 0x22d3ee,
        strokeAlpha: 0.45,
        alpha,
      });

      // Glowing emerald/cyan SoC strip along front face
      const stripColor = soc > 0.25 ? 0x10b981 : 0xf59e0b;
      const pulse = 0.7 + 0.3 * Math.sin(timeSec * 3 + i);
      const midX = (box.topW.x + box.topS.x) * 0.5;
      const midY = (box.topW.y + box.topS.y) * 0.5 + 5;
      g.circle(midX, midY, 2.5).fill({ color: stripColor, alpha: pulse * alpha });
    }

    // Overall BESS SoC telemetry bar
    const c = getFootprintCenterIso(b.x, b.y, b.width, b.height, tw, th);
    g.rect(c.x - 18, c.y - 22, 36, 5).fill({ color: 0x020617, alpha: 0.9 * alpha });
    g.rect(c.x - 17, c.y - 21, 34 * soc, 3).fill({
      color: soc > 0.2 ? 0x22d3ee : 0xf43f5e,
      alpha,
    });
  }

  private drawSofc(g: Graphics, b: CampusBuilding, timeSec: number, alpha: number): void {
    const tw = CAMPUS_TILE_W;
    const th = CAMPUS_TILE_H;
    // Sleek clean white-teal fuel cell modules
    const modules = Math.max(2, Math.floor(b.width));
    const mw = (b.width - 0.4) / modules;
    for (let i = 0; i < modules; i++) {
      drawIsoBox(g, b.x + 0.2 + i * mw + 0.05, b.y + 0.25, mw - 0.1, b.height - 0.5, 18, tw, th, {
        top: 0xdbeafe,
        left: 0x94a3b8,
        right: 0x64748b,
        stroke: 0x14b8a6,
        strokeAlpha: 0.7,
        alpha,
      });
    }
    const c = getFootprintCenterIso(b.x, b.y, b.width, b.height, tw, th);
    const glow = 0.55 + 0.45 * Math.sin(timeSec * 2.5);
    g.ellipse(c.x, c.y - 19, 12, 5).fill({ color: 0x14b8a6, alpha: 0.35 * glow * alpha });
  }

  private drawGeothermal(g: Graphics, b: CampusBuilding, timeSec: number, alpha: number): void {
    const tw = CAMPUS_TILE_W;
    const th = CAMPUS_TILE_H;
    const c = getFootprintCenterIso(b.x, b.y, b.width, b.height, tw, th);

    // Turbine generator hall
    drawIsoBox(g, b.x + 0.2, b.y + 0.2, b.width * 0.55, b.height - 0.4, 18, tw, th, {
      top: 0x475569,
      left: 0x334155,
      right: 0x1e293b,
      stroke: 0xf97316,
      strokeAlpha: 0.5,
      alpha,
    });

    // Steam flash separator cylinder
    const sepPos = gridToIso(b.x + b.width * 0.75, b.y + b.height * 0.5, tw, th);
    drawIsoCylinder(g, sepPos.x, sepPos.y, 11, 5.5, 24, 0xcbd5e1, 0x94a3b8, 0x64748b, 0xf8fafc, alpha);

    // Geothermal steam wisps
    for (let i = 0; i < 3; i++) {
      const p = (timeSec * 0.9 + i * 0.33) % 1;
      g.circle(sepPos.x + Math.sin(timeSec + i) * 4, sepPos.y - 26 - p * 22, 4 + p * 7).fill({
        color: 0xe2e8f0,
        alpha: (1 - p) * 0.38 * alpha,
      });
    }

    // Orange magma heat-exchanger pipe accent
    g.moveTo(c.x - 10, c.y - 12).lineTo(sepPos.x, sepPos.y - 12).stroke({
      width: 2.5,
      color: 0xf97316,
      alpha: 0.85 * alpha,
    });
  }

  private drawSmr(g: Graphics, b: CampusBuilding, timeSec: number, alpha: number): void {
    const tw = CAMPUS_TILE_W;
    const th = CAMPUS_TILE_H;
    const c = getFootprintCenterIso(b.x, b.y, b.width, b.height, tw, th);
    const refueling = (b.smrRefuelRemainingDays ?? 0) > 0;

    // Reactor turbine annex base
    drawIsoBox(g, b.x + 0.2, b.y + 0.2, b.width - 0.4, b.height - 0.4, 14, tw, th, {
      top: 0x334155,
      left: 0x1e293b,
      right: 0x0f172a,
      stroke: 0x38bdf8,
      strokeAlpha: 0.55,
      alpha,
    });

    // Reinforced Concrete Cylindrical Containment Vessel
    const rx = Math.min(b.width, b.height) * 10.5;
    const ry = rx * 0.52;
    drawIsoCylinder(g, c.x, c.y - 10, rx, ry, 24, 0x94a3b8, 0x64748b, 0x475569, 0xcbd5e1, alpha);

    // Hemispherical Containment Dome
    g.ellipse(c.x, c.y - 34, rx, ry * 1.15).fill({ color: 0xcbd5e1, alpha });
    g.ellipse(c.x - rx * 0.15, c.y - 36, rx * 0.65, ry * 0.7).fill({ color: 0xe2e8f0, alpha: 0.5 * alpha });

    // Glowing Cerenkov-cyan core status ring (amber when refueling)
    const ringColor = refueling ? 0xf59e0b : 0x38bdf8;
    const pulse = 0.65 + 0.35 * Math.sin(timeSec * 3.2);
    g.ellipse(c.x, c.y - 33, rx * 0.82, ry * 0.82).stroke({
      width: 2.5,
      color: ringColor,
      alpha: pulse * alpha,
    });
    g.circle(c.x, c.y - 38, 4.5).fill({ color: ringColor, alpha: pulse * alpha });
  }

  private drawAirChiller(g: Graphics, b: CampusBuilding, timeSec: number, alpha: number): void {
    const tw = CAMPUS_TILE_W;
    const th = CAMPUS_TILE_H;
    drawIsoBox(g, b.x + 0.15, b.y + 0.15, b.width - 0.3, b.height - 0.3, 14, tw, th, {
      top: 0x475569,
      left: 0x334155,
      right: 0x1e293b,
      stroke: 0x38bdf8,
      strokeAlpha: 0.5,
      alpha,
    });

    // Rows of spinning top condenser fans
    const fanCount = Math.max(2, Math.floor(b.width));
    for (let i = 0; i < fanCount; i++) {
      const fc = gridToIso(b.x + 0.5 + i * ((b.width - 1) / Math.max(1, fanCount - 1)), b.y + b.height * 0.5, tw, th);
      const fy = fc.y - 15;
      g.ellipse(fc.x, fy, 7.5, 4).fill({ color: 0x0f172a, alpha });
      const ang = timeSec * (b.isOffline ? 0 : 7) + i;
      g.moveTo(fc.x - Math.cos(ang) * 6, fy - Math.sin(ang) * 3)
        .lineTo(fc.x + Math.cos(ang) * 6, fy + Math.sin(ang) * 3)
        .moveTo(fc.x - Math.sin(ang) * 6, fy + Math.cos(ang) * 3)
        .lineTo(fc.x + Math.sin(ang) * 6, fy - Math.cos(ang) * 3)
        .stroke({ width: 1.5, color: 0x7dd3fc, alpha: 0.9 * alpha });
    }
  }

  private drawCoolingTower(g: Graphics, b: CampusBuilding, timeSec: number, alpha: number): void {
    const tw = CAMPUS_TILE_W;
    const th = CAMPUS_TILE_H;

    // Industrial basin base
    drawIsoBox(g, b.x + 0.15, b.y + 0.15, b.width - 0.3, b.height - 0.3, 18, tw, th, {
      top: 0x475569,
      left: 0x334155,
      right: 0x1e293b,
      stroke: 0x0ea5e9,
      strokeAlpha: 0.5,
      alpha,
    });

    // Twin cooling tower fan shrouds with rotating fan blades + rising vapor plumes!
    const cells = Math.max(1, Math.min(3, Math.floor(b.width)));
    for (let i = 0; i < cells; i++) {
      const fx = b.x + ((i + 0.5) / cells) * b.width;
      const fy = b.y + b.height * 0.5;
      const p = gridToIso(fx, fy, tw, th);
      const topY = p.y - 26;

      drawIsoCylinder(g, p.x, p.y - 18, 12, 6, 8, 0x0f172a, 0x64748b, 0x334155, 0x94a3b8, alpha);

      // Rotating fan blades
      const spin = b.isOffline ? 0 : timeSec * 5.5 + i * 1.1;
      for (let bl = 0; bl < 4; bl++) {
        const ang = spin + (bl * Math.PI) / 2;
        g.moveTo(p.x, topY)
          .lineTo(p.x + Math.cos(ang) * 9, topY + Math.sin(ang) * 4.5)
          .stroke({ width: 2, color: 0x94a3b8, alpha: 0.95 * alpha });
      }

      // Evaporative mist plumes
      if (!b.isOffline && !b.isTripped) {
        for (let m = 0; m < 3; m++) {
          const ph = (timeSec * 0.75 + m * 0.33 + i * 0.2) % 1;
          g.circle(p.x + Math.sin(timeSec + m + i) * 4, topY - 4 - ph * 26, 4 + ph * 9).fill({
            color: 0xe0f2fe,
            alpha: (1 - ph) * 0.28 * alpha,
          });
        }
      }
    }
  }

  private drawEconomizer(g: Graphics, b: CampusBuilding, timeSec: number, alpha: number): void {
    const tw = CAMPUS_TILE_W;
    const th = CAMPUS_TILE_H;
    drawIsoBox(g, b.x + 0.15, b.y + 0.15, b.width - 0.3, b.height - 0.3, 15, tw, th, {
      top: 0x3b82f6,
      left: 0x1d4ed8,
      right: 0x1e3a8a,
      stroke: 0x93c5fd,
      strokeAlpha: 0.55,
      alpha,
    });
    const c = getFootprintCenterIso(b.x, b.y, b.width, b.height, tw, th);
    const pulse = 0.4 + 0.4 * Math.sin(timeSec * 3);
    g.ellipse(c.x, c.y - 16, 12, 5).fill({ color: 0xbae6fd, alpha: pulse * alpha });
  }

  private drawDryCooler(g: Graphics, b: CampusBuilding, timeSec: number, alpha: number): void {
    const tw = CAMPUS_TILE_W;
    const th = CAMPUS_TILE_H;
    drawIsoBox(g, b.x + 0.15, b.y + 0.15, b.width - 0.3, b.height - 0.3, 10, tw, th, {
      top: 0x64748b,
      left: 0x475569,
      right: 0x334155,
      stroke: 0x22d3ee,
      strokeAlpha: 0.5,
      alpha,
    });
    // 2x3 dry-cooler axial fans
    const cols = Math.max(2, Math.floor(b.width));
    const rows = Math.max(1, Math.floor(b.height));
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const p = gridToIso(b.x + (c + 0.5) * (b.width / cols), b.y + (r + 0.5) * (b.height / rows), tw, th);
        const y = p.y - 11;
        g.ellipse(p.x, y, 5.5, 2.8).fill({ color: 0x0f172a, alpha });
        const ang = timeSec * 6.5 + r + c;
        g.moveTo(p.x - Math.cos(ang) * 4.5, y - Math.sin(ang) * 2.2)
          .lineTo(p.x + Math.cos(ang) * 4.5, y + Math.sin(ang) * 2.2)
          .stroke({ width: 1.5, color: 0x38bdf8, alpha: 0.85 * alpha });
      }
    }
  }

  private drawSeawaterHx(g: Graphics, b: CampusBuilding, timeSec: number, alpha: number): void {
    const tw = CAMPUS_TILE_W;
    const th = CAMPUS_TILE_H;
    drawIsoBox(g, b.x + 0.15, b.y + 0.15, b.width - 0.3, b.height - 0.3, 18, tw, th, {
      top: 0x0e7490,
      left: 0x155e75,
      right: 0x164e63,
      stroke: 0x67e8f9,
      strokeAlpha: 0.65,
      alpha,
    });
    // Marine intake/outfall pipe manifold
    const c = getFootprintCenterIso(b.x, b.y, b.width, b.height, tw, th);
    const wave = Math.sin(timeSec * 3) * 2;
    g.circle(c.x - 8, c.y - 20, 4).fill({ color: 0x22d3ee, alpha: 0.85 * alpha });
    g.circle(c.x + 8, c.y - 20 + wave * 0.2, 4).fill({ color: 0x38bdf8, alpha: 0.85 * alpha });
  }

  private drawDistrictHeating(g: Graphics, b: CampusBuilding, timeSec: number, alpha: number): void {
    const tw = CAMPUS_TILE_W;
    const th = CAMPUS_TILE_H;
    drawIsoBox(g, b.x + 0.15, b.y + 0.15, b.width - 0.3, b.height - 0.3, 18, tw, th, {
      top: 0x7c2d12,
      left: 0x9a3412,
      right: 0x431407,
      stroke: 0xfb923c,
      strokeAlpha: 0.65,
      alpha,
    });
    const c = getFootprintCenterIso(b.x, b.y, b.width, b.height, tw, th);
    const pulse = 0.6 + 0.4 * Math.sin(timeSec * 3);
    g.ellipse(c.x, c.y - 20, 11, 5).fill({ color: 0xf97316, alpha: pulse * 0.6 * alpha });
  }

  private drawSoundBarrier(g: Graphics, b: CampusBuilding, alpha: number): void {
    const tw = CAMPUS_TILE_W;
    const th = CAMPUS_TILE_H;
    drawIsoBox(g, b.x + 0.1, b.y + 0.1, b.width - 0.2, b.height - 0.2, 22, tw, th, {
      top: 0x64748b,
      left: 0x475569,
      right: 0x334155,
      stroke: 0x10b981,
      strokeAlpha: 0.55,
      alpha,
    });
  }

  private drawGreenPark(g: Graphics, b: CampusBuilding, timeSec: number, alpha: number): void {
    const tw = CAMPUS_TILE_W;
    const th = CAMPUS_TILE_H;
    drawIsoBox(g, b.x + 0.08, b.y + 0.08, b.width - 0.16, b.height - 0.16, 4, tw, th, {
      top: 0x15803d,
      left: 0x166534,
      right: 0x14532d,
      stroke: 0x4ade80,
      strokeAlpha: 0.45,
      alpha,
    });

    // Stylized swaying park trees
    const sway = Math.sin(timeSec * 1.6 + b.x) * 1.2;
    const trees = [
      [0.3, 0.35],
      [0.7, 0.3],
      [0.45, 0.72],
      [0.75, 0.7],
    ];
    for (const [fx, fy] of trees) {
      const tp = gridToIso(b.x + b.width * fx, b.y + b.height * fy, tw, th);
      g.moveTo(tp.x, tp.y - 4).lineTo(tp.x + sway * 0.3, tp.y - 12).stroke({
        width: 2.5,
        color: 0x78350f,
        alpha,
      });
      g.circle(tp.x + sway, tp.y - 16, 6.5).fill({ color: 0x22c55e, alpha: 0.92 * alpha });
      g.circle(tp.x - 2 + sway, tp.y - 18, 4).fill({ color: 0x4ade80, alpha: 0.75 * alpha });
    }
  }

  private drawRdCenter(g: Graphics, b: CampusBuilding, timeSec: number, alpha: number): void {
    const tw = CAMPUS_TILE_W;
    const th = CAMPUS_TILE_H;
    drawIsoBox(g, b.x + 0.15, b.y + 0.15, b.width - 0.3, b.height - 0.3, 24, tw, th, {
      top: 0x1e3a5f,
      left: 0x172554,
      right: 0x0f172a,
      stroke: 0x38bdf8,
      strokeAlpha: 0.75,
      alpha,
    });
    // Glowing lab skylight dome
    const c = getFootprintCenterIso(b.x, b.y, b.width, b.height, tw, th);
    const pulse = 0.65 + 0.35 * Math.sin(timeSec * 2.5);
    g.ellipse(c.x, c.y - 26, 14, 7).fill({ color: 0x38bdf8, alpha: 0.55 * pulse * alpha });
    // Rotating comms dish
    g.moveTo(c.x, c.y - 28).lineTo(c.x + Math.cos(timeSec) * 6, c.y - 36).stroke({
      width: 2,
      color: 0xe2e8f0,
      alpha,
    });
  }

  private drawOpticalIxp(g: Graphics, b: CampusBuilding, timeSec: number, alpha: number): void {
    const tw = CAMPUS_TILE_W;
    const th = CAMPUS_TILE_H;
    drawIsoBox(g, b.x + 0.15, b.y + 0.15, b.width - 0.3, b.height - 0.3, 20, tw, th, {
      top: 0x134e4a,
      left: 0x0f3b3e,
      right: 0x0a252a,
      stroke: 0x2dd4bf,
      strokeAlpha: 0.85,
      alpha,
    });
    // Optical core tower & pulsing low-latency laser ring
    const c = getFootprintCenterIso(b.x, b.y, b.width, b.height, tw, th);
    const pulse = (timeSec * 1.4) % 1;
    g.moveTo(c.x, c.y - 20).lineTo(c.x, c.y - 38).stroke({
      width: 2.5,
      color: 0x5eead4,
      alpha,
    });
    g.circle(c.x, c.y - 38, 3).fill({ color: 0x99f6e4, alpha });
    // Expanding emerald/cyan fiber telemetry pulse ring
    g.ellipse(c.x, c.y - 36, 4 + pulse * 14, 2 + pulse * 7).stroke({
      width: 1.5,
      color: 0x2dd4bf,
      alpha: (1 - pulse) * 0.8 * alpha,
    });
  }

  private drawStaffLounge(g: Graphics, b: CampusBuilding, alpha: number): void {
    const tw = CAMPUS_TILE_W;
    const th = CAMPUS_TILE_H;
    const box = drawIsoBox(g, b.x + 0.15, b.y + 0.15, b.width - 0.3, b.height - 0.3, 18, tw, th, {
      top: 0x475569,
      left: 0x334155,
      right: 0x1e293b,
      stroke: 0xfbbf24,
      strokeAlpha: 0.45,
      alpha,
    });
    // Warm amber lit office windows along left & right facades
    g.moveTo(box.w.x + 4, box.w.y - 8)
      .lineTo(box.s.x - 4, box.s.y - 8)
      .lineTo(box.e.x - 4, box.e.y - 8)
      .stroke({ width: 3.5, color: 0xfef08a, alpha: 0.75 * alpha });
  }

  private drawDronePad(g: Graphics, b: CampusBuilding, timeSec: number, alpha: number): void {
    const tw = CAMPUS_TILE_W;
    const th = CAMPUS_TILE_H;
    drawIsoBox(g, b.x + 0.15, b.y + 0.15, b.width - 0.3, b.height - 0.3, 5, tw, th, {
      top: 0x334155,
      left: 0x1e293b,
      right: 0x0f172a,
      stroke: 0xfacc15,
      strokeAlpha: 0.6,
      alpha,
    });
    const c = getFootprintCenterIso(b.x, b.y, b.width, b.height, tw, th);
    const y = c.y - 6;
    const blink = 0.5 + 0.5 * Math.sin(timeSec * 5);
    g.ellipse(c.x, y, 16, 8).stroke({ width: 2, color: 0xfacc15, alpha: (0.65 + 0.35 * blink) * alpha });
    // Crosshair
    g.moveTo(c.x - 8, y).lineTo(c.x + 8, y).moveTo(c.x, y - 4).lineTo(c.x, y + 4).stroke({
      width: 1.5,
      color: 0x38bdf8,
      alpha: 0.85 * alpha,
    });
  }

  private drawSecurityGate(g: Graphics, b: CampusBuilding, timeSec: number, alpha: number): void {
    const tw = CAMPUS_TILE_W;
    const th = CAMPUS_TILE_H;
    // Guard booth
    drawIsoBox(g, b.x + 0.15, b.y + 0.2, 0.85, 0.85, 16, tw, th, {
      top: 0x475569,
      left: 0x334155,
      right: 0x1e293b,
      stroke: 0x38bdf8,
      strokeAlpha: 0.6,
      alpha,
    });
    // Barrier boom arm
    const p0 = gridToIso(b.x + 1.0, b.y + b.height * 0.5, tw, th);
    const p1 = gridToIso(b.x + b.width - 0.2, b.y + b.height * 0.5, tw, th);
    g.moveTo(p0.x, p0.y - 6).lineTo(p1.x, p1.y - 6).stroke({
      width: 2.5,
      color: 0xef4444,
      alpha: 0.9 * alpha,
    });
    // Security beacon
    g.circle(p0.x, p0.y - 16, 2.5).fill({
      color: Math.sin(timeSec * 6) > 0 ? 0x38bdf8 : 0x1e293b,
      alpha,
    });
  }

  // ============================================================================
  // Pooled Floating Badges & Flashing Warning Indicators (Zero per-frame allocs)
  // ============================================================================

  private syncBadges(state: SimulationState, timeSec: number): void {
    const activeHallIds = new Set<string>();
    const activeWarningIds = new Set<string>();

    for (const b of state.buildings) {
      const center = getFootprintCenterIso(b.x, b.y, b.width, b.height, CAMPUS_TILE_W, CAMPUS_TILE_H);
      const elev = this.getBuildingElevation(b);

      // 1. Data Hall Mini Status Badge: [Hall A | 12.4 MW | PUE 1.14 | 24°C | T4 | 🤖100%]
      if (b.kind === 'data_hall' && b.linkedHallId) {
        const hall = state.halls[b.linkedHallId];
        if (hall) {
          activeHallIds.add(hall.hallId);
          const mw = (hall.itLoadKw / 1000).toFixed(hall.itLoadKw >= 1000 ? 1 : 2);
          const pueStr = hall.itLoadKw > 0 ? hall.pue.toFixed(2) : '—';
          const tempStr = `${Math.round(hall.avgTemp)}°C`;
          const tierStr = `T${hall.hallTier}`;
          const autoStr = `🤖${Math.round(hall.autonomyPct)}%`;
          const textStr = `${hall.name} | ${mw}MW | PUE ${pueStr} | ${tempStr} | ${tierStr} | ${autoStr}`;

          const hasCrit = hall.fireTiles.length > 0 || hall.maxTemp >= 42 || hall.leakTiles.length > 0;
          const borderColor = hasCrit
            ? 0xef4444
            : hall.isSealedLightsOut
              ? 0x38bdf8
              : 0x334155;

          let badge = this.hallBadges.get(hall.hallId);
          if (!badge) {
            const container = new Container();
            const bg = new Graphics();
            const label = new Text({
              text: textStr,
              style: {
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
                fontSize: 10.5,
                fontWeight: '600',
                fill: 0xf1f5f9,
              },
            });
            label.anchor.set(0.5, 0.5);
            container.addChild(bg, label);
            this.badgeLayer.addChild(container);
            badge = {
              container,
              bg,
              label,
              lastText: '',
              lastBorderColor: -1,
              hallId: hall.hallId,
              buildingId: b.id,
              bounds: { x: 0, y: 0, w: 0, h: 0 },
            };
            this.hallBadges.set(hall.hallId, badge);
          }

          if (badge.lastText !== textStr || badge.lastBorderColor !== borderColor) {
            badge.lastText = textStr;
            badge.lastBorderColor = borderColor;
            badge.label.text = textStr;
            const padX = 8;
            const padY = 4;
            const bw = Math.ceil(badge.label.width) + padX * 2;
            const bh = Math.ceil(badge.label.height) + padY * 2;
            badge.bg.clear();
            badge.bg
              .roundRect(-bw * 0.5, -bh * 0.5, bw, bh, 4)
              .fill({ color: 0x090d14, alpha: 0.88 })
              .stroke({ width: 1.2, color: borderColor, alpha: 0.9 });
            badge.bounds.w = bw;
            badge.bounds.h = bh;
          }

          const bx = center.x;
          const by = center.y - elev - 24;
          badge.container.position.set(bx, by);
          badge.container.visible = true;
          badge.bounds.x = bx - badge.bounds.w * 0.5;
          badge.bounds.y = by - badge.bounds.h * 0.5;
        }
      }

      // 2. Flashing Warning Icons (🔥 overheat/fire, ⚡ tripped/offline, 💧 leak)
      let warnIcon = '';
      if (b.isOnFire) {
        warnIcon = '🔥';
      } else if (b.linkedHallId && state.halls[b.linkedHallId]) {
        const hall = state.halls[b.linkedHallId];
        if (hall.fireTiles.length > 0 || hall.maxTemp >= 40) warnIcon = '🔥';
        else if (hall.leakTiles.length > 0) warnIcon = '💧';
        else if (hall.tiles.some((t) => t.kind === 'rack' && t.isOffline)) warnIcon = '⚡';
      } else if (b.isTripped || b.isOffline) {
        warnIcon = '⚡';
      }

      if (warnIcon) {
        activeWarningIds.add(b.id);
        let wb = this.warningBadges.get(b.id);
        if (!wb) {
          const container = new Container();
          const bg = new Graphics();
          const icon = new Text({
            text: warnIcon,
            style: { fontSize: 15, fill: 0xffffff },
          });
          icon.anchor.set(0.5, 0.5);
          container.addChild(bg, icon);
          this.badgeLayer.addChild(container);
          wb = {
            container,
            bg,
            icon,
            lastIcon: '',
            buildingId: b.id,
            linkedHallId: b.linkedHallId,
            worldX: 0,
            worldY: 0,
            radius: 14,
          };
          this.warningBadges.set(b.id, wb);
        }

        if (wb.lastIcon !== warnIcon) {
          wb.lastIcon = warnIcon;
          wb.icon.text = warnIcon;
        }
        wb.linkedHallId = b.linkedHallId;

        const pulse = 0.55 + 0.45 * Math.sin(timeSec * 8);
        const bob = Math.sin(timeSec * 5) * 3;
        const wy = center.y - elev - (b.kind === 'data_hall' ? 50 : 28) + bob;
        wb.worldX = center.x;
        wb.worldY = wy;
        wb.container.position.set(center.x, wy);
        wb.container.visible = true;

        const ringColor = warnIcon === '🔥' ? 0xef4444 : warnIcon === '💧' ? 0x0ea5e9 : 0xf59e0b;
        wb.bg.clear();
        wb.bg
          .circle(0, 0, 14 + pulse * 3)
          .fill({ color: ringColor, alpha: 0.25 * pulse })
          .circle(0, 0, 13)
          .fill({ color: 0x090d14, alpha: 0.92 })
          .stroke({ width: 2, color: ringColor, alpha: 0.7 + 0.3 * pulse });
      }
    }

    // Hide/clean up unused badges
    for (const [id, badge] of this.hallBadges) {
      if (!activeHallIds.has(id)) {
        badge.container.destroy({ children: true });
        this.hallBadges.delete(id);
      }
    }
    for (const [id, wb] of this.warningBadges) {
      if (!activeWarningIds.has(id)) {
        wb.container.destroy({ children: true });
        this.warningBadges.delete(id);
      }
    }
  }

  public destroy(): void {
    for (const badge of this.hallBadges.values()) {
      badge.container.destroy({ children: true });
    }
    this.hallBadges.clear();
    for (const wb of this.warningBadges.values()) {
      wb.container.destroy({ children: true });
    }
    this.warningBadges.clear();
    this.root.destroy({ children: true });
  }
}
