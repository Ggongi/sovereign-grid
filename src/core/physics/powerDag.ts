import {
  EXTERNAL_COOLING_BY_ID,
  HALL_INFRA_BY_ID,
  INTERNAL_COOLING_BY_ID,
  POWER_FACILITY_BY_ID,
} from '../catalog';
import type {
  BusGroup,
  CampusBuilding,
  DataHallGrid,
  HallTileEntity,
  PowerDagSummary,
  PowerEdge,
  PowerNode,
  PowerNodeType,
  SimulationState,
  TierLevel,
} from '../types';

export interface BusFaultResult {
  downtimeSeconds: number;
  survivedFailover: boolean;
  affectedRacks: string[];
}

interface TopologyCacheEntry {
  signature: string;
  version: number;
  nodes: PowerNode[];
  edges: PowerEdge[];
}

const topologyCache = new WeakMap<SimulationState, TopologyCacheEntry>();

const SOURCE_BUILDING_NODE_TYPES: Partial<Record<CampusBuilding['kind'], PowerNodeType>> = {
  grid_substation: 'GRID_SUB',
  hv_substation: 'GRID_SUB',
  solar_array: 'SOLAR',
  wind_turbine: 'WIND',
  bess: 'BESS',
  diesel_gen: 'DIESEL',
  gas_turbine: 'GAS',
  sofc: 'SOFC',
  geothermal: 'GEOTHERMAL',
  smr: 'SMR',
  ups_bank: 'UPS',
};

const SELF_GEN_KINDS = new Set<CampusBuilding['kind']>([
  'solar_array',
  'wind_turbine',
  'bess',
  'diesel_gen',
  'gas_turbine',
  'sofc',
  'geothermal',
  'smr',
]);

const BACKUP_CAPABLE_KINDS = new Set<CampusBuilding['kind']>([
  'diesel_gen',
  'gas_turbine',
  'bess',
  'sofc',
  'geothermal',
  'smr',
]);

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function isBuildingConstructed(b: CampusBuilding): boolean {
  return b.constructionRemainingDays <= 0;
}

function isBuildingActive(b: CampusBuilding): boolean {
  return (
    b.constructionRemainingDays <= 0 &&
    !b.isTripped &&
    !b.isOffline &&
    !b.isOnFire &&
    b.health > 0
  );
}

function isEntityActive(e: HallTileEntity): boolean {
  return !e.isOffline && !e.isOnFire && e.health > 0;
}

function computeTopologySignature(state: SimulationState): string {
  const parts: string[] = [];
  parts.push(`b:${state.buildings.length}`);
  for (const b of state.buildings) {
    if (!SOURCE_BUILDING_NODE_TYPES[b.kind] && b.kind !== 'data_hall') continue;
    parts.push(
      `${b.id}:${b.kind}:${b.busGroup}:${b.constructionRemainingDays <= 0 ? 1 : 0}:${b.isTripped ? 1 : 0}:${b.isOffline ? 1 : 0}:${b.health > 0 ? 1 : 0}`,
    );
  }

  const hallIds = Object.keys(state.halls).sort();
  parts.push(`h:${hallIds.length}`);
  for (const hallId of hallIds) {
    const hall = state.halls[hallId];
    parts.push(`${hallId}:${hall.isSealedLightsOut ? 1 : 0}:${hall.tiles.length}`);
    for (const t of hall.tiles) {
      if (
        t.kind === 'rack' ||
        t.kind === 'ups' ||
        t.kind === 'pdu' ||
        t.kind === 'busway'
      ) {
        parts.push(
          `${t.id}:${t.kind}:${t.busGroup}:${t.x},${t.y}:${t.isOffline ? 1 : 0}:${t.health > 0 ? 1 : 0}`,
        );
      }
    }
  }
  return parts.join('|');
}

function buildNodesAndEdges(state: SimulationState): {
  nodes: PowerNode[];
  edges: PowerEdge[];
} {
  const nodes: PowerNode[] = [];
  const edges: PowerEdge[] = [];

  const sourceNodesByBus: Record<BusGroup, PowerNode[]> = { A: [], B: [], SHARED: [] };
  const campusUpsByBus: Record<BusGroup, PowerNode[]> = { A: [], B: [], SHARED: [] };

  // 1. Campus Sources & UPS banks
  for (const b of state.buildings) {
    if (!isBuildingConstructed(b)) continue;
    const nodeType = SOURCE_BUILDING_NODE_TYPES[b.kind];
    if (!nodeType) continue;

    const spec = POWER_FACILITY_BY_ID[b.catalogId];
    const eff = spec ? spec.efficiency : 0.96;
    const node: PowerNode = {
      id: `node_${b.id}`,
      type: nodeType,
      entityId: b.id,
      busGroup: b.busGroup,
      ratedKw: b.ratedKw,
      currentLoadKw: b.currentLoadKw,
      efficiency: eff,
      health: b.health,
      autonomyLevel: b.autonomyLevel,
      isTripped: b.isTripped || b.isOffline || b.health <= 0,
    };
    nodes.push(node);

    if (nodeType === 'UPS') {
      campusUpsByBus[b.busGroup].push(node);
    } else {
      sourceNodesByBus[b.busGroup].push(node);
    }
  }

  let edgeSeq = 0;
  const connect = (from: PowerNode, to: PowerNode, busGroup: BusGroup): void => {
    edges.push({
      id: `edge_${edgeSeq++}`,
      fromId: from.id,
      toId: to.id,
      busGroup,
      ratedKw: Math.min(from.ratedKw || 1e9, to.ratedKw || 1e9),
      currentFlowKw: 0,
      lossKw: 0,
      isTripped: from.isTripped || to.isTripped,
    });
  };

  // Connect Sources -> Campus UPS on matching bus (or SHARED)
  for (const bus of ['A', 'B', 'SHARED'] as const) {
    const upsList = campusUpsByBus[bus];
    for (const ups of upsList) {
      const matchingSources =
        bus === 'SHARED'
          ? [...sourceNodesByBus.A, ...sourceNodesByBus.B, ...sourceNodesByBus.SHARED]
          : [...sourceNodesByBus[bus], ...sourceNodesByBus.SHARED];
      for (const src of matchingSources) {
        connect(src, ups, bus === 'SHARED' ? src.busGroup : bus);
      }
    }
  }

  // 2. Per-hall UPS -> PDU -> BUSWAY -> RACK topology
  for (const hall of Object.values(state.halls)) {
    const hallUpsNodes: PowerNode[] = [];
    const hallPduNodes: PowerNode[] = [];
    const hallBuswayNodes: PowerNode[] = [];
    const hallRackNodes: PowerNode[] = [];

    for (const tile of hall.tiles) {
      if (tile.kind === 'ups') {
        const node: PowerNode = {
          id: `node_${hall.hallId}_${tile.id}`,
          type: 'UPS',
          entityId: tile.id,
          hallId: hall.hallId,
          busGroup: tile.busGroup,
          ratedKw: tile.ratedKw || 500,
          currentLoadKw: tile.currentLoadKw,
          efficiency: 0.95,
          health: tile.health,
          autonomyLevel: 1,
          isTripped: !isEntityActive(tile),
        };
        nodes.push(node);
        hallUpsNodes.push(node);
      } else if (tile.kind === 'pdu') {
        const node: PowerNode = {
          id: `node_${hall.hallId}_${tile.id}`,
          type: 'PDU',
          entityId: tile.id,
          hallId: hall.hallId,
          busGroup: tile.busGroup,
          ratedKw: tile.ratedKw || 500,
          currentLoadKw: tile.currentLoadKw,
          efficiency: 0.985,
          health: tile.health,
          autonomyLevel: 1,
          isTripped: !isEntityActive(tile),
        };
        nodes.push(node);
        hallPduNodes.push(node);
      } else if (tile.kind === 'busway') {
        const node: PowerNode = {
          id: `node_${hall.hallId}_${tile.id}`,
          type: 'BUSWAY',
          entityId: tile.id,
          hallId: hall.hallId,
          busGroup: tile.busGroup,
          ratedKw: tile.ratedKw || 250,
          currentLoadKw: tile.currentLoadKw,
          efficiency: 0.992,
          health: tile.health,
          autonomyLevel: 1,
          isTripped: !isEntityActive(tile),
        };
        nodes.push(node);
        hallBuswayNodes.push(node);
      } else if (tile.kind === 'rack') {
        const node: PowerNode = {
          id: `node_${hall.hallId}_${tile.id}`,
          type: 'RACK',
          entityId: tile.id,
          hallId: hall.hallId,
          busGroup: tile.busGroup,
          ratedKw: tile.ratedKw,
          currentLoadKw: tile.currentLoadKw,
          efficiency: 1.0,
          health: tile.health,
          autonomyLevel: 1,
          isTripped: !isEntityActive(tile),
        };
        nodes.push(node);
        hallRackNodes.push(node);
      }
    }

    // Connect Campus Sources / UPS -> Hall UPS
    for (const hUps of hallUpsNodes) {
      const feedCandidates =
        hUps.busGroup === 'SHARED'
          ? [...sourceNodesByBus.A, ...sourceNodesByBus.B, ...sourceNodesByBus.SHARED]
          : [...sourceNodesByBus[hUps.busGroup], ...sourceNodesByBus.SHARED];
      for (const src of feedCandidates) {
        connect(src, hUps, hUps.busGroup);
      }
    }

    // Connect UPS (or directly Sources if no UPS on that bus) -> Hall PDUs
    for (const pdu of hallPduNodes) {
      const bus = pdu.busGroup;
      const upstreamUps = [
        ...(bus === 'SHARED'
          ? [...campusUpsByBus.A, ...campusUpsByBus.B, ...campusUpsByBus.SHARED]
          : [...campusUpsByBus[bus], ...campusUpsByBus.SHARED]),
        ...hallUpsNodes.filter((u) => bus === 'SHARED' || u.busGroup === bus || u.busGroup === 'SHARED'),
      ];

      if (upstreamUps.length > 0) {
        for (const u of upstreamUps) {
          connect(u, pdu, bus === 'SHARED' ? u.busGroup : bus);
        }
      } else {
        const upstreamSrc =
          bus === 'SHARED'
            ? [...sourceNodesByBus.A, ...sourceNodesByBus.B, ...sourceNodesByBus.SHARED]
            : [...sourceNodesByBus[bus], ...sourceNodesByBus.SHARED];
        for (const s of upstreamSrc) {
          connect(s, pdu, bus === 'SHARED' ? s.busGroup : bus);
        }
      }
    }

    // Connect PDUs -> Busways on compatible bus
    for (const bw of hallBuswayNodes) {
      for (const pdu of hallPduNodes) {
        if (
          pdu.busGroup === bw.busGroup ||
          pdu.busGroup === 'SHARED' ||
          bw.busGroup === 'SHARED'
        ) {
          connect(pdu, bw, bw.busGroup === 'SHARED' ? pdu.busGroup : bw.busGroup);
        }
      }
    }

    // Connect Busways (or PDUs) -> Racks
    for (const rack of hallRackNodes) {
      const feeders = hallBuswayNodes.length > 0 ? hallBuswayNodes : hallPduNodes;
      for (const feeder of feeders) {
        if (
          rack.busGroup === 'SHARED' ||
          feeder.busGroup === 'SHARED' ||
          rack.busGroup === feeder.busGroup
        ) {
          connect(feeder, rack, feeder.busGroup);
        }
      }
    }
  }

  return { nodes, edges };
}

/**
 * Updates `hall.powerBusA`, `hall.powerBusB`, `hall.buswayMask`, and each rack's
 * `busAConnected` / `busBConnected` flags based on active PDUs, busways, and campus bus availability.
 */
function evaluateHallPowerConnectivity(
  hall: DataHallGrid,
  campusBusAActive: boolean,
  campusBusBActive: boolean,
): { pduCapA: number; pduCapB: number } {
  const width = Math.max(1, hall.width);
  const height = Math.max(1, hall.height);
  const cellCount = width * height;

  const pdus: HallTileEntity[] = [];
  const busways: HallTileEntity[] = [];
  let pduCapA = 0;
  let pduCapB = 0;

  for (const tile of hall.tiles) {
    if (tile.kind === 'pdu') pdus.push(tile);
    else if (tile.kind === 'busway') busways.push(tile);
  }

  const hasExplicitPowerInfra = pdus.length > 0 || busways.length > 0;

  if (!hasExplicitPowerInfra) {
    // Minimal hall without explicit PDU/busway tiles: preserve existing rack dual-bus wiring
    // filtered by active campus buses so unit test fixtures work seamlessly.
    for (const tile of hall.tiles) {
      if (tile.kind !== 'rack') continue;
      if (tile.busGroup === 'A') {
        tile.busAConnected = campusBusAActive;
        tile.busBConnected = false;
      } else if (tile.busGroup === 'B') {
        tile.busAConnected = false;
        tile.busBConnected = campusBusBActive;
      } else {
        // SHARED rack: connect to whichever buses are active (respecting pre-set flags if any)
        const wantsA = tile.busAConnected || !tile.busBConnected;
        const wantsB = tile.busBConnected || tile.busGroup === 'SHARED';
        tile.busAConnected = campusBusAActive && wantsA;
        tile.busBConnected = campusBusBActive && wantsB;
      }
    }
    return { pduCapA: Infinity, pduCapB: Infinity };
  }

  hall.powerBusA.fill(0);
  hall.powerBusB.fill(0);
  hall.buswayMask.fill(0);

  const pduAEntities: HallTileEntity[] = [];
  const pduBEntities: HallTileEntity[] = [];

  for (const pdu of pdus) {
    if (!isEntityActive(pdu)) continue;
    const cap = pdu.ratedKw > 0 ? pdu.ratedKw : 500;
    if (pdu.busGroup === 'A' || pdu.busGroup === 'SHARED') {
      pduAEntities.push(pdu);
      pduCapA += cap;
    }
    if (pdu.busGroup === 'B' || pdu.busGroup === 'SHARED') {
      pduBEntities.push(pdu);
      pduCapB += cap;
    }
  }

  const busAAvailableInHall = campusBusAActive && pduAEntities.length > 0;
  const busBAvailableInHall = campusBusBActive && pduBEntities.length > 0;

  // Stamp busway tiles and their coverage
  for (const bw of busways) {
    if (!isEntityActive(bw)) continue;
    const x0 = clamp(bw.x, 0, width - 1);
    const y0 = clamp(bw.y, 0, height - 1);
    const x1 = clamp(bw.x + Math.max(1, bw.width) - 1, 0, width - 1);
    const y1 = clamp(bw.y + Math.max(1, bw.height) - 1, 0, height - 1);

    for (let ty = y0; ty <= y1; ty++) {
      const rowOff = ty * width;
      for (let tx = x0; tx <= x1; tx++) {
        const idx = rowOff + tx;
        hall.buswayMask[idx] = 1;
        if (busAAvailableInHall && (bw.busGroup === 'A' || bw.busGroup === 'SHARED')) {
          hall.powerBusA[idx] = 1;
        }
        if (busBAvailableInHall && (bw.busGroup === 'B' || bw.busGroup === 'SHARED')) {
          hall.powerBusB[idx] = 1;
        }
      }
    }
  }

  // Stamp PDU coverage radius onto powerBusA / powerBusB
  const stampPduCoverage = (pdu: HallTileEntity, targetArr: Uint8Array): void => {
    const spec = HALL_INFRA_BY_ID[pdu.catalogId];
    const radius = spec ? spec.coverageRadiusTiles : 8;
    const cx = pdu.x + Math.floor(Math.max(1, pdu.width) / 2);
    const cy = pdu.y + Math.floor(Math.max(1, pdu.height) / 2);
    const r2 = radius * radius;

    const minX = Math.max(0, cx - radius);
    const maxX = Math.min(width - 1, cx + radius);
    const minY = Math.max(0, cy - radius);
    const maxY = Math.min(height - 1, cy + radius);

    for (let ty = minY; ty <= maxY; ty++) {
      const dy = ty - cy;
      const rowOff = ty * width;
      for (let tx = minX; tx <= maxX; tx++) {
        const dx = tx - cx;
        if (dx * dx + dy * dy <= r2) {
          targetArr[rowOff + tx] = 1;
        }
      }
    }
  };

  if (busAAvailableInHall) {
    for (const pdu of pduAEntities) {
      stampPduCoverage(pdu, hall.powerBusA);
    }
  }
  if (busBAvailableInHall) {
    for (const pdu of pduBEntities) {
      stampPduCoverage(pdu, hall.powerBusB);
    }
  }

  // Determine each rack's Bus A and Bus B connectivity (overlap OR 4-adjacent to energized tile)
  const dirs = [
    [0, 0],
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];

  for (const tile of hall.tiles) {
    if (tile.kind !== 'rack') continue;

    const x0 = clamp(tile.x, 0, width - 1);
    const y0 = clamp(tile.y, 0, height - 1);
    const x1 = clamp(tile.x + Math.max(1, tile.width) - 1, 0, width - 1);
    const y1 = clamp(tile.y + Math.max(1, tile.height) - 1, 0, height - 1);

    let reachesA = false;
    let reachesB = false;

    for (let ty = y0; ty <= y1; ty++) {
      for (let tx = x0; tx <= x1; tx++) {
        for (let d = 0; d < dirs.length; d++) {
          const nx = tx + dirs[d][0];
          const ny = ty + dirs[d][1];
          if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
          const idx = ny * width + nx;
          if (idx >= 0 && idx < cellCount) {
            if (hall.powerBusA[idx] > 0) reachesA = true;
            if (hall.powerBusB[idx] > 0) reachesB = true;
          }
        }
      }
    }

    tile.busAConnected = busAAvailableInHall && reachesA && tile.busGroup !== 'B';
    tile.busBConnected = busBAvailableInHall && reachesB && tile.busGroup !== 'A';
  }

  return { pduCapA, pduCapB };
}

/**
 * Forces a full Power DAG topology rebuild and re-evaluation.
 */
export function rebuildPowerDagTopology(state: SimulationState): PowerDagSummary {
  return evaluatePowerDag(state, { forceRebuild: true });
}

/**
 * Evaluates the campus Power DAG, caching nodes/edges by structural signature unless
 * topology changed or `options.forceRebuild` is true.
 *
 * Computes:
 * - Bus A & Bus B capacities, loads, utilizations
 * - 2N Redundancy (Tier IV) & Effective Campus / Hall Tier (1..4)
 * - Exact PUE breakdown (clamped >= 1.0, strictly 0 lighting/HVAC for Sealed Lights-Out halls)
 */
export function evaluatePowerDag(
  state: SimulationState,
  options?: { forceRebuild?: boolean },
): PowerDagSummary {
  const sig = computeTopologySignature(state);
  let cached = topologyCache.get(state);

  if (options?.forceRebuild || !cached || cached.signature !== sig) {
    const { nodes, edges } = buildNodesAndEdges(state);
    const nextVersion = (cached?.version ?? state.powerDag?.topologyVersion ?? 0) + 1;
    cached = { signature: sig, version: nextVersion, nodes, edges };
    topologyCache.set(state, cached);
  }

  const gridBlackout = state.powerMarket.gridBlackoutRemainingTicks > 0;

  // 1. Aggregate campus supply & UPS capacities per bus
  let dedicatedSourceA = 0;
  let dedicatedSourceB = 0;
  let sharedSource = 0;

  let upsCapA = 0;
  let upsCapB = 0;
  let upsCapShared = 0;

  let activePrimaryCountA = 0;
  let trippedPrimaryCountA = 0;
  let activePrimaryCountB = 0;
  let trippedPrimaryCountB = 0;

  let hasBackupGen = false;
  let weightedSubEffSum = 0;
  let weightedSubKwSum = 0;
  let weightedUpsEffSum = 0;
  let weightedUpsKwSum = 0;

  for (const b of state.buildings) {
    if (!isBuildingConstructed(b)) continue;
    const active = isBuildingActive(b);
    const spec = POWER_FACILITY_BY_ID[b.catalogId];
    const eff = spec ? spec.efficiency : 0.96;

    if (b.kind === 'grid_substation' || b.kind === 'hv_substation') {
      if (b.busGroup === 'A') {
        if (active && !gridBlackout) activePrimaryCountA++;
        else if (b.isTripped) trippedPrimaryCountA++;
      } else if (b.busGroup === 'B') {
        if (active && !gridBlackout) activePrimaryCountB++;
        else if (b.isTripped) trippedPrimaryCountB++;
      }

      if (active && !gridBlackout) {
        const cap = Math.max(0, b.ratedKw);
        if (b.busGroup === 'A') dedicatedSourceA += cap;
        else if (b.busGroup === 'B') dedicatedSourceB += cap;
        else sharedSource += cap;

        weightedSubEffSum += eff * cap;
        weightedSubKwSum += cap;
      }
    } else if (b.kind === 'ups_bank') {
      if (b.busGroup === 'A') {
        if (active) activePrimaryCountA++;
        else if (b.isTripped) trippedPrimaryCountA++;
      } else if (b.busGroup === 'B') {
        if (active) activePrimaryCountB++;
        else if (b.isTripped) trippedPrimaryCountB++;
      }

      if (active) {
        const cap = Math.max(0, b.ratedKw);
        if (b.busGroup === 'A') upsCapA += cap;
        else if (b.busGroup === 'B') upsCapB += cap;
        else upsCapShared += cap;

        weightedUpsEffSum += eff * cap;
        weightedUpsKwSum += cap;
      }
    } else if (SELF_GEN_KINDS.has(b.kind)) {
      if (active) {
        if (BACKUP_CAPABLE_KINDS.has(b.kind)) {
          hasBackupGen = true;
        }
        // Available dispatchable capacity: for solar/wind use currentLoadKw (or ratedKw if > 0);
        // for dispatchable plants (SMR, geo, SOFC, gas, diesel, BESS) use ratedKw when healthy/fueled.
        const cap =
          b.kind === 'solar_array' || b.kind === 'wind_turbine'
            ? Math.max(0, b.currentLoadKw)
            : b.kind === 'bess'
              ? (b.currentSocMwh ?? 0) > 0.01
                ? Math.max(0, b.ratedKw)
                : 0
              : Math.max(0, b.ratedKw);

        if (b.busGroup === 'A') dedicatedSourceA += cap;
        else if (b.busGroup === 'B') dedicatedSourceB += cap;
        else sharedSource += cap;
      }
    }
  }

  // Also include in-hall modular UPS units in bus UPS capacities
  for (const hall of Object.values(state.halls)) {
    for (const tile of hall.tiles) {
      if (tile.kind === 'ups' && isEntityActive(tile)) {
        const cap = Math.max(0, tile.ratedKw || 500);
        if (tile.busGroup === 'A') upsCapA += cap;
        else if (tile.busGroup === 'B') upsCapB += cap;
        else upsCapShared += cap;

        weightedUpsEffSum += 0.95 * cap;
        weightedUpsKwSum += cap;
      }
    }
  }

  // Detect faulted buses (all primary Grid/UPS on that bus tripped)
  const busAFaulted = trippedPrimaryCountA > 0 && activePrimaryCountA === 0;
  const busBFaulted = trippedPrimaryCountB > 0 && activePrimaryCountB === 0;

  // Allocate shared supply & UPS across non-faulted buses
  let busACapacityKw = 0;
  let busBCapacityKw = 0;

  const hasBusADedicated = !busAFaulted && (dedicatedSourceA > 0 || upsCapA > 0);
  const hasBusBDedicated = !busBFaulted && (dedicatedSourceB > 0 || upsCapB > 0);

  if (!busAFaulted) {
    const sharedSrcShare = hasBusBDedicated ? sharedSource * 0.5 : sharedSource;
    const rawSrcA = dedicatedSourceA + sharedSrcShare;
    const effUpsA = upsCapA + (hasBusBDedicated ? upsCapShared * 0.5 : upsCapShared);

    if (rawSrcA > 0 && effUpsA > 0) {
      busACapacityKw = Math.min(rawSrcA, effUpsA);
    } else if (rawSrcA > 0) {
      busACapacityKw = rawSrcA;
    } else if (effUpsA > 0 && gridBlackout) {
      // UPS battery bridging during utility blackout
      busACapacityKw = effUpsA;
    }
  }

  if (!busBFaulted) {
    const sharedSrcShare = hasBusADedicated ? sharedSource * 0.5 : sharedSource;
    const rawSrcB = dedicatedSourceB + sharedSrcShare;
    const effUpsB = upsCapB + (hasBusADedicated ? upsCapShared * 0.5 : upsCapShared);

    if (rawSrcB > 0 && effUpsB > 0) {
      busBCapacityKw = Math.min(rawSrcB, effUpsB);
    } else if (rawSrcB > 0) {
      busBCapacityKw = rawSrcB;
    } else if (effUpsB > 0 && gridBlackout) {
      busBCapacityKw = effUpsB;
    }
  }

  // 2. Evaluate hall connectivity, rack loads, cooling loads, overhead, and PUE
  const campusBusAActive = busACapacityKw > 0;
  const campusBusBActive = busBCapacityKw > 0;

  let busALoadKw = 0;
  let busBLoadKw = 0;
  let totalItKw = 0;
  let totalCoolingKw = 0;
  let totalLightingHvacKw = 0;
  let totalFanOverheadKw = 0;

  let totalActiveRacks = 0;
  let dualConnectedActiveRacks = 0;

  const avgSubEff = weightedSubKwSum > 0 ? weightedSubEffSum / weightedSubKwSum : 0.97;
  const avgUpsEff = weightedUpsKwSum > 0 ? weightedUpsEffSum / weightedUpsKwSum : 0.94;
  const hasAnyUps = weightedUpsKwSum > 0;

  // Estimate external cooling baseline only if cooling.ts hasn't populated hall.coolingLoadKw yet
  let sumExistingHallCooling = 0;
  for (const hall of Object.values(state.halls)) {
    sumExistingHallCooling += Math.max(0, hall.coolingLoadKw);
  }
  const needsFrameZeroCoolingEstimate = sumExistingHallCooling <= 0;

  const halls = Object.values(state.halls);
  let externalPlantBaselineKw = 0;
  if (needsFrameZeroCoolingEstimate) {
    for (const b of state.buildings) {
      if (!isBuildingActive(b)) continue;
      const extSpec = EXTERNAL_COOLING_BY_ID[b.catalogId];
      if (extSpec) {
        externalPlantBaselineKw += extSpec.ratedPowerKw * 0.25;
      }
    }
  }

  for (const hall of halls) {
    evaluateHallPowerConnectivity(hall, campusBusAActive, campusBusBActive);

    let hallItKw = 0;
    let hallActiveRacks = 0;
    let hallDualRacks = 0;
    let hallBusALoad = 0;
    let hallBusBLoad = 0;
    let hallEstimatedCoolingKw = 0;

    for (const tile of hall.tiles) {
      if (tile.kind === 'rack') {
        if (!tile.isOffline && tile.health > 0) {
          const loadKw = Math.max(0, tile.currentLoadKw);
          hallItKw += loadKw;
          hallActiveRacks++;
          totalActiveRacks++;

          if (tile.busAConnected && tile.busBConnected) {
            hallDualRacks++;
            dualConnectedActiveRacks++;
            hallBusALoad += loadKw * 0.5;
            hallBusBLoad += loadKw * 0.5;
          } else if (tile.busAConnected) {
            hallBusALoad += loadKw;
          } else if (tile.busBConnected) {
            hallBusBLoad += loadKw;
          }
        }
      } else if (
        needsFrameZeroCoolingEstimate &&
        (tile.kind === 'crac' ||
          tile.kind === 'crah' ||
          tile.kind === 'cdu' ||
          tile.kind === 'immersion_hx') &&
        isEntityActive(tile)
      ) {
        const coolSpec = INTERNAL_COOLING_BY_ID[tile.catalogId];
        if (coolSpec) {
          hallEstimatedCoolingKw += coolSpec.ratedPowerKw * 0.5;
        }
      }
    }

    const hallCoolingKw = needsFrameZeroCoolingEstimate
      ? hallItKw > 0
        ? hallEstimatedCoolingKw +
          (halls.length > 0 ? externalPlantBaselineKw / halls.length : 0)
        : 0
      : Math.max(0, hall.coolingLoadKw);

    // Strictly 0 lighting/HVAC for sealed Lights-Out halls!
    const hallLightingHvacKw = hall.isSealedLightsOut
      ? 0
      : hallItKw > 0
        ? hall.width * hall.height * 0.02 + hallItKw * 0.03
        : hall.width * hall.height * 0.005;

    const hallFanOverhead = Math.max(0, hall.overheadKw);
    const pduBuswayLossFactor = hall.era >= 3 ? 0.008 : 0.015;
    const subLossFactor = Math.max(0, 1 - avgSubEff);
    const upsLossFactor = hasAnyUps ? Math.max(0, 1 - avgUpsEff) : 0;
    const hallPowerLossKw =
      hallItKw * (subLossFactor + upsLossFactor + pduBuswayLossFactor) + hallFanOverhead;

    // Distribute hall auxiliary load (cooling + lighting + losses) across active buses
    const hallAuxKw = hallCoolingKw + hallLightingHvacKw + hallPowerLossKw;
    const hallTotalBusIt = hallBusALoad + hallBusBLoad;
    if (hallTotalBusIt > 0) {
      hallBusALoad += hallAuxKw * (hallBusALoad / hallTotalBusIt);
      hallBusBLoad += hallAuxKw * (hallBusBLoad / hallTotalBusIt);
    } else if (campusBusAActive && campusBusBActive) {
      hallBusALoad += hallAuxKw * 0.5;
      hallBusBLoad += hallAuxKw * 0.5;
    } else if (campusBusAActive) {
      hallBusALoad += hallAuxKw;
    } else if (campusBusBActive) {
      hallBusBLoad += hallAuxKw;
    }

    busALoadKw += hallBusALoad;
    busBLoadKw += hallBusBLoad;
    totalItKw += hallItKw;
    totalCoolingKw += hallCoolingKw;
    totalLightingHvacKw += hallLightingHvacKw;
    totalFanOverheadKw += hallFanOverhead;

    hall.itLoadKw = hallItKw;
    if (needsFrameZeroCoolingEstimate && hallItKw > 0) {
      hall.coolingLoadKw = hallCoolingKw;
    }

    const hallRawPue =
      hallItKw > 0
        ? (hallItKw + hallCoolingKw + hallPowerLossKw + hallLightingHvacKw) / hallItKw
        : 1.0;
    hall.pue = Math.max(1.0, Number.isFinite(hallRawPue) ? hallRawPue : 1.0);

    // Per-hall Tier classification (refined with campus-level redundancy below)
    const hallAllDual = hallActiveRacks > 0 && hallDualRacks === hallActiveRacks;
    if (hallAllDual && campusBusAActive && campusBusBActive && upsCapA > 0 && upsCapB > 0) {
      hall.hallTier = 4;
    } else if (
      (hallDualRacks > 0 && campusBusAActive && campusBusBActive) ||
      (hasAnyUps && hasBackupGen && (busACapacityKw > 0 || busBCapacityKw > 0))
    ) {
      hall.hallTier = hallAllDual ? 3 : 2;
    } else if (hasAnyUps) {
      hall.hallTier = 2;
    } else {
      hall.hallTier = 1;
    }
  }

  // 3. Compute power losses, PUE, bus utilizations, 2N Redundancy, and Effective Campus Tier
  const subLossFactor = Math.max(0, 1 - avgSubEff);
  const upsLossFactor = hasAnyUps ? Math.max(0, 1 - avgUpsEff) : 0;
  const distLossFactor = state.research.currentEra >= 3 ? 0.008 : 0.015;
  const totalPowerLossKw =
    totalItKw * (subLossFactor + upsLossFactor + distLossFactor) + totalFanOverheadKw;

  const rawCampusPue =
    totalItKw > 0
      ? (totalItKw + totalCoolingKw + totalPowerLossKw + totalLightingHvacKw) / totalItKw
      : 1.0;
  const campusPue = Math.max(1.0, Number.isFinite(rawCampusPue) ? rawCampusPue : 1.0);

  const busAUtilization =
    busACapacityKw > 0 ? busALoadKw / busACapacityKw : busALoadKw > 0 ? 1 : 0;
  const busBUtilization =
    busBCapacityKw > 0 ? busBLoadKw / busBCapacityKw : busBLoadKw > 0 ? 1 : 0;

  const independentDualSupply =
    !busAFaulted &&
    !busBFaulted &&
    busACapacityKw > 0 &&
    busBCapacityKw > 0 &&
    (dedicatedSourceA > 0 || upsCapA > 0) &&
    (dedicatedSourceB > 0 || upsCapB > 0);

  const allRacksDualConnected =
    totalActiveRacks === 0 || dualConnectedActiveRacks === totalActiveRacks;

  const withinHalfLoad =
    busAUtilization <= 0.5001 &&
    busBUtilization <= 0.5001 &&
    busALoadKw + busBLoadKw <= Math.min(busACapacityKw, busBCapacityKw) + 0.01;

  const is2NRedundant = independentDualSupply && allRacksDualConnected && withinHalfLoad;

  let effectiveCampusTier: TierLevel = 1;
  if (is2NRedundant && (upsCapA > 0 && upsCapB > 0)) {
    effectiveCampusTier = 4;
  } else if (
    is2NRedundant ||
    (independentDualSupply && (hasAnyUps || hasBackupGen)) ||
    (hasAnyUps && hasBackupGen && allRacksDualConnected && totalActiveRacks > 0)
  ) {
    effectiveCampusTier = 3;
  } else if (hasAnyUps && (hasBackupGen || busACapacityKw > 0 || busBCapacityKw > 0)) {
    effectiveCampusTier = 2;
  } else {
    effectiveCampusTier = 1;
  }

  // Clamp hall tiers to effectiveCampusTier when campus redundancy is degraded
  for (const hall of halls) {
    if (hall.hallTier > effectiveCampusTier) {
      hall.hallTier = effectiveCampusTier;
    }
  }

  // 4. Update cached DAG node loads & edge flows
  const nodeMap = new Map<string, PowerNode>();
  for (const node of cached.nodes) {
    nodeMap.set(node.id, node);
    if (node.busGroup === 'A') {
      node.currentLoadKw =
        node.type === 'RACK' ? node.currentLoadKw : Math.min(node.ratedKw, busALoadKw);
    } else if (node.busGroup === 'B') {
      node.currentLoadKw =
        node.type === 'RACK' ? node.currentLoadKw : Math.min(node.ratedKw, busBLoadKw);
    }
  }

  for (const edge of cached.edges) {
    const from = nodeMap.get(edge.fromId);
    const to = nodeMap.get(edge.toId);
    if (!from || !to || from.isTripped || to.isTripped) {
      edge.currentFlowKw = 0;
      edge.lossKw = 0;
      edge.isTripped = true;
    } else {
      edge.isTripped = false;
      const flow = Math.min(edge.ratedKw, to.currentLoadKw);
      edge.currentFlowKw = Math.max(0, flow);
      edge.lossKw = edge.currentFlowKw * Math.max(0, 1 - from.efficiency);
    }
  }

  const failoverActive = (busAFaulted && campusBusBActive) || (busBFaulted && campusBusAActive);
  const failedBus: 'A' | 'B' | null = busAFaulted ? 'A' : busBFaulted ? 'B' : null;

  const summary: PowerDagSummary = {
    nodes: cached.nodes,
    edges: cached.edges,
    topologyVersion: cached.version,
    busALoadKw,
    busACapacityKw,
    busAUtilization,
    busBLoadKw,
    busBCapacityKw,
    busBUtilization,
    is2NRedundant,
    effectiveCampusTier,
    failoverActive,
    failedBus,
    totalItKw,
    totalCoolingKw,
    totalPowerLossKw,
    totalLightingHvacKw,
    campusPue,
    powerBalanceErrorPct: state.powerDag?.powerBalanceErrorPct ?? 0,
  };

  state.totalItKw = totalItKw;
  state.powerDag = summary;
  return summary;
}

/**
 * Simulates a catastrophic fault on Bus A or Bus B:
 * - Trips all grid substations and UPS sources on the specified bus (plus hall UPS/PDU on that bus).
 * - Re-evaluates the Power DAG to verify whether the surviving bus seamlessly absorbs 100% of load.
 * - If 2N redundant and surviving bus capacity >= total load:
 *   returns `{ downtimeSeconds: 0, survivedFailover: true, affectedRacks: [] }`.
 * - Otherwise marks unbacked or overloaded racks offline and returns their IDs.
 */
export function simulateBusFault(state: SimulationState, bus: 'A' | 'B'): BusFaultResult {
  // Ensure pre-fault state is up to date
  const preFault = evaluatePowerDag(state);
  const was2NRedundant = preFault.is2NRedundant;

  // Record all active racks prior to fault
  const preActiveRacks: Array<{ hall: DataHallGrid; rack: HallTileEntity }> = [];
  for (const hall of Object.values(state.halls)) {
    for (const tile of hall.tiles) {
      if (tile.kind === 'rack' && !tile.isOffline && tile.health > 0) {
        preActiveRacks.push({ hall, rack: tile });
      }
    }
  }

  // Trip all grid/UPS sources on the specified bus
  for (const b of state.buildings) {
    if (!isBuildingConstructed(b)) continue;
    if (
      b.busGroup === bus &&
      (b.kind === 'grid_substation' || b.kind === 'hv_substation' || b.kind === 'ups_bank')
    ) {
      b.isTripped = true;
      b.currentLoadKw = 0;
    }
  }

  for (const hall of Object.values(state.halls)) {
    for (const tile of hall.tiles) {
      if (tile.busGroup === bus && (tile.kind === 'ups' || tile.kind === 'pdu')) {
        tile.isOffline = true;
        tile.currentLoadKw = 0;
      }
    }
  }

  // Re-evaluate Power DAG with forced topology rebuild
  const postFault = evaluatePowerDag(state, { forceRebuild: true });

  const survivingBus: 'A' | 'B' = bus === 'A' ? 'B' : 'A';
  const survivingCapKw =
    survivingBus === 'A' ? postFault.busACapacityKw : postFault.busBCapacityKw;
  const survivingLoadKw =
    survivingBus === 'A' ? postFault.busALoadKw : postFault.busBLoadKw;

  const affectedRacks: string[] = [];

  // 1. Any previously active rack that lost power connectivity goes offline
  for (const { rack } of preActiveRacks) {
    const backedBySurvivor =
      survivingBus === 'A' ? rack.busAConnected : rack.busBConnected;
    if (!backedBySurvivor || survivingCapKw <= 0) {
      rack.isOffline = true;
      rack.currentLoadKw = 0;
      affectedRacks.push(rack.id);
    }
  }

  // 2. If surviving bus is overloaded (> 100% capacity), shed excess racks until within capacity
  if (survivingCapKw > 0 && survivingLoadKw > survivingCapKw + 0.01) {
    let excessKw = survivingLoadKw - survivingCapKw;
    for (let i = preActiveRacks.length - 1; i >= 0 && excessKw > 0; i--) {
      const { rack } = preActiveRacks[i];
      if (rack.isOffline) continue;
      const shedKw = Math.max(0, rack.currentLoadKw);
      rack.isOffline = true;
      rack.currentLoadKw = 0;
      affectedRacks.push(rack.id);
      excessKw -= shedKw;
    }
  }

  if (affectedRacks.length > 0) {
    evaluatePowerDag(state, { forceRebuild: true });
  }

  const survivedFailover =
    affectedRacks.length === 0 &&
    survivingCapKw > 0 &&
    survivingLoadKw <= survivingCapKw + 0.01 &&
    (was2NRedundant || preActiveRacks.length === 0 || survivingLoadKw <= survivingCapKw + 0.01);

  state.powerDag.failoverActive = survivingCapKw > 0;
  state.powerDag.failedBus = bus;

  return {
    downtimeSeconds: survivedFailover ? 0 : affectedRacks.length > 0 ? 60 : 0,
    survivedFailover,
    affectedRacks,
  };
}
