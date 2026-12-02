import { HALL_INFRA_BY_ID, ROBOT_CATALOG, STAFF_ROLE_CATALOG } from '../catalog';
import type {
  CampusBuilding,
  DataHallGrid,
  GridPoint,
  HallTileEntity,
  RobotUnit,
  SimulationState,
  StaffMember,
  WorkOrder,
  WorkOrderType,
} from '../types';

export interface AgentStepResult {
  humanInterventionsDelta: number;
  completedWorkOrders: number;
  humanErrors: number;
}

// ============================================================================
// Navigation Grid Cache & A* Pathfinding
// ============================================================================

interface NavGridCacheEntry {
  signature: string;
  width: number;
  height: number;
  blocked: Uint8Array;
}

const navGridCache = new Map<string, NavGridCacheEntry>();

function getHallNavGrid(hall: DataHallGrid): Uint8Array {
  let sig = `${hall.width}x${hall.height}:${hall.tiles.length}`;
  for (let i = 0; i < hall.tiles.length; i++) {
    const t = hall.tiles[i];
    if (
      t.kind !== 'busway' &&
      t.kind !== 'coolant_pipe' &&
      t.kind !== 'sensor' &&
      t.kind !== 'fire_suppression'
    ) {
      sig += `|${t.x},${t.y},${t.width},${t.height}`;
    }
  }

  const cached = navGridCache.get(`hall:${hall.hallId}`);
  if (cached && cached.signature === sig) {
    return cached.blocked;
  }

  const blocked = new Uint8Array(hall.width * hall.height);
  for (const t of hall.tiles) {
    // Ceiling/underfloor layers and containment doors do not block walking
    if (
      t.kind === 'busway' ||
      t.kind === 'coolant_pipe' ||
      t.kind === 'sensor' ||
      t.kind === 'fire_suppression' ||
      t.kind === 'containment_door' ||
      t.kind === 'robot_dock'
    ) {
      continue;
    }
    for (let dy = 0; dy < t.height; dy++) {
      for (let dx = 0; dx < t.width; dx++) {
        const tx = t.x + dx;
        const ty = t.y + dy;
        if (tx >= 0 && tx < hall.width && ty >= 0 && ty < hall.height) {
          blocked[ty * hall.width + tx] = 1;
        }
      }
    }
  }

  navGridCache.set(`hall:${hall.hallId}`, {
    signature: sig,
    width: hall.width,
    height: hall.height,
    blocked,
  });
  return blocked;
}

function getCampusNavGrid(state: SimulationState): Uint8Array {
  let sig = `${state.campusWidth}x${state.campusHeight}:${state.buildings.length}`;
  for (let i = 0; i < state.buildings.length; i++) {
    const b = state.buildings[i];
    sig += `|${b.x},${b.y},${b.width},${b.height}`;
  }

  const cached = navGridCache.get('campus');
  if (cached && cached.signature === sig) {
    return cached.blocked;
  }

  const blocked = new Uint8Array(state.campusWidth * state.campusHeight);
  for (const b of state.buildings) {
    if (b.kind === 'green_park' || b.kind === 'drone_pad' || b.kind === 'security_gate') {
      continue;
    }
    for (let dy = 0; dy < b.height; dy++) {
      for (let dx = 0; dx < b.width; dx++) {
        const tx = b.x + dx;
        const ty = b.y + dy;
        if (tx >= 0 && tx < state.campusWidth && ty >= 0 && ty < state.campusHeight) {
          blocked[ty * state.campusWidth + tx] = 1;
        }
      }
    }
  }

  navGridCache.set('campus', {
    signature: sig,
    width: state.campusWidth,
    height: state.campusHeight,
    blocked,
  });
  return blocked;
}

/**
 * Orthogonal A* pathfinding avoiding blocked obstacle tiles, with graceful
 * adjacent-tile arrival when the target tile itself is occupied by equipment.
 */
export function findPath(
  width: number,
  height: number,
  blocked: Uint8Array,
  start: GridPoint,
  goal: GridPoint,
  maxExpanded = 1200,
): GridPoint[] {
  const sx = Math.max(0, Math.min(width - 1, Math.round(start.x)));
  const sy = Math.max(0, Math.min(height - 1, Math.round(start.y)));
  const gx = Math.max(0, Math.min(width - 1, Math.round(goal.x)));
  const gy = Math.max(0, Math.min(height - 1, Math.round(goal.y)));

  const manhattan = (ax: number, ay: number, bx: number, by: number): number =>
    Math.abs(ax - bx) + Math.abs(ay - by);

  if (manhattan(sx, sy, gx, gy) <= 1) {
    return [{ x: gx, y: gy }];
  }

  const size = width * height;
  const gScore = new Float32Array(size);
  gScore.fill(1e9);
  const cameFrom = new Int32Array(size);
  cameFrom.fill(-1);
  const closed = new Uint8Array(size);

  const startIdx = sy * width + sx;
  const goalIdx = gy * width + gx;
  const goalBlocked = blocked[goalIdx] === 1;

  gScore[startIdx] = 0;
  // Simple binary min-heap of [fScore, nodeIdx]
  const heapF: number[] = [manhattan(sx, sy, gx, gy)];
  const heapIdx: number[] = [startIdx];

  const pushHeap = (f: number, idx: number): void => {
    let i = heapF.length;
    heapF.push(f);
    heapIdx.push(idx);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (heapF[parent] <= heapF[i]) break;
      const tf = heapF[parent];
      heapF[parent] = heapF[i];
      heapF[i] = tf;
      const ti = heapIdx[parent];
      heapIdx[parent] = heapIdx[i];
      heapIdx[i] = ti;
      i = parent;
    }
  };

  const popHeap = (): number => {
    const top = heapIdx[0];
    const lastF = heapF.pop()!;
    const lastIdx = heapIdx.pop()!;
    if (heapF.length > 0) {
      heapF[0] = lastF;
      heapIdx[0] = lastIdx;
      let i = 0;
      const n = heapF.length;
      while (true) {
        const l = (i << 1) + 1;
        const r = l + 1;
        let smallest = i;
        if (l < n && heapF[l] < heapF[smallest]) smallest = l;
        if (r < n && heapF[r] < heapF[smallest]) smallest = r;
        if (smallest === i) break;
        const tf = heapF[i];
        heapF[i] = heapF[smallest];
        heapF[smallest] = tf;
        const ti = heapIdx[i];
        heapIdx[i] = heapIdx[smallest];
        heapIdx[smallest] = ti;
        i = smallest;
      }
    }
    return top;
  };

  const dirs = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];

  let bestIdx = startIdx;
  let bestDist = manhattan(sx, sy, gx, gy);
  let expanded = 0;
  let reachedIdx = -1;

  while (heapIdx.length > 0 && expanded < maxExpanded) {
    const current = popHeap();
    if (closed[current]) continue;
    closed[current] = 1;
    expanded += 1;

    const cx = current % width;
    const cy = Math.floor(current / width);
    const distToGoal = manhattan(cx, cy, gx, gy);

    if (distToGoal < bestDist) {
      bestDist = distToGoal;
      bestIdx = current;
    }

    if (current === goalIdx || (goalBlocked && distToGoal <= 1)) {
      reachedIdx = current;
      break;
    }

    const currG = gScore[current];
    for (let d = 0; d < 4; d++) {
      const nx = cx + dirs[d][0];
      const ny = cy + dirs[d][1];
      if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
      const nIdx = ny * width + nx;
      if (closed[nIdx]) continue;
      // Allow stepping onto goal even if blocked, otherwise avoid obstacles
      if (blocked[nIdx] === 1 && nIdx !== goalIdx) continue;

      const tentativeG = currG + 1;
      if (tentativeG < gScore[nIdx]) {
        cameFrom[nIdx] = current;
        gScore[nIdx] = tentativeG;
        pushHeap(tentativeG + manhattan(nx, ny, gx, gy), nIdx);
      }
    }
  }

  const endIdx = reachedIdx !== -1 ? reachedIdx : bestIdx;
  if (endIdx === startIdx) {
    // Graceful direct fallback when surrounded by obstacles
    return [{ x: gx, y: gy }];
  }

  const path: GridPoint[] = [];
  let trace = endIdx;
  while (trace !== -1 && trace !== startIdx) {
    path.push({ x: trace % width, y: Math.floor(trace / width) });
    trace = cameFrom[trace];
  }
  path.reverse();
  return path;
}

// ============================================================================
// Work Order Spawning & Cleanup
// ============================================================================

function findHallEntity(
  state: SimulationState,
  hallId: string | undefined,
  entityId: string,
): { hall: DataHallGrid; entity: HallTileEntity } | null {
  if (!hallId) return null;
  const hall = state.halls[hallId];
  if (!hall) return null;
  const entity = hall.tiles.find((t) => t.id === entityId);
  return entity ? { hall, entity } : null;
}

function findBuilding(state: SimulationState, buildingId: string): CampusBuilding | null {
  return state.buildings.find((b) => b.id === buildingId) ?? null;
}

function isWorkOrderStillNeeded(state: SimulationState, wo: WorkOrder): boolean {
  if (wo.location === 'hall') {
    const found = findHallEntity(state, wo.hallId, wo.targetId);
    if (!found) return false;
    const e = found.entity;
    switch (wo.type) {
      case 'fight_fire':
        return e.isOnFire;
      case 'fix_leak':
        return e.hasLeak;
      case 'repair_rack':
      case 'repair_cooling':
      case 'repair_power':
        return e.isOffline || e.health < 95;
      case 'preventive_replace':
        return e.health < 90;
      default:
        return false;
    }
  }

  const b = findBuilding(state, wo.targetId);
  if (!b) return false;
  switch (wo.type) {
    case 'fight_fire':
      return b.isOnFire;
    case 'clean_solar':
      return b.dustPenalty > 0.05;
    case 'refuel':
      return b.fuelCapacity > 0 && b.fuelStock < b.fuelCapacity * 0.9;
    case 'repair_cooling':
    case 'repair_power':
      return b.isTripped || b.isOffline || b.health < 95;
    case 'preventive_replace':
      return b.health < 90;
    default:
      return false;
  }
}

export function spawnAutomaticWorkOrders(state: SimulationState): void {
  // 1. Prune resolved/invalid work orders and free agents
  const kept: WorkOrder[] = [];
  for (const wo of state.workOrders) {
    if (isWorkOrderStillNeeded(state, wo)) {
      kept.push(wo);
    } else if (wo.assignedAgentId) {
      releaseAgent(state, wo.assignedAgentId, wo.assignedAgentKind);
    }
  }
  state.workOrders = kept;

  const activeKeySet = new Set(state.workOrders.map((wo) => `${wo.targetId}:${wo.type}`));
  const predictiveEnabled =
    state.research.unlockedTechIds.includes('tech_a3_ai_ops') ||
    state.research.unlockedTechIds.includes('autonomy_ai_ops');

  const addOrder = (
    type: WorkOrderType,
    priority: 1 | 2 | 3 | 4,
    location: 'campus' | 'hall',
    targetId: string,
    targetX: number,
    targetY: number,
    requiredWorkSeconds: number,
    hallId?: string,
  ): void => {
    const key = `${targetId}:${type}`;
    if (activeKeySet.has(key)) return;
    activeKeySet.add(key);
    state.workOrders.push({
      id: `wo_${type}_${targetId}_${state.fastTickCount}`,
      type,
      priority,
      location,
      hallId,
      targetId,
      targetX,
      targetY,
      requiredWorkSeconds,
      progressSeconds: 0,
      assignedAgentId: null,
      assignedAgentKind: null,
      createdTick: state.mediumTickCount,
    });
  };

  // 2. Scan Data Halls
  for (const hall of Object.values(state.halls)) {
    for (const tile of hall.tiles) {
      if (tile.isOnFire) {
        addOrder('fight_fire', 1, 'hall', tile.id, tile.x, tile.y, 18, hall.hallId);
      }
      if (tile.hasLeak) {
        addOrder('fix_leak', 1, 'hall', tile.id, tile.x, tile.y, 20, hall.hallId);
      }

      if (tile.kind === 'rack') {
        if (tile.isOffline || tile.health < 40) {
          addOrder('repair_rack', tile.isOffline ? 2 : 3, 'hall', tile.id, tile.x, tile.y, 24, hall.hallId);
        } else if (predictiveEnabled && tile.health < 25) {
          addOrder('preventive_replace', 4, 'hall', tile.id, tile.x, tile.y, 18, hall.hallId);
        }
      } else if (
        tile.kind === 'crac' ||
        tile.kind === 'crah' ||
        tile.kind === 'cdu' ||
        tile.kind === 'immersion_hx'
      ) {
        if (tile.isOffline || tile.health < 40) {
          addOrder('repair_cooling', 2, 'hall', tile.id, tile.x, tile.y, 28, hall.hallId);
        } else if (predictiveEnabled && tile.health < 25) {
          addOrder('preventive_replace', 4, 'hall', tile.id, tile.x, tile.y, 20, hall.hallId);
        }
      } else if (tile.kind === 'pdu' || tile.kind === 'ups') {
        if (tile.isOffline || tile.health < 40) {
          addOrder('repair_power', 2, 'hall', tile.id, tile.x, tile.y, 26, hall.hallId);
        }
      }
    }
  }

  // 3. Scan Campus Buildings
  for (const b of state.buildings) {
    if (b.constructionRemainingDays > 0) continue;
    const cx = b.x + Math.floor(b.width / 2);
    const cy = b.y + Math.floor(b.height / 2);

    if (b.isOnFire) {
      addOrder('fight_fire', 1, 'campus', b.id, cx, cy, 25);
    }

    if (b.kind === 'solar_array' && b.dustPenalty >= 0.15) {
      addOrder('clean_solar', 3, 'campus', b.id, cx, cy, 20);
    }

    if (b.kind === 'diesel_gen' && b.fuelCapacity > 0 && b.fuelStock < b.fuelCapacity * 0.25) {
      addOrder('refuel', 2, 'campus', b.id, cx, cy, 22);
    }

    const isCoolingBuilding =
      b.kind === 'air_chiller' ||
      b.kind === 'centrifugal_tower' ||
      b.kind === 'economizer' ||
      b.kind === 'dry_cooler' ||
      b.kind === 'seawater_hx' ||
      b.kind === 'district_heating';

    const isPowerBuilding =
      b.kind === 'grid_substation' ||
      b.kind === 'hv_substation' ||
      b.kind === 'ups_bank' ||
      b.kind === 'diesel_gen' ||
      b.kind === 'gas_turbine' ||
      b.kind === 'solar_array' ||
      b.kind === 'wind_turbine' ||
      b.kind === 'bess' ||
      b.kind === 'sofc' ||
      b.kind === 'geothermal' ||
      b.kind === 'smr';

    if (isCoolingBuilding && (b.isOffline || b.isTripped || b.health < 40)) {
      addOrder('repair_cooling', 2, 'campus', b.id, cx, cy, 35);
    } else if (isPowerBuilding && (b.isOffline || b.isTripped || b.health < 40)) {
      addOrder('repair_power', 2, 'campus', b.id, cx, cy, 35);
    } else if (predictiveEnabled && (isCoolingBuilding || isPowerBuilding) && b.health < 25) {
      addOrder('preventive_replace', 4, 'campus', b.id, cx, cy, 25);
    }
  }
}

// ============================================================================
// Shift Management, Dispatch & Execution
// ============================================================================

function isShiftOnDuty(shift: 'day' | 'swing' | 'night', hour: number): boolean {
  if (shift === 'day') return hour >= 7 && hour < 15;
  if (shift === 'swing') return hour >= 15 && hour < 23;
  return hour >= 23 || hour < 7;
}

function releaseAgent(
  state: SimulationState,
  agentId: string,
  kind: 'staff' | 'robot' | null,
): void {
  if (kind === 'robot') {
    const r = state.robots.find((item) => item.id === agentId);
    if (r) {
      r.assignedWorkOrderId = null;
      r.path = [];
      if (r.state !== 'charging') r.state = 'idle';
    }
  } else if (kind === 'staff') {
    const s = state.staff.find((item) => item.id === agentId);
    if (s) {
      s.assignedWorkOrderId = null;
      s.path = [];
      if (s.state !== 'resting') s.state = 'idle';
    }
  }
}

function computePathForOrder(
  state: SimulationState,
  startX: number,
  startY: number,
  wo: WorkOrder,
): GridPoint[] {
  if (wo.location === 'hall' && wo.hallId && state.halls[wo.hallId]) {
    const hall = state.halls[wo.hallId];
    const blocked = getHallNavGrid(hall);
    return findPath(hall.width, hall.height, blocked, { x: startX, y: startY }, { x: wo.targetX, y: wo.targetY });
  }
  const blocked = getCampusNavGrid(state);
  return findPath(
    state.campusWidth,
    state.campusHeight,
    blocked,
    { x: startX, y: startY },
    { x: wo.targetX, y: wo.targetY },
  );
}

function applyWorkOrderCompletion(state: SimulationState, wo: WorkOrder): void {
  if (wo.location === 'hall') {
    const found = findHallEntity(state, wo.hallId, wo.targetId);
    if (!found) return;
    const { hall, entity } = found;
    switch (wo.type) {
      case 'fight_fire': {
        entity.isOnFire = false;
        entity.health = Math.max(entity.health, 50);
        const tileIdx = entity.y * hall.width + entity.x;
        hall.fireTiles = hall.fireTiles.filter((idx) => idx !== tileIdx);
        break;
      }
      case 'fix_leak': {
        entity.hasLeak = false;
        entity.health = Math.max(entity.health, 80);
        const tileIdx = entity.y * hall.width + entity.x;
        if (tileIdx >= 0 && tileIdx < hall.pipeLeakMask.length) {
          hall.pipeLeakMask[tileIdx] = 0;
        }
        hall.leakTiles = hall.leakTiles.filter((idx) => idx !== tileIdx);
        break;
      }
      case 'repair_rack':
      case 'repair_cooling':
      case 'repair_power':
      case 'preventive_replace': {
        entity.health = 100;
        entity.isOffline = false;
        entity.throttledRatio = 0;
        if (wo.type === 'preventive_replace') {
          entity.ageDays = 0;
        }
        break;
      }
      default:
        break;
    }
    return;
  }

  const b = findBuilding(state, wo.targetId);
  if (!b) return;
  switch (wo.type) {
    case 'fight_fire':
      b.isOnFire = false;
      b.health = Math.max(b.health, 55);
      break;
    case 'clean_solar':
      b.dustPenalty = 0;
      break;
    case 'refuel':
      b.fuelStock = b.fuelCapacity;
      break;
    case 'repair_cooling':
    case 'repair_power':
    case 'preventive_replace':
      b.health = 100;
      b.isOffline = false;
      b.isTripped = false;
      if (wo.type === 'preventive_replace') {
        b.ageDays = 0;
      }
      break;
    default:
      break;
  }
}

function advanceAlongPath(
  agent: { x: number; y: number; path: GridPoint[] },
  tilesPerSecond: number,
  dtSeconds: number,
): { arrived: boolean; timeSpent: number } {
  const speed = Math.max(0.1, tilesPerSecond);
  let budget = dtSeconds > 0 ? Math.max(0.1, speed * dtSeconds) : 0;
  let distanceMoved = 0;
  while (agent.path.length > 0 && budget > 0) {
    const next = agent.path[0];
    const dx = next.x - agent.x;
    const dy = next.y - agent.y;
    const dist = Math.hypot(dx, dy);
    if (dist <= budget) {
      agent.x = next.x;
      agent.y = next.y;
      agent.path.shift();
      budget -= dist;
      distanceMoved += dist;
    } else {
      agent.x += (dx / dist) * budget;
      agent.y += (dy / dist) * budget;
      distanceMoved += budget;
      budget = 0;
    }
  }
  return {
    arrived: agent.path.length === 0,
    timeSpent: dtSeconds > 0 ? Math.min(dtSeconds, distanceMoved / speed) : 0,
  };
}

/**
 * Runs one fast-tick update of work orders, robot fleet, staff shifts/fatigue,
 * A* movement, repair execution, and autonomy coverage KPIs.
 */
export function stepAgentsFastTick(
  state: SimulationState,
  dtSeconds: number,
  rng: () => number,
): AgentStepResult {
  const result: AgentStepResult = {
    humanInterventionsDelta: 0,
    completedWorkOrders: 0,
    humanErrors: 0,
  };

  spawnAutomaticWorkOrders(state);

  const hasStaffLounge = state.buildings.some(
    (b) => b.kind === 'staff_lounge' && b.constructionRemainingDays <= 0 && !b.isOffline,
  );
  const restRecoveryRate = hasStaffLounge ? 0.12 : 0.07;

  // 1. Update staff shifts & fatigue recovery
  for (const s of state.staff) {
    const shiftActive = isShiftOnDuty(s.shift, state.gameHour);
    if (s.fatigue >= 95 && s.state !== 'resting') {
      s.state = 'resting';
      if (s.assignedWorkOrderId) {
        const wo = state.workOrders.find((w) => w.id === s.assignedWorkOrderId);
        if (wo) {
          wo.assignedAgentId = null;
          wo.assignedAgentKind = null;
        }
        s.assignedWorkOrderId = null;
        s.path = [];
      }
    }

    if (s.state === 'resting' || !shiftActive) {
      s.onDuty = false;
      s.fatigue = Math.max(0, s.fatigue - restRecoveryRate * dtSeconds);
      if (s.state === 'resting' && s.fatigue <= 25) {
        s.state = 'idle';
      }
      if (!shiftActive && s.assignedWorkOrderId && s.state !== 'working') {
        const wo = state.workOrders.find((w) => w.id === s.assignedWorkOrderId);
        if (wo) {
          wo.assignedAgentId = null;
          wo.assignedAgentKind = null;
        }
        s.assignedWorkOrderId = null;
        s.path = [];
        s.state = 'idle';
      }
    } else {
      s.onDuty = true;
      if (s.state === 'idle') {
        s.fatigue = Math.max(0, s.fatigue - restRecoveryRate * 0.35 * dtSeconds);
      }
    }
  }

  // 2. Update robot battery charging
  for (const r of state.robots) {
    if (r.batteryPct <= 15 && r.state !== 'charging') {
      r.state = 'charging';
      if (r.assignedWorkOrderId) {
        const wo = state.workOrders.find((w) => w.id === r.assignedWorkOrderId);
        if (wo) {
          wo.assignedAgentId = null;
          wo.assignedAgentKind = null;
        }
        r.assignedWorkOrderId = null;
        r.path = [];
      }
    }
    if (r.state === 'charging') {
      r.batteryPct = Math.min(100, r.batteryPct + 0.4 * dtSeconds);
      if (r.batteryPct >= 90) {
        r.state = 'idle';
      }
    } else if (r.state === 'idle' && r.batteryPct < 100) {
      r.batteryPct = Math.min(100, r.batteryPct + 0.15 * dtSeconds);
    }
  }

  // 3. Dispatch unassigned work orders (highest priority first, robots preferred over humans!)
  const unassigned = state.workOrders
    .filter((wo) => wo.assignedAgentId === null)
    .sort((a, b) => a.priority - b.priority || a.createdTick - b.createdTick);

  for (const wo of unassigned) {
    // 3a. Try nearest matching available ROBOT first
    let bestRobot: RobotUnit | null = null;
    let bestRobotDist = Infinity;

    for (const r of state.robots) {
      if (r.state !== 'idle' || r.assignedWorkOrderId !== null || r.batteryPct < 20) continue;
      const spec = ROBOT_CATALOG[r.type];
      if (!spec.handledTasks.includes(wo.type)) continue;
      if (wo.location === 'hall' && !spec.operatesInHall) continue;
      if (wo.location === 'campus' && !spec.operatesOnCampus) continue;

      const sameZoneBonus =
        r.location === wo.location && (wo.location === 'campus' || r.hallId === wo.hallId) ? 0 : 25;
      const d = Math.hypot(r.x - wo.targetX, r.y - wo.targetY) + sameZoneBonus;
      if (d < bestRobotDist) {
        bestRobotDist = d;
        bestRobot = r;
      }
    }

    if (bestRobot) {
      if (wo.location === 'hall' && bestRobot.hallId !== wo.hallId) {
        bestRobot.location = 'hall';
        bestRobot.hallId = wo.hallId;
        bestRobot.x = 0;
        bestRobot.y = 0;
      } else if (wo.location === 'campus' && bestRobot.location !== 'campus') {
        bestRobot.location = 'campus';
        bestRobot.hallId = undefined;
      }
      bestRobot.assignedWorkOrderId = wo.id;
      bestRobot.state = 'moving';
      bestRobot.path = computePathForOrder(state, bestRobot.x, bestRobot.y, wo);
      wo.assignedAgentId = bestRobot.id;
      wo.assignedAgentKind = 'robot';
      continue;
    }

    // 3b. Otherwise try nearest on-duty HUMAN staff (strictly blocked from sealed Lights-Out halls!)
    const targetHall = wo.location === 'hall' && wo.hallId ? state.halls[wo.hallId] : null;
    if (targetHall && targetHall.isSealedLightsOut) {
      continue;
    }

    let bestStaff: StaffMember | null = null;
    let bestStaffDist = Infinity;

    for (const s of state.staff) {
      if (!s.onDuty || s.state !== 'idle' || s.assignedWorkOrderId !== null || s.fatigue >= 85) {
        continue;
      }
      const spec = STAFF_ROLE_CATALOG[s.role];
      if (!spec.handledTasks.includes(wo.type)) continue;

      const sameZoneBonus =
        s.location === wo.location && (wo.location === 'campus' || s.hallId === wo.hallId) ? 0 : 30;
      const d = Math.hypot(s.x - wo.targetX, s.y - wo.targetY) + sameZoneBonus;
      if (d < bestStaffDist) {
        bestStaffDist = d;
        bestStaff = s;
      }
    }

    if (bestStaff) {
      if (wo.location === 'hall' && bestStaff.hallId !== wo.hallId) {
        bestStaff.location = 'hall';
        bestStaff.hallId = wo.hallId;
        bestStaff.x = 0;
        bestStaff.y = 0;
      } else if (wo.location === 'campus' && bestStaff.location !== 'campus') {
        bestStaff.location = 'campus';
        bestStaff.hallId = undefined;
      }
      bestStaff.assignedWorkOrderId = wo.id;
      bestStaff.state = 'moving';
      bestStaff.path = computePathForOrder(state, bestStaff.x, bestStaff.y, wo);
      wo.assignedAgentId = bestStaff.id;
      wo.assignedAgentKind = 'staff';
    }
  }

  // 4. Advance assigned agents & work progress
  const completedIds = new Set<string>();

  for (const wo of state.workOrders) {
    if (!wo.assignedAgentId) continue;

    if (wo.assignedAgentKind === 'robot') {
      const r = state.robots.find((item) => item.id === wo.assignedAgentId);
      if (!r) {
        wo.assignedAgentId = null;
        wo.assignedAgentKind = null;
        continue;
      }
      const spec = ROBOT_CATALOG[r.type];
      let travelTime = 0;

      if (r.state === 'moving') {
        const moveRes = advanceAlongPath(r, 2.2 * spec.moveSpeedMultiplier, dtSeconds);
        travelTime = moveRes.timeSpent;
        if (moveRes.arrived) {
          r.state = 'working';
        }
      }

      let activeTime = dtSeconds;
      if (r.state === 'working') {
        const workDt = dtSeconds <= 15 ? dtSeconds : Math.max(0, dtSeconds - travelTime);
        const workRate = Math.max(0.1, spec.workSpeedMultiplier);
        const remainingWork = Math.max(0, wo.requiredWorkSeconds - wo.progressSeconds);
        const usedWorkTime = Math.min(workDt, remainingWork / workRate);
        activeTime = dtSeconds <= 15 ? dtSeconds : Math.min(dtSeconds, travelTime + usedWorkTime);

        wo.progressSeconds += workDt * spec.workSpeedMultiplier;
        if (wo.progressSeconds >= wo.requiredWorkSeconds) {
          applyWorkOrderCompletion(state, wo);
          completedIds.add(wo.id);
          result.completedWorkOrders += 1;
          r.assignedWorkOrderId = null;
          r.path = [];
          r.state = 'idle';
        }
      }
      r.batteryPct = Math.max(0, r.batteryPct - 0.025 * activeTime);
    } else if (wo.assignedAgentKind === 'staff') {
      const s = state.staff.find((item) => item.id === wo.assignedAgentId);
      if (!s) {
        wo.assignedAgentId = null;
        wo.assignedAgentKind = null;
        continue;
      }
      const spec = STAFF_ROLE_CATALOG[s.role];
      let travelTime = 0;

      if (s.state === 'moving') {
        const moveRes = advanceAlongPath(s, 1.8 * spec.moveSpeedMultiplier, dtSeconds);
        travelTime = moveRes.timeSpent;
        if (moveRes.arrived) {
          s.state = 'working';
        }
      }

      let activeTime = dtSeconds;
      if (s.state === 'working') {
        const workDt = dtSeconds <= 15 ? dtSeconds : Math.max(0, dtSeconds - travelTime);
        const skillFactor = 0.85 + s.skillLevel * 0.15;
        const workRate = Math.max(0.1, spec.workSpeedMultiplier * skillFactor);
        const remainingWork = Math.max(0, wo.requiredWorkSeconds - wo.progressSeconds);
        const usedWorkTime = Math.min(workDt, remainingWork / workRate);
        activeTime = dtSeconds <= 15 ? dtSeconds : Math.min(dtSeconds, travelTime + usedWorkTime);

        wo.progressSeconds += workDt * spec.workSpeedMultiplier * skillFactor;
        if (wo.progressSeconds >= wo.requiredWorkSeconds) {
          const errorProb = spec.baseErrorRate / Math.max(1, s.skillLevel);
          if (rng() < errorProb) {
            // Minor human error: needs quick rework pass
            result.humanErrors += 1;
            wo.progressSeconds = wo.requiredWorkSeconds * 0.5;
          } else {
            applyWorkOrderCompletion(state, wo);
            completedIds.add(wo.id);
            result.completedWorkOrders += 1;
            result.humanInterventionsDelta += 1;
            s.assignedWorkOrderId = null;
            s.path = [];
            s.state = 'idle';
          }
        }
      }
      s.fatigue = Math.min(100, s.fatigue + 0.04 * activeTime);
    }
  }

  if (completedIds.size > 0) {
    state.workOrders = state.workOrders.filter((wo) => !completedIds.has(wo.id));
  }

  updateAutonomyMetrics(state);
  return result;
}

/**
 * Updates per-hall sensorCoveragePct, robotCoveragePct, autonomyPct,
 * and campus-wide dcAutonomyPct, powerAutonomyPct, overallAutonomyPct.
 */
export function updateAutonomyMetrics(state: SimulationState): void {
  const aiUnlocked =
    state.research.unlockedTechIds.includes('tech_a3_ai_ops') ||
    state.research.unlockedTechIds.includes('autonomy_ai_ops');

  const hallRobotsCount = state.robots.filter((r) => ROBOT_CATALOG[r.type].operatesInHall).length;
  const campusDronesCount = state.robots.filter((r) => ROBOT_CATALOG[r.type].operatesOnCampus).length;

  const halls = Object.values(state.halls);
  let dcAutonomySum = 0;

  for (const hall of halls) {
    const sensors = hall.tiles.filter((t) => t.kind === 'sensor' && !t.isOffline);
    const docks = hall.tiles.filter((t) => t.kind === 'robot_dock' && !t.isOffline);
    const sensorRadius = HALL_INFRA_BY_ID['hall_dcim_sensor']?.coverageRadiusTiles ?? 6;
    const dockRadius = HALL_INFRA_BY_ID['hall_robot_dock']?.coverageRadiusTiles ?? 12;

    // Evaluate coverage over functional equipment tiles (or full grid if empty)
    const equipmentTiles = hall.tiles.filter(
      (t) =>
        t.kind === 'rack' ||
        t.kind === 'crac' ||
        t.kind === 'crah' ||
        t.kind === 'cdu' ||
        t.kind === 'immersion_hx' ||
        t.kind === 'pdu' ||
        t.kind === 'ups',
    );

    if (equipmentTiles.length === 0) {
      hall.sensorCoveragePct = sensors.length > 0 ? 100 : 0;
      hall.robotCoveragePct = docks.length > 0 && hallRobotsCount > 0 ? 100 : 0;
    } else {
      let sensorCovered = 0;
      let robotCovered = 0;
      for (const eq of equipmentTiles) {
        const coveredBySensor = sensors.some(
          (s) => Math.hypot(s.x - eq.x, s.y - eq.y) <= sensorRadius,
        );
        if (coveredBySensor) sensorCovered += 1;

        if (hallRobotsCount > 0) {
          const coveredByDock = docks.some(
            (d) => Math.hypot(d.x - eq.x, d.y - eq.y) <= dockRadius,
          );
          if (coveredByDock) robotCovered += 1;
        }
      }
      hall.sensorCoveragePct = Math.round((sensorCovered / equipmentTiles.length) * 100);
      hall.robotCoveragePct = Math.round((robotCovered / equipmentTiles.length) * 100);
    }

    const aiBonus = aiUnlocked ? 10 : 0;
    const lightsOutBonus = hall.isSealedLightsOut ? 10 : 0;
    const rawAutonomy =
      hall.sensorCoveragePct * 0.35 + hall.robotCoveragePct * 0.45 + aiBonus + lightsOutBonus;
    hall.autonomyPct = Math.max(0, Math.min(100, Math.round(rawAutonomy)));
    dcAutonomySum += hall.autonomyPct;
  }

  state.dcAutonomyPct = halls.length > 0 ? Math.round(dcAutonomySum / halls.length) : 0;

  // Campus Power & External Plant autonomy
  const plantBuildings = state.buildings.filter(
    (b) =>
      b.constructionRemainingDays <= 0 &&
      b.kind !== 'data_hall' &&
      b.kind !== 'rd_center' &&
      b.kind !== 'staff_lounge' &&
      b.kind !== 'sound_barrier' &&
      b.kind !== 'green_park' &&
      b.kind !== 'drone_pad' &&
      b.kind !== 'security_gate',
  );

  if (plantBuildings.length === 0) {
    state.powerAutonomyPct = 0;
  } else {
    let plantScoreSum = 0;
    for (const b of plantBuildings) {
      // Lv.1 = 0%, Lv.2 = 33%, Lv.3 = 67%, Lv.4 = 100% (capped at 85% without campus robot/drone)
      let pct = ((b.autonomyLevel - 1) / 3) * 100;
      if (b.autonomyLevel === 4 && campusDronesCount === 0) {
        pct = 85;
      }
      plantScoreSum += pct;
    }
    state.powerAutonomyPct = Math.round(plantScoreSum / plantBuildings.length);
  }

  state.overallAutonomyPct = Math.round(state.dcAutonomyPct * 0.6 + state.powerAutonomyPct * 0.4);
}
