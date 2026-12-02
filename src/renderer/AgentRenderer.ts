import { Container, Graphics } from 'pixi.js';
import type {
  CameraScale,
  RobotUnit,
  SimulationState,
  StaffMember,
  StaffRole,
  WorkOrder,
} from '@/core/types';
import {
  CAMPUS_TILE_H,
  CAMPUS_TILE_W,
  HALL_TILE_H,
  HALL_TILE_W,
  clamp,
  gridToIso,
} from './isoMath';

const STAFF_ROLE_COLORS: Record<StaffRole, { vest: number; helmet: number }> = {
  rack_tech: { vest: 0x0284c7, helmet: 0x38bdf8 },
  mep_engineer: { vest: 0xd97706, helmet: 0xfbbf24 },
  plant_operator: { vest: 0xea580c, helmet: 0xfb923c },
  nuclear_engineer: { vest: 0x16a34a, helmet: 0xecfccb },
  security_fire: { vest: 0xdc2626, helmet: 0xfca5a5 },
};

interface SmoothedPos {
  x: number;
  y: number;
}

/**
 * Renders animated isometric Staff workers and Autonomous Robots
 * (rack_amr, pipe_crawler, inspection_drone) smoothly gliding/walking along paths
 * with live work-order progress & status indicators.
 */
export class AgentRenderer {
  public readonly root = new Container();
  private readonly gfx = new Graphics();

  /** Smoothed visual grid positions keyed by agent id so movement is 60fps silky */
  private smoothedPositions = new Map<string, SmoothedPos>();

  constructor() {
    this.root.addChild(this.gfx);
  }

  public render(
    state: SimulationState,
    scale: CameraScale,
    activeHallId: string | null,
    dtSec: number,
    timeSec: number,
  ): void {
    const g = this.gfx;
    g.clear();

    const tw = scale === 'campus' ? CAMPUS_TILE_W : HALL_TILE_W;
    const th = scale === 'campus' ? CAMPUS_TILE_H : HALL_TILE_H;
    const workOrderMap = new Map<string, WorkOrder>(state.workOrders.map((w) => [w.id, w]));

    const activeIds = new Set<string>();
    const lerpRate = 1 - Math.exp(-Math.min(0.1, dtSec) * 10);

    const resolveSmooth = (id: string, tx: number, ty: number): SmoothedPos => {
      activeIds.add(id);
      let pos = this.smoothedPositions.get(id);
      if (!pos || Math.hypot(tx - pos.x, ty - pos.y) > 6) {
        pos = { x: tx, y: ty };
        this.smoothedPositions.set(id, pos);
      } else {
        pos.x += (tx - pos.x) * lerpRate;
        pos.y += (ty - pos.y) * lerpRate;
      }
      return pos;
    };

    // 1. Staff Workers
    const visibleStaff = state.staff.filter(
      (s) => s.onDuty && s.location === scale && (scale === 'campus' || s.hallId === activeHallId),
    );
    visibleStaff.sort((a, b) => a.x + a.y - (b.x + b.y));

    for (const s of visibleStaff) {
      const pos = resolveSmooth(s.id, s.x, s.y);
      const iso = gridToIso(pos.x + 0.5, pos.y + 0.5, tw, th);
      const wo = s.assignedWorkOrderId ? workOrderMap.get(s.assignedWorkOrderId) : undefined;
      this.drawStaffWorker(g, s, iso.x, iso.y, wo, timeSec);
    }

    // 2. Autonomous Robots (AMR / Pipe Crawler / Inspection Drone)
    const visibleRobots = state.robots.filter(
      (r) => r.location === scale && (scale === 'campus' || r.hallId === activeHallId),
    );
    visibleRobots.sort((a, b) => a.x + a.y - (b.x + b.y));

    for (const r of visibleRobots) {
      const pos = resolveSmooth(r.id, r.x, r.y);
      const iso = gridToIso(pos.x + 0.5, pos.y + 0.5, tw, th);
      const wo = r.assignedWorkOrderId ? workOrderMap.get(r.assignedWorkOrderId) : undefined;
      this.drawRobot(g, r, iso.x, iso.y, wo, timeSec);
    }

    // Prune stale cached positions
    for (const id of this.smoothedPositions.keys()) {
      if (!activeIds.has(id)) {
        this.smoothedPositions.delete(id);
      }
    }
  }

  private drawStaffWorker(
    g: Graphics,
    s: StaffMember,
    x: number,
    y: number,
    wo: WorkOrder | undefined,
    timeSec: number,
  ): void {
    const colors = STAFF_ROLE_COLORS[s.role];
    const walking = s.state === 'moving';
    const working = s.state === 'working';
    const bob = walking ? Math.abs(Math.sin(timeSec * 12 + x * 0.1)) * 3 : 0;

    // Ground shadow
    g.ellipse(x, y, 6, 3).fill({ color: 0x020617, alpha: 0.45 });

    // Legs
    const stride = walking ? Math.sin(timeSec * 12 + x * 0.1) * 2.5 : 0;
    g.moveTo(x - 1.5, y - 6 - bob)
      .lineTo(x - 2 - stride, y - 1)
      .moveTo(x + 1.5, y - 6 - bob)
      .lineTo(x + 2 + stride, y - 1)
      .stroke({ width: 2, color: 0x1e293b, alpha: 0.95 });

    // Torso / high-vis safety vest
    g.roundRect(x - 4, y - 14 - bob, 8, 9, 2).fill({ color: colors.vest, alpha: 0.98 });
    g.rect(x - 3.5, y - 11 - bob, 7, 1.8).fill({ color: 0xfef08a, alpha: 0.75 });

    // Head & hard hat
    g.circle(x, y - 17.5 - bob, 3.3).fill({ color: 0xfde68a, alpha: 1 });
    g.ellipse(x, y - 19.5 - bob, 4.2, 2.3).fill({ color: colors.helmet, alpha: 1 });

    // Working task progress indicator & spark/wrench pulse
    if (working && wo) {
      this.drawTaskIndicator(g, x, y - 28 - bob, wo, timeSec, 0xfbbf24);
    } else if (s.fatigue > 75) {
      // Fatigue warning dot
      g.circle(x + 6, y - 22, 2.5).fill({ color: 0xf43f5e, alpha: 0.85 });
    }
  }

  private drawRobot(
    g: Graphics,
    r: RobotUnit,
    x: number,
    y: number,
    wo: WorkOrder | undefined,
    timeSec: number,
  ): void {
    const working = r.state === 'working';
    const charging = r.state === 'charging';

    if (r.type === 'inspection_drone') {
      // Hovering autonomous quad-rotor inspection drone
      const hover = 28 + Math.sin(timeSec * 4.5 + x * 0.05) * 3.5;
      // Ground shadow
      g.ellipse(x, y, 7, 3.5).fill({ color: 0x020617, alpha: 0.3 });

      // Downward thermal/LiDAR scan cone
      const scanPulse = 0.22 + 0.14 * Math.sin(timeSec * 6);
      g.poly([x, y - hover + 2, x - 14, y, x + 14, y]).fill({ color: 0x38bdf8, alpha: scanPulse });

      // Quad arms & spinning rotors
      const dy = y - hover;
      g.moveTo(x - 9, dy - 3).lineTo(x + 9, dy + 3)
        .moveTo(x - 9, dy + 3).lineTo(x + 9, dy - 3)
        .stroke({ width: 1.8, color: 0x94a3b8, alpha: 0.95 });

      const rotorAlpha = 0.55 + 0.35 * Math.sin(timeSec * 25);
      for (const [rx, ry] of [[-9, -3], [9, 3], [-9, 3], [9, -3]]) {
        g.ellipse(x + rx, dy + ry - 1, 4.5, 2).fill({ color: 0x38bdf8, alpha: rotorAlpha });
      }

      // Drone core fuselage
      g.ellipse(x, dy, 5, 3).fill({ color: 0xe2e8f0, alpha: 1 });
      g.circle(x, dy, 2).fill({ color: working ? 0xf59e0b : 0x22d3ee, alpha: 1 });

      if (working && wo) {
        this.drawTaskIndicator(g, x, dy - 14, wo, timeSec, 0x38bdf8);
      }
      return;
    }

    if (r.type === 'pipe_crawler') {
      // Low-profile tracked pipe inspection crawler
      g.ellipse(x, y, 8, 4).fill({ color: 0x020617, alpha: 0.4 });
      g.roundRect(x - 7, y - 7, 14, 6, 2).fill({ color: 0xeab308, alpha: 0.98 });
      g.rect(x - 6, y - 3, 12, 2.5).fill({ color: 0x1e293b, alpha: 1 });
      g.circle(x + 4, y - 5, 1.8).fill({ color: 0x38bdf8, alpha: 0.95 });
      if (working && wo) {
        this.drawTaskIndicator(g, x, y - 16, wo, timeSec, 0x38bdf8);
      }
      return;
    }

    // Default: rack_amr — sleek autonomous hot-swap maintenance robot
    const glideBob = r.state === 'moving' ? Math.sin(timeSec * 8) * 1 : 0;
    g.ellipse(x, y, 8, 4).fill({ color: 0x020617, alpha: 0.45 });

    // Wheeled chassis
    g.roundRect(x - 7, y - 10 - glideBob, 14, 8, 2.5).fill({ color: 0x1e293b, alpha: 1 });
    g.roundRect(x - 7, y - 10 - glideBob, 14, 8, 2.5).stroke({ width: 1.2, color: 0x38bdf8, alpha: 0.85 });

    // Articulated vertical robotic gantry mast + glowing blue LED strip
    g.rect(x - 3, y - 19 - glideBob, 6, 10).fill({ color: 0xcbd5e1, alpha: 0.95 });
    const ledColor = charging ? 0x10b981 : working ? 0xf59e0b : 0x22d3ee;
    g.rect(x - 5, y - 7 - glideBob, 10, 2).fill({ color: ledColor, alpha: 0.95 });

    // Battery micro-bar when charging or low
    if (charging || r.batteryPct < 35) {
      const pct = clamp(r.batteryPct / 100, 0, 1);
      g.rect(x - 7, y - 24, 14, 3).fill({ color: 0x020617, alpha: 0.85 });
      g.rect(x - 6, y - 23.5, 12 * pct, 2).fill({ color: charging ? 0x10b981 : 0xf43f5e, alpha: 1 });
    }

    if (working && wo) {
      this.drawTaskIndicator(g, x, y - 28 - glideBob, wo, timeSec, 0x22d3ee);
    }
  }

  private drawTaskIndicator(
    g: Graphics,
    x: number,
    y: number,
    wo: WorkOrder,
    timeSec: number,
    accentColor: number,
  ): void {
    const pct = wo.requiredWorkSeconds > 0 ? clamp(wo.progressSeconds / wo.requiredWorkSeconds, 0, 1) : 0.5;
    const isEmergency = wo.type === 'fight_fire' || wo.type === 'fix_leak';
    const barColor = isEmergency ? 0xef4444 : accentColor;

    // Progress pill above agent
    g.roundRect(x - 11, y - 3, 22, 5, 2).fill({ color: 0x090d14, alpha: 0.92 });
    g.roundRect(x - 10, y - 2, Math.max(2, 20 * pct), 3, 1.5).fill({ color: barColor, alpha: 1 });

    // Animated work pulse ring
    const pulse = (timeSec * 2) % 1;
    g.circle(x, y + 8, 3 + pulse * 6).stroke({
      width: 1.4,
      color: barColor,
      alpha: (1 - pulse) * 0.8,
    });
  }

  public destroy(): void {
    this.smoothedPositions.clear();
    this.root.destroy({ children: true });
  }
}
