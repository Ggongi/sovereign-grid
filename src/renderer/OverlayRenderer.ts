import { Container, Graphics, Text } from 'pixi.js';
import {
  evaluateCampusNoise,
  evaluateNetwork,
  type NetworkEvalResult,
  type NoiseEvalResult,
} from '@/core/physics';
import { RACK_CATALOG_BY_ID } from '@/core/catalog';
import type {
  CameraScale,
  CampusBuilding,
  DataHallGrid,
  OverlayMode,
  SimulationState,
} from '@/core/types';
import {
  CAMPUS_TILE_H,
  CAMPUS_TILE_W,
  HALL_TILE_H,
  HALL_TILE_W,
  clamp,
  coolantTempToColor,
  drawIsoDiamond,
  getFootprintCenterIso,
  gridToIso,
  profitToColor,
  tempToThermalColor,
} from './isoMath';

const BUS_A_COLOR = 0x06b6d4;
const BUS_B_COLOR = 0xf97316;

interface ReusableBadge {
  container: Container;
  bg: Graphics;
  text: Text;
  lastText: string;
  lastBorder: number;
}

/**
 * Renders all 7 Engineering Overlays (F1 ~ F7) across both Macro Campus and Micro Data Hall scales:
 * - F1 thermal: 15°C blue -> 24°C green -> 32°C yellow -> 45°C+ red heatmap + airflow vectors
 * - F2 power: Bus A cyan / Bus B orange paths, dashed/solid/red-flashing load, VPP export arrows
 * - F3 water: Supply blue (12–30°C) -> Return magenta/red (40–55°C) + flow pulses + leak rings
 * - F4 network: Green/amber/red bandwidth saturation + latency badge
 * - F5 noise: Translucent dB contours (50/65/75+ dB) + campus boundary compliance line
 * - F6 autonomy: Blue sensor/robot coverage zones vs gray blind spots + movement trails
 * - F7 profit: Deep green high-margin -> gray -> red loss-making racks/buildings
 */
export class OverlayRenderer {
  public readonly root = new Container();

  private readonly gfx = new Graphics();
  private readonly badgeLayer = new Container();
  private readonly badgePool: ReusableBadge[] = [];

  // Cached expensive evaluations keyed by simulation tick + topology signature
  private cachedNoiseKey = '';
  private cachedNoise: NoiseEvalResult | null = null;
  private cachedNetKey = '';
  private cachedNet: NetworkEvalResult | null = null;

  constructor() {
    this.root.addChild(this.gfx, this.badgeLayer);
  }

  public render(
    mode: OverlayMode,
    scale: CameraScale,
    state: SimulationState,
    activeHall: DataHallGrid | null,
    timeSec: number,
  ): void {
    this.gfx.clear();
    this.hideAllBadges();

    if (mode === 'none') {
      this.root.visible = false;
      return;
    }
    this.root.visible = true;

    if (scale === 'campus') {
      this.renderCampusOverlay(mode, state, timeSec);
    } else if (activeHall) {
      this.renderHallOverlay(mode, state, activeHall, timeSec);
    }
  }

  // ============================================================================
  // Reusable Floating Overlay Badge Pool (Zero Per-Frame Text Allocation)
  // ============================================================================

  private hideAllBadges(): void {
    for (const b of this.badgePool) {
      b.container.visible = false;
    }
  }

  private placeBadge(
    slotIndex: number,
    worldX: number,
    worldY: number,
    textStr: string,
    borderColor: number,
  ): void {
    while (this.badgePool.length <= slotIndex) {
      const container = new Container();
      const bg = new Graphics();
      const text = new Text({
        text: '',
        style: {
          fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
          fontSize: 10.5,
          fontWeight: '700',
          fill: 0xf8fafc,
        },
      });
      text.anchor.set(0.5, 0.5);
      container.addChild(bg, text);
      this.badgeLayer.addChild(container);
      this.badgePool.push({ container, bg, text, lastText: '', lastBorder: -1 });
    }

    const badge = this.badgePool[slotIndex];
    if (badge.lastText !== textStr || badge.lastBorder !== borderColor) {
      badge.lastText = textStr;
      badge.lastBorder = borderColor;
      badge.text.text = textStr;
      const bw = Math.ceil(badge.text.width) + 14;
      const bh = Math.ceil(badge.text.height) + 8;
      badge.bg.clear();
      badge.bg
        .roundRect(-bw * 0.5, -bh * 0.5, bw, bh, 4)
        .fill({ color: 0x090d14, alpha: 0.9 })
        .stroke({ width: 1.5, color: borderColor, alpha: 0.95 });
    }
    badge.container.position.set(worldX, worldY);
    badge.container.visible = true;
  }

  private getNoiseEvaluation(state: SimulationState): NoiseEvalResult {
    const key = `${state.fastTickCount}:${state.buildings.length}:${state.campusWidth}x${state.campusHeight}:${state.gameHour}`;
    if (key !== this.cachedNoiseKey || !this.cachedNoise) {
      this.cachedNoiseKey = key;
      this.cachedNoise = evaluateCampusNoise(state);
    }
    return this.cachedNoise;
  }

  private getNetworkEvaluation(state: SimulationState): NetworkEvalResult {
    const key = `${state.fastTickCount}:${Object.keys(state.halls).length}:${state.activeIncidents.length}`;
    if (key !== this.cachedNetKey || !this.cachedNet) {
      this.cachedNetKey = key;
      this.cachedNet = evaluateNetwork(state);
    }
    return this.cachedNet;
  }

  // ============================================================================
  // MACRO CAMPUS OVERLAYS (F1 ~ F7)
  // ============================================================================

  private renderCampusOverlay(mode: OverlayMode, state: SimulationState, timeSec: number): void {
    switch (mode) {
      case 'thermal':
        this.drawCampusThermal(state, timeSec);
        break;
      case 'power':
        this.drawCampusPower(state, timeSec);
        break;
      case 'water':
        this.drawCampusWater(state, timeSec);
        break;
      case 'network':
        this.drawCampusNetwork(state, timeSec);
        break;
      case 'noise':
        this.drawCampusNoise(state, timeSec);
        break;
      case 'autonomy':
        this.drawCampusAutonomy(state, timeSec);
        break;
      case 'profit':
        this.drawCampusProfit(state);
        break;
    }
  }

  private drawCampusThermal(state: SimulationState, timeSec: number): void {
    const g = this.gfx;
    const tw = CAMPUS_TILE_W;
    const th = CAMPUS_TILE_H;
    let badgeIdx = 0;

    for (const b of state.buildings) {
      const c = getFootprintCenterIso(b.x, b.y, b.width, b.height, tw, th);
      let tempC = state.weather.dryBulbC;

      if (b.kind === 'data_hall' && b.linkedHallId && state.halls[b.linkedHallId]) {
        const hall = state.halls[b.linkedHallId];
        tempC = hall.maxTemp;
        const color = tempToThermalColor(tempC);
        drawIsoDiamond(g, b.x - 0.15, b.y - 0.15, b.width + 0.3, b.height + 0.3, tw, th, color, 0.42, color, 0.9, 2);
        this.placeBadge(
          badgeIdx++,
          c.x,
          c.y - 12,
          `AVG ${hall.avgTemp.toFixed(1)}°C / MAX ${hall.maxTemp.toFixed(1)}°C`,
          color,
        );
      } else if (
        b.kind === 'air_chiller' ||
        b.kind === 'centrifugal_tower' ||
        b.kind === 'dry_cooler' ||
        b.kind === 'seawater_hx' ||
        b.kind === 'economizer'
      ) {
        const pulse = 0.5 + 0.5 * Math.sin(timeSec * 3.5 + b.x);
        drawIsoDiamond(g, b.x, b.y, b.width, b.height, tw, th, 0x0ea5e9, 0.35, 0x38bdf8, 0.85, 1.8);
        g.ellipse(c.x, c.y - 18, 18 + pulse * 8, 9 + pulse * 4).stroke({
          width: 1.5,
          color: 0x38bdf8,
          alpha: (1 - pulse) * 0.7,
        });
      } else if (b.kind === 'smr' || b.kind === 'gas_turbine' || b.kind === 'diesel_gen') {
        if (b.currentLoadKw > 0) {
          drawIsoDiamond(g, b.x, b.y, b.width, b.height, tw, th, 0xf97316, 0.32, 0xfb923c, 0.8, 1.5);
        }
      }
    }
  }

  private drawCampusPower(state: SimulationState, timeSec: number): void {
    const g = this.gfx;
    const tw = CAMPUS_TILE_W;
    const th = CAMPUS_TILE_H;
    const flash = Math.sin(timeSec * 10) > 0;

    const substations: CampusBuilding[] = [];
    const generators: CampusBuilding[] = [];
    const halls: CampusBuilding[] = [];

    for (const b of state.buildings) {
      if (b.kind === 'grid_substation' || b.kind === 'hv_substation') substations.push(b);
      else if (
        b.kind === 'solar_array' ||
        b.kind === 'wind_turbine' ||
        b.kind === 'bess' ||
        b.kind === 'diesel_gen' ||
        b.kind === 'gas_turbine' ||
        b.kind === 'sofc' ||
        b.kind === 'geothermal' ||
        b.kind === 'smr' ||
        b.kind === 'ups_bank'
      ) {
        generators.push(b);
      } else if (b.kind === 'data_hall') {
        halls.push(b);
      }

      // Building bus ring highlight
      if (b.ratedKw > 0 || b.kind === 'data_hall') {
        const util = b.ratedKw > 0 ? b.currentLoadKw / b.ratedKw : 0;
        const isDanger = b.isTripped || b.isOffline || util > 0.92;
        const color = isDanger
          ? flash
            ? 0xef4444
            : 0xf97316
          : b.busGroup === 'B'
            ? BUS_B_COLOR
            : BUS_A_COLOR;
        drawIsoDiamond(g, b.x, b.y, b.width, b.height, tw, th, color, 0.22, color, 0.9, isDanger ? 2.5 : 1.8);
      }
    }

    // Animated transmission flow lines: Substations/Generators -> Data Halls
    const sources = [...substations, ...generators];
    for (const src of sources) {
      const sc = getFootprintCenterIso(src.x, src.y, src.width, src.height, tw, th);
      const busColor = src.busGroup === 'B' ? BUS_B_COLOR : BUS_A_COLOR;
      const util = src.ratedKw > 0 ? clamp(src.currentLoadKw / src.ratedKw, 0, 1.2) : 0.2;
      const isOverload = src.isTripped || util > 0.92;

      for (const h of halls) {
        const hc = getFootprintCenterIso(h.x, h.y, h.width, h.height, tw, th);
        const lineColor = isOverload && flash ? 0xef4444 : busColor;
        const offset = src.busGroup === 'B' ? 4 : -4;
        const x0 = sc.x + offset;
        const y0 = sc.y - 16;
        const x1 = hc.x + offset;
        const y1 = hc.y - 24;

        if (util < 0.08 && !isOverload) {
          // Dashed low-load standby line
          this.drawDashedLine(g, x0, y0, x1, y1, 8, 6, lineColor, 0.5, 1.8);
        } else {
          // Solid energized line with animated current pulses
          g.moveTo(x0, y0).lineTo(x1, y1).stroke({
            width: isOverload ? 3.2 : 2.2,
            color: lineColor,
            alpha: 0.78,
          });
          const pulseCount = 3;
          for (let p = 0; p < pulseCount; p++) {
            const ph = (timeSec * (0.6 + util * 1.4) + p / pulseCount) % 1;
            const px = x0 + (x1 - x0) * ph;
            const py = y0 + (y1 - y0) * ph;
            g.circle(px, py, 3).fill({ color: 0xffffff, alpha: 0.9 });
          }
        }
      }
    }

    // VPP Grid Export Arrows flowing OUT of substations when exporting surplus power!
    if (state.powerMarket.gridExportKw > 0) {
      let badgeIdx = 0;
      for (const sub of substations) {
        const sc = getFootprintCenterIso(sub.x, sub.y, sub.width, sub.height, tw, th);
        const outPt = gridToIso(sub.x - 2.5, sub.y - 2.5, tw, th);
        const ph = (timeSec * 1.6) % 1;
        g.moveTo(sc.x, sc.y - 22)
          .lineTo(outPt.x, outPt.y - 22)
          .stroke({ width: 3.5, color: 0x10b981, alpha: 0.9 });
        const ax = sc.x + (outPt.x - sc.x) * ph;
        const ay = sc.y - 22 + (outPt.y - sc.y) * ph;
        this.drawArrowHead(g, ax, ay, outPt.x - sc.x, outPt.y - sc.y, 10, 0x34d399);
        this.placeBadge(
          badgeIdx++,
          outPt.x,
          outPt.y - 36,
          `⚡ VPP EXPORT +${(state.powerMarket.gridExportKw / 1000).toFixed(2)} MW`,
          0x10b981,
        );
      }
    }
  }

  private drawCampusWater(state: SimulationState, timeSec: number): void {
    const g = this.gfx;
    const tw = CAMPUS_TILE_W;
    const th = CAMPUS_TILE_H;
    const coolingPlants = state.buildings.filter(
      (b) =>
        b.kind === 'air_chiller' ||
        b.kind === 'centrifugal_tower' ||
        b.kind === 'dry_cooler' ||
        b.kind === 'seawater_hx' ||
        b.kind === 'district_heating',
    );
    const halls = state.buildings.filter((b) => b.kind === 'data_hall');
    let badgeIdx = 0;

    for (const cp of coolingPlants) {
      const cc = getFootprintCenterIso(cp.x, cp.y, cp.width, cp.height, tw, th);
      const isWaterHeavy = cp.waterUseLPerKwh > 0.5;
      const color = isWaterHeavy ? 0x0ea5e9 : 0x22d3ee;
      drawIsoDiamond(g, cp.x, cp.y, cp.width, cp.height, tw, th, color, 0.34, color, 0.9, 2);

      for (const h of halls) {
        const hc = getFootprintCenterIso(h.x, h.y, h.width, h.height, tw, th);
        // Supply (cold blue) & Return (warm magenta) parallel chilled-water pipes
        g.moveTo(cc.x - 3, cc.y - 8).lineTo(hc.x - 3, hc.y - 8).stroke({
          width: 2.5,
          color: 0x0ea5e9,
          alpha: 0.8,
        });
        g.moveTo(cc.x + 3, cc.y - 4).lineTo(hc.x + 3, hc.y - 4).stroke({
          width: 2.5,
          color: 0xd946ef,
          alpha: 0.72,
        });

        const ph = (timeSec * 0.9) % 1;
        g.circle(cc.x - 3 + (hc.x - cc.x) * ph, cc.y - 8 + (hc.y - cc.y) * ph, 3).fill({
          color: 0xbae6fd,
          alpha: 0.95,
        });
        g.circle(hc.x + 3 + (cc.x - hc.x) * ph, hc.y - 4 + (cc.y - hc.y) * ph, 3).fill({
          color: 0xf5d0fe,
          alpha: 0.95,
        });
      }

      if (isWaterHeavy) {
        this.placeBadge(
          badgeIdx++,
          cc.x,
          cc.y - 34,
          `💧 ${cp.waterUseLPerKwh.toFixed(1)} L/kWh`,
          state.weather.droughtActive ? 0xf59e0b : 0x0ea5e9,
        );
      }
    }

    // Highlight halls with active leaks
    for (const h of halls) {
      const hall = h.linkedHallId ? state.halls[h.linkedHallId] : undefined;
      if (hall && hall.leakTiles.length > 0) {
        const hc = getFootprintCenterIso(h.x, h.y, h.width, h.height, tw, th);
        const r = (timeSec * 1.5) % 1;
        g.ellipse(hc.x, hc.y - 10, 26 + r * 28, 13 + r * 14).stroke({
          width: 2.5,
          color: 0xef4444,
          alpha: 1 - r,
        });
      }
    }
  }

  private drawCampusNetwork(state: SimulationState, timeSec: number): void {
    const g = this.gfx;
    const tw = CAMPUS_TILE_W;
    const th = CAMPUS_TILE_H;
    const net = this.getNetworkEvaluation(state);

    // Fiber ingress point at south campus gate
    const ingress = gridToIso(state.campusWidth * 0.5, state.campusHeight - 0.5, tw, th);
    let badgeIdx = 0;

    const halls = state.buildings.filter((b) => b.kind === 'data_hall');
    for (const b of halls) {
      const hall = b.linkedHallId ? state.halls[b.linkedHallId] : undefined;
      const util =
        hall && hall.networkBandwidthGbps > 0
          ? hall.networkUsedGbps / hall.networkBandwidthGbps
          : 0;
      const color = util >= 0.95 ? 0xef4444 : util >= 0.7 ? 0xf59e0b : 0x10b981;
      const hc = getFootprintCenterIso(b.x, b.y, b.width, b.height, tw, th);

      drawIsoDiamond(g, b.x, b.y, b.width, b.height, tw, th, color, 0.28, color, 0.9, 2);

      // Dual-path optical fiber trunk lines
      g.moveTo(ingress.x - 5, ingress.y).lineTo(hc.x - 5, hc.y - 16).stroke({
        width: 2.5,
        color,
        alpha: 0.85,
      });
      g.moveTo(ingress.x + 5, ingress.y).lineTo(hc.x + 5, hc.y - 16).stroke({
        width: 2,
        color,
        alpha: 0.55,
      });

      const ph = (timeSec * (1.2 + util * 2)) % 1;
      g.circle(ingress.x - 5 + (hc.x - ingress.x) * ph, ingress.y + (hc.y - 16 - ingress.y) * ph, 3.2).fill({
        color: 0xffffff,
        alpha: 0.95,
      });

      if (hall) {
        this.placeBadge(
          badgeIdx++,
          hc.x,
          hc.y - 14,
          `📡 ${Math.round(hall.networkUsedGbps)}/${Math.round(hall.networkBandwidthGbps)} Gbps`,
          color,
        );
      }
    }

    // Overall latency & fabric badge at ingress
    const latColor = net.saturated ? 0xef4444 : net.effectiveLatencyMs > 15 ? 0xf59e0b : 0x10b981;
    this.placeBadge(
      badgeIdx,
      ingress.x,
      ingress.y - 18,
      `🌐 ${net.effectiveLatencyMs.toFixed(1)} ms | ${Math.round(net.usedBandwidthGbps)}/${Math.round(net.totalBandwidthGbps)} Gbps`,
      latColor,
    );
  }

  private drawCampusNoise(state: SimulationState, timeSec: number): void {
    const g = this.gfx;
    const tw = CAMPUS_TILE_W;
    const th = CAMPUS_TILE_H;
    const evalRes = this.getNoiseEvaluation(state);
    const { noiseGrid, gridWidth, gridHeight, boundaryDb, isViolating } = evalRes;

    // 1. Translucent dB contour heatmap tiles (50 dB green / 65 dB amber / 75 dB+ red)
    for (let y = 0; y < gridHeight; y++) {
      for (let x = 0; x < gridWidth; x++) {
        const db = noiseGrid[y * gridWidth + x];
        if (db < 46) continue;
        let color = 0x22c55e;
        let alpha = 0.16;
        if (db >= 75) {
          color = 0xef4444;
          alpha = 0.42;
        } else if (db >= 65) {
          color = 0xf59e0b;
          alpha = 0.3;
        } else if (db >= 50) {
          color = 0x22c55e;
          alpha = 0.2;
        }
        drawIsoDiamond(g, x, y, 1, 1, tw, th, color, alpha);
      }
    }

    // 2. Concentric acoustic contour rings around active noisy facilities
    for (const b of state.buildings) {
      if (b.constructionRemainingDays > 0 || b.isOffline || b.noiseDb < 55) continue;
      if ((b.kind === 'diesel_gen' || b.kind === 'gas_turbine') && b.currentLoadKw <= 0) continue;
      const c = getFootprintCenterIso(b.x, b.y, b.width, b.height, tw, th);
      const pulse = (timeSec * 0.55) % 1;
      const rings: Array<{ r: number; color: number }> = [
        { r: 42, color: 0xef4444 },
        { r: 85, color: 0xf59e0b },
        { r: 135, color: 0x22c55e },
      ];
      for (const ring of rings) {
        g.ellipse(c.x, c.y, ring.r, ring.r * 0.5).stroke({
          width: 1.4,
          color: ring.color,
          alpha: 0.45,
        });
      }
      g.ellipse(c.x, c.y, 20 + pulse * 110, (20 + pulse * 110) * 0.5).stroke({
        width: 1.5,
        color: 0xfbbf24,
        alpha: (1 - pulse) * 0.4,
      });
    }

    // 3. Glowing campus boundary compliance perimeter line
    const flash = Math.sin(timeSec * 8) > 0;
    const borderColor = isViolating ? (flash ? 0xef4444 : 0xf97316) : 0x10b981;
    drawIsoDiamond(g, 0, 0, gridWidth, gridHeight, tw, th, 0x000000, 0, borderColor, 0.95, isViolating ? 3.5 : 2.5);

    const isDaytime = state.gameHour >= 7 && state.gameHour < 22;
    const limitDb = isDaytime ? state.site.noiseLimitDayDb : state.site.noiseLimitNightDb;
    const southPt = gridToIso(gridWidth * 0.5, gridHeight, tw, th);
    this.placeBadge(
      0,
      southPt.x,
      southPt.y + 18,
      `🔊 경계 소음 ${boundaryDb.toFixed(1)} dB / 기준 ${limitDb} dB (${isViolating ? '초과!' : '적합'})`,
      isViolating ? 0xef4444 : 0x10b981,
    );
  }

  private drawCampusAutonomy(state: SimulationState, timeSec: number): void {
    const g = this.gfx;
    const tw = CAMPUS_TILE_W;
    const th = CAMPUS_TILE_H;
    let badgeIdx = 0;

    for (const b of state.buildings) {
      const c = getFootprintCenterIso(b.x, b.y, b.width, b.height, tw, th);
      let pct = (b.autonomyLevel / 4) * 100;
      if (b.kind === 'data_hall' && b.linkedHallId && state.halls[b.linkedHallId]) {
        pct = state.halls[b.linkedHallId].autonomyPct;
      }
      const color = pct >= 90 ? 0x38bdf8 : pct >= 50 ? 0x0284c7 : 0x64748b;
      drawIsoDiamond(g, b.x, b.y, b.width, b.height, tw, th, color, pct >= 50 ? 0.34 : 0.28, color, 0.85, 1.8);

      if (b.kind === 'drone_pad') {
        const pulse = 0.5 + 0.5 * Math.sin(timeSec * 2.5);
        g.ellipse(c.x, c.y, 180, 90).fill({ color: 0x0ea5e9, alpha: 0.1 });
        g.ellipse(c.x, c.y, 180, 90).stroke({ width: 1.5, color: 0x38bdf8, alpha: 0.4 + 0.3 * pulse });
      }

      if (b.kind === 'data_hall' || b.ratedKw > 0) {
        this.placeBadge(badgeIdx++, c.x, c.y - 12, `🤖 Lv.${b.autonomyLevel} (${Math.round(pct)}%)`, color);
      }
    }

    // Animated staff & robot campus movement trails
    this.drawAgentTrails(g, state, 'campus', null, timeSec);
  }

  private drawCampusProfit(state: SimulationState): void {
    const g = this.gfx;
    const tw = CAMPUS_TILE_W;
    const th = CAMPUS_TILE_H;
    let badgeIdx = 0;

    for (const b of state.buildings) {
      const c = getFootprintCenterIso(b.x, b.y, b.width, b.height, tw, th);
      let score = 0;
      let label = '';

      if (b.kind === 'data_hall' && b.linkedHallId && state.halls[b.linkedHallId]) {
        const hall = state.halls[b.linkedHallId];
        const rackIds = new Set(hall.tiles.filter((t) => t.kind === 'rack').map((t) => t.id));
        let rev = 0;
        for (const ct of state.contracts) {
          if (!ct.isActive) continue;
          const overlap = ct.assignedRackIds.filter((id) => rackIds.has(id)).length;
          if (overlap > 0 && ct.assignedRackIds.length > 0) {
            rev += (ct.monthlyRevenueUsd * overlap) / ct.assignedRackIds.length;
          }
        }
        const powerCostEst = hall.itLoadKw * hall.pue * 730 * state.powerMarket.currentSpotPricePerKwh;
        const net = rev - powerCostEst;
        score = clamp(net / Math.max(5000, rev + 1000), -1, 1);
        label = `${net >= 0 ? '+' : '-'}$${Math.round(Math.abs(net) / 1000)}k/mo`;
      } else if (b.isOffline || b.isTripped) {
        score = -0.8;
        label = 'OFFLINE';
      } else if (b.kind === 'solar_array' || b.kind === 'wind_turbine' || b.kind === 'smr' || b.kind === 'geothermal') {
        score = 0.75;
        label = 'CLEAN GEN';
      } else if (b.kind === 'diesel_gen') {
        score = b.currentLoadKw > 0 ? -0.75 : -0.15;
        label = b.currentLoadKw > 0 ? 'HIGH FUEL' : 'STANDBY';
      }

      const color = profitToColor(score);
      drawIsoDiamond(g, b.x, b.y, b.width, b.height, tw, th, color, 0.36, color, 0.85, 1.8);
      if (label) {
        this.placeBadge(badgeIdx++, c.x, c.y - 12, label, color);
      }
    }
  }

  // ============================================================================
  // MICRO DATA HALL OVERLAYS (F1 ~ F7)
  // ============================================================================

  private renderHallOverlay(
    mode: OverlayMode,
    state: SimulationState,
    hall: DataHallGrid,
    timeSec: number,
  ): void {
    switch (mode) {
      case 'thermal':
        this.drawHallThermal(hall, timeSec);
        break;
      case 'power':
        this.drawHallPower(hall, timeSec);
        break;
      case 'water':
        this.drawHallWater(hall, timeSec);
        break;
      case 'network':
        this.drawHallNetwork(state, hall, timeSec);
        break;
      case 'noise':
        this.drawHallNoise(hall, timeSec);
        break;
      case 'autonomy':
        this.drawHallAutonomy(state, hall, timeSec);
        break;
      case 'profit':
        this.drawHallProfit(state, hall);
        break;
    }
  }

  private drawHallThermal(hall: DataHallGrid, timeSec: number): void {
    const g = this.gfx;
    const tw = HALL_TILE_W;
    const th = HALL_TILE_H;

    for (let y = 0; y < hall.height; y++) {
      for (let x = 0; x < hall.width; x++) {
        const idx = y * hall.width + x;
        const temp = hall.airTemp[idx] ?? hall.avgTemp;
        const color = tempToThermalColor(temp);
        drawIsoDiamond(g, x, y, 1, 1, tw, th, color, 0.46);

        // Directional airflow vector arrow (when airflow magnitude is meaningful)
        const ax = hall.airflowX[idx] ?? 0;
        const ay = hall.airflowY[idx] ?? 0;
        const mag = Math.hypot(ax, ay);
        if (mag > 0.08 && (x + y) % 2 === 0) {
          const c = gridToIso(x + 0.5, y + 0.5, tw, th);
          // Convert grid vector (ax, ay) to iso screen direction
          const ix = (ax - ay) * (tw * 0.25);
          const iy = (ax + ay) * (th * 0.25);
          const len = Math.hypot(ix, iy);
          if (len > 0.5) {
            const scale = Math.min(16, 6 + mag * 8) / len;
            const drift = ((timeSec * 0.9 + (x + y) * 0.13) % 1) * 0.35;
            const sx = c.x - ix * scale * (0.45 - drift);
            const sy = c.y - 6 - iy * scale * (0.45 - drift);
            const ex = sx + ix * scale;
            const ey = sy + iy * scale;
            g.moveTo(sx, sy).lineTo(ex, ey).stroke({ width: 1.6, color: 0xf8fafc, alpha: 0.78 });
            this.drawArrowHead(g, ex, ey, ix, iy, 5, 0xf8fafc);
          }
        }

        // Hotspot warning pulse (> 38°C)
        if (temp >= 38) {
          const c = gridToIso(x + 0.5, y + 0.5, tw, th);
          const pulse = 0.5 + 0.5 * Math.sin(timeSec * 7 + idx);
          g.ellipse(c.x, c.y - 4, 14 + pulse * 5, 7 + pulse * 2.5).stroke({
            width: 2,
            color: 0xfef08a,
            alpha: 0.75 * pulse,
          });
        }
      }
    }
  }

  private drawHallPower(hall: DataHallGrid, timeSec: number): void {
    const g = this.gfx;
    const tw = HALL_TILE_W;
    const th = HALL_TILE_H;
    const flash = Math.sin(timeSec * 10) > 0;

    // Color powered tiles by Bus A (cyan) / Bus B (orange) / 2N dual
    for (let y = 0; y < hall.height; y++) {
      for (let x = 0; x < hall.width; x++) {
        const idx = y * hall.width + x;
        const hasA = hall.powerBusA[idx] === 1;
        const hasB = hall.powerBusB[idx] === 1;
        if (!hasA && !hasB) continue;

        if (hasA && hasB) {
          drawIsoDiamond(g, x, y, 1, 1, tw, th, 0x10b981, 0.25, 0x38bdf8, 0.85, 1.5);
        } else if (hasA) {
          drawIsoDiamond(g, x, y, 1, 1, tw, th, BUS_A_COLOR, 0.28, BUS_A_COLOR, 0.85, 1.5);
        } else {
          drawIsoDiamond(g, x, y, 1, 1, tw, th, BUS_B_COLOR, 0.28, BUS_B_COLOR, 0.85, 1.5);
        }
      }
    }

    // Rack & PDU load / SPOF diagnostics
    for (const t of hall.tiles) {
      const c = getFootprintCenterIso(t.x, t.y, t.width, t.height, tw, th);
      if (t.kind === 'rack') {
        const util = t.ratedKw > 0 ? t.currentLoadKw / t.ratedKw : 0;
        const isSpof = !(t.busAConnected && t.busBConnected);
        const isDanger = t.isOffline || util > 0.95;

        if (isDanger) {
          drawIsoDiamond(g, t.x, t.y, t.width, t.height, tw, th, 0xef4444, flash ? 0.55 : 0.2, 0xef4444, 0.95, 2.2);
        } else if (isSpof) {
          // Amber SPOF warning ring on single-bus racks
          g.ellipse(c.x, c.y - 36, 10, 5).stroke({
            width: 1.8,
            color: 0xf59e0b,
            alpha: 0.75 + 0.25 * Math.sin(timeSec * 5),
          });
        } else {
          // Green 2N verified ring
          g.ellipse(c.x, c.y - 36, 9, 4.5).stroke({ width: 1.8, color: 0x10b981, alpha: 0.9 });
        }
      }
    }
  }

  private drawHallWater(hall: DataHallGrid, timeSec: number): void {
    const g = this.gfx;
    const tw = HALL_TILE_W;
    const th = HALL_TILE_H;

    for (let y = 0; y < hall.height; y++) {
      for (let x = 0; x < hall.width; x++) {
        const idx = y * hall.width + x;
        const flow = hall.coolantFlow[idx] ?? 0;
        const hasPipe = hall.tiles.some(
          (t) =>
            (t.kind === 'coolant_pipe' || t.kind === 'cdu' || t.kind === 'immersion_hx') &&
            x >= t.x &&
            x < t.x + t.width &&
            y >= t.y &&
            y < t.y + t.height,
        );
        if (!hasPipe && flow <= 0.01 && hall.pipeLeakMask[idx] === 0) continue;

        const temp = hall.coolantTemp[idx] ?? 18;
        const color = coolantTempToColor(temp);
        drawIsoDiamond(g, x, y, 1, 1, tw, th, color, 0.48, color, 0.95, 1.8);

        // Pulsing flow dot scaled by flow rate
        if (flow > 0.02) {
          const c = gridToIso(x + 0.5, y + 0.5, tw, th);
          const pulse = 0.5 + 0.5 * Math.sin(timeSec * (2 + flow * 3) + idx);
          g.circle(c.x, c.y - 3, 3 + pulse * 3).fill({ color: 0xf8fafc, alpha: 0.85 });
        }

        // Leak pulsing ring
        if (hall.pipeLeakMask[idx] > 0) {
          const c = gridToIso(x + 0.5, y + 0.5, tw, th);
          const rip = (timeSec * 1.8) % 1;
          g.ellipse(c.x, c.y, 12 + rip * 22, 6 + rip * 11).stroke({
            width: 2.5,
            color: 0xef4444,
            alpha: 1 - rip,
          });
        }
      }
    }
  }

  private drawHallNetwork(state: SimulationState, hall: DataHallGrid, timeSec: number): void {
    const g = this.gfx;
    const tw = HALL_TILE_W;
    const th = HALL_TILE_H;
    const net = this.getNetworkEvaluation(state);
    const util = hall.networkBandwidthGbps > 0 ? hall.networkUsedGbps / hall.networkBandwidthGbps : 0;
    const fabricColor = util >= 0.95 ? 0xef4444 : util >= 0.7 ? 0xf59e0b : 0x10b981;

    // Spine switch hub at north-center of hall
    const spinePt = gridToIso(hall.width * 0.5, 0.5, tw, th);
    g.circle(spinePt.x, spinePt.y - 36, 8).fill({ color: fabricColor, alpha: 0.9 });

    for (const t of hall.tiles) {
      if (t.kind !== 'rack') continue;
      const rc = getFootprintCenterIso(t.x, t.y, t.width, t.height, tw, th);
      const rackColor = t.isOffline ? 0x64748b : fabricColor;
      drawIsoDiamond(g, t.x, t.y, t.width, t.height, tw, th, rackColor, 0.3, rackColor, 0.9, 1.5);

      g.moveTo(spinePt.x, spinePt.y - 36).lineTo(rc.x, rc.y - 34).stroke({
        width: 1.4,
        color: rackColor,
        alpha: 0.6,
      });

      if (!t.isOffline && t.currentLoadKw > 0) {
        const ph = (timeSec * (1.2 + util * 2) + (t.x + t.y) * 0.19) % 1;
        g.circle(spinePt.x + (rc.x - spinePt.x) * ph, spinePt.y - 36 + (rc.y - 34 - (spinePt.y - 36)) * ph, 2.5).fill({
          color: 0xffffff,
          alpha: 0.9,
        });
      }
    }

    this.placeBadge(
      0,
      spinePt.x,
      spinePt.y - 54,
      `📡 ${net.effectiveLatencyMs.toFixed(1)} ms | ${Math.round(hall.networkUsedGbps)} / ${Math.round(hall.networkBandwidthGbps)} Gbps`,
      fabricColor,
    );
  }

  private drawHallNoise(hall: DataHallGrid, timeSec: number): void {
    const g = this.gfx;
    const tw = HALL_TILE_W;
    const th = HALL_TILE_H;

    for (const t of hall.tiles) {
      if (t.kind !== 'crac' && t.kind !== 'crah' && t.kind !== 'cdu' && t.kind !== 'ups') continue;
      if (t.isOffline) continue;
      const c = getFootprintCenterIso(t.x, t.y, t.width, t.height, tw, th);
      const pulse = (timeSec * 0.7) % 1;
      g.ellipse(c.x, c.y, 44, 22).fill({ color: 0xf59e0b, alpha: 0.14 });
      g.ellipse(c.x, c.y, 82, 41).fill({ color: 0x22c55e, alpha: 0.08 });
      g.ellipse(c.x, c.y, 20 + pulse * 62, (20 + pulse * 62) * 0.5).stroke({
        width: 1.5,
        color: 0xfbbf24,
        alpha: (1 - pulse) * 0.55,
      });
    }
  }

  private drawHallAutonomy(state: SimulationState, hall: DataHallGrid, timeSec: number): void {
    const g = this.gfx;
    const tw = HALL_TILE_W;
    const th = HALL_TILE_H;

    // Collect sensor & robot coverage emitters
    const emitters: Array<{ x: number; y: number; r: number }> = [];
    for (const t of hall.tiles) {
      if (t.kind === 'sensor' && !t.isOffline) emitters.push({ x: t.x + 0.5, y: t.y + 0.5, r: 5.5 });
      if (t.kind === 'robot_dock' && !t.isOffline) emitters.push({ x: t.x + 0.5, y: t.y + 0.5, r: 6.5 });
    }
    for (const r of state.robots) {
      if (r.location === 'hall' && r.hallId === hall.hallId) {
        emitters.push({ x: r.x + 0.5, y: r.y + 0.5, r: Math.max(4, r.autonomyCoverageRadius) });
      }
    }

    // Blue covered tiles vs neutral gray blind spots
    for (let y = 0; y < hall.height; y++) {
      for (let x = 0; x < hall.width; x++) {
        let covered = false;
        for (const em of emitters) {
          if (Math.hypot(x + 0.5 - em.x, y + 0.5 - em.y) <= em.r) {
            covered = true;
            break;
          }
        }
        drawIsoDiamond(
          g,
          x,
          y,
          1,
          1,
          tw,
          th,
          covered ? 0x0284c7 : 0x475569,
          covered ? 0.3 : 0.24,
        );
      }
    }

    // Coverage boundary rings
    for (const em of emitters) {
      const c = gridToIso(em.x, em.y, tw, th);
      const rx = em.r * tw * 0.5;
      const ry = em.r * th * 0.5;
      g.ellipse(c.x, c.y, rx, ry).stroke({ width: 1.2, color: 0x38bdf8, alpha: 0.45 });
    }

    // Staff & robot movement trails
    this.drawAgentTrails(g, state, 'hall', hall.hallId, timeSec);
  }

  private drawHallProfit(state: SimulationState, hall: DataHallGrid): void {
    const g = this.gfx;
    const tw = HALL_TILE_W;
    const th = HALL_TILE_H;
    const contractMap = new Map(state.contracts.map((c) => [c.id, c]));

    for (const t of hall.tiles) {
      if (t.kind !== 'rack') continue;
      const spec = RACK_CATALOG_BY_ID[t.catalogId];
      let score = 0;

      if (t.isOffline || t.isOnFire || t.throttledRatio > 0.35) {
        score = -0.9;
      } else if (t.contractId) {
        const ct = contractMap.get(t.contractId);
        if (ct && ct.assignedRackIds.length > 0) {
          const rackRev = ct.monthlyRevenueUsd / ct.assignedRackIds.length;
          const opex = (spec?.monthlyOpexUsd ?? 200) + t.currentLoadKw * hall.pue * 730 * state.powerMarket.currentSpotPricePerKwh;
          const margin = (rackRev - opex) / Math.max(400, rackRev);
          score = clamp(margin * 1.4, -1, 1);
        } else {
          score = 0.35;
        }
      } else {
        // Idle unassigned rack (minor negative OPEX drag)
        score = -0.25;
      }

      const color = profitToColor(score);
      drawIsoDiamond(g, t.x, t.y, t.width, t.height, tw, th, color, 0.46, color, 0.92, 1.8);
    }
  }

  // ============================================================================
  // Shared Geometry Helpers
  // ============================================================================

  private drawAgentTrails(
    g: Graphics,
    state: SimulationState,
    scale: CameraScale,
    hallId: string | null,
    timeSec: number,
  ): void {
    const tw = scale === 'campus' ? CAMPUS_TILE_W : HALL_TILE_W;
    const th = scale === 'campus' ? CAMPUS_TILE_H : HALL_TILE_H;

    for (const s of state.staff) {
      if (s.location !== scale) continue;
      if (scale === 'hall' && s.hallId !== hallId) continue;
      if (s.path.length === 0) continue;
      let prev = gridToIso(s.x + 0.5, s.y + 0.5, tw, th);
      for (const pt of s.path) {
        const next = gridToIso(pt.x + 0.5, pt.y + 0.5, tw, th);
        this.drawDashedLine(g, prev.x, prev.y - 6, next.x, next.y - 6, 5, 4, 0xfbbf24, 0.75, 1.8);
        prev = next;
      }
    }

    for (const r of state.robots) {
      if (r.location !== scale) continue;
      if (scale === 'hall' && r.hallId !== hallId) continue;
      if (r.path.length === 0) continue;
      let prev = gridToIso(r.x + 0.5, r.y + 0.5, tw, th);
      for (const pt of r.path) {
        const next = gridToIso(pt.x + 0.5, pt.y + 0.5, tw, th);
        g.moveTo(prev.x, prev.y - 6).lineTo(next.x, next.y - 6).stroke({
          width: 2,
          color: 0x38bdf8,
          alpha: 0.7 + 0.25 * Math.sin(timeSec * 4),
        });
        prev = next;
      }
    }
  }

  private drawDashedLine(
    g: Graphics,
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    dashLen: number,
    gapLen: number,
    color: number,
    alpha: number,
    width: number,
  ): void {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const total = Math.hypot(dx, dy);
    if (total < 1) return;
    const ux = dx / total;
    const uy = dy / total;
    const step = dashLen + gapLen;
    for (let d = 0; d < total; d += step) {
      const end = Math.min(total, d + dashLen);
      g.moveTo(x0 + ux * d, y0 + uy * d).lineTo(x0 + ux * end, y0 + uy * end);
    }
    g.stroke({ width, color, alpha });
  }

  private drawArrowHead(
    g: Graphics,
    tipX: number,
    tipY: number,
    dirX: number,
    dirY: number,
    size: number,
    color: number,
  ): void {
    const len = Math.hypot(dirX, dirY);
    if (len < 0.001) return;
    const ux = dirX / len;
    const uy = dirY / len;
    const px = -uy;
    const py = ux;
    g.poly([
      tipX,
      tipY,
      tipX - ux * size + px * size * 0.55,
      tipY - uy * size + py * size * 0.55,
      tipX - ux * size - px * size * 0.55,
      tipY - uy * size - py * size * 0.55,
    ]).fill({ color, alpha: 0.95 });
  }

  public destroy(): void {
    for (const b of this.badgePool) {
      b.container.destroy({ children: true });
    }
    this.badgePool.length = 0;
    this.root.destroy({ children: true });
  }
}
