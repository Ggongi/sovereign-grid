import {
  CAMPUS_SUPPORT_BY_ID,
  EXTERNAL_COOLING_BY_ID,
  HALL_INFRA_BY_ID,
  INTERNAL_COOLING_BY_ID,
  POWER_FACILITY_BY_ID,
  RACK_CATALOG_BY_ID,
  ROBOT_CATALOG,
  STAFF_ROLE_CATALOG,
  TECH_TREE_BY_ID,
} from '../catalog';
import {
  generateContractOffers,
  stepContractsFastTick,
  stepFinanceMacroTick,
  stepFinanceSlowTick,
  stepHardwareDegradationSlowTick,
  stepPowerMarketMediumTick,
  stepWeather,
} from '../economy';
import {
  evaluateCampusNoise,
  evaluateNetwork,
  evaluatePowerDag,
  stepCoolingAndWater,
  stepHallThermal,
} from '../physics';
import {
  ContainmentBit,
  type BusGroup,
  type CampusBuilding,
  type CreditRating,
  type DataContract,
  type DataHallGrid,
  type HallTileEntity,
  type LoanRecord,
  type RobotUnit,
  type SimAction,
  type SimulationState,
  type StaffMember,
} from '../types';
import { stepAgentsFastTick, updateAutonomyMetrics } from './agents';
import { evaluateAiPolicies } from './aiPolicy';
import { stepCertificationSlowTick } from './certification';
import { createDataHallGrid } from './initialState';
import { stepRegulationSlowTick, submitSmrLicenseStage } from './regulation';
import { advanceSeed } from './rng';
import { deserializeSimulationState } from './serializer';
import {
  canStartResearch,
  resolveIncidentChoice,
  stepDynamicEventsMediumTick,
  stepResearchSlowTick,
} from './techAndEvents';

// ============================================================================
// Per-State Ephemeral Runtime Accumulators (WeakMap keeps SimulationState pure)
// ============================================================================

interface RuntimeTrackers {
  mediumSimSecAccum: number;
  dailyGridImportKwh: number;
  dailyHumanInterventions: number;
  dailyCarbonTons: number;
  dailyNoiseViolating: boolean;
  lastCoolingRatios: Record<string, number>;
}

const runtimeMap = new WeakMap<SimulationState, RuntimeTrackers>();

function getTrackers(state: SimulationState): RuntimeTrackers {
  let t = runtimeMap.get(state);
  if (!t) {
    t = {
      mediumSimSecAccum: 0,
      dailyGridImportKwh: 0,
      dailyHumanInterventions: 0,
      dailyCarbonTons: 0,
      dailyNoiseViolating: false,
      lastCoolingRatios: {},
    };
    runtimeMap.set(state, t);
  }
  return t;
}

const STAFF_NAME_POOL = [
  '김도윤',
  '이서준',
  '박하윤',
  '최지우',
  '정시우',
  '강서아',
  '조예준',
  '윤지호',
  '장하은',
  '임수아',
  '한유준',
  '오지민',
];

const CREDIT_INTEREST_RATES: Record<CreditRating, number> = {
  AAA: 0.045,
  AA: 0.055,
  A: 0.065,
  BBB: 0.08,
  BB: 0.1,
  B: 0.13,
  CCC: 0.18,
};

function hasTech(state: SimulationState, techId: string | null): boolean {
  if (!techId) return true;
  return state.research.unlockedTechIds.includes(techId);
}

function isFloorLayerKind(kind: HallTileEntity['kind']): boolean {
  return (
    kind !== 'busway' &&
    kind !== 'coolant_pipe' &&
    kind !== 'sensor' &&
    kind !== 'fire_suppression'
  );
}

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

function applyHallBusMasks(hall: DataHallGrid, entity: HallTileEntity, add: boolean): void {
  const val = add ? 1 : 0;
  for (let dy = 0; dy < entity.height; dy++) {
    for (let dx = 0; dx < entity.width; dx++) {
      const tx = entity.x + dx;
      const ty = entity.y + dy;
      if (tx < 0 || tx >= hall.width || ty < 0 || ty >= hall.height) continue;
      const idx = ty * hall.width + tx;
      if (entity.kind === 'busway') {
        hall.buswayMask[idx] = val;
        if (entity.busGroup === 'A' || entity.busGroup === 'SHARED') hall.powerBusA[idx] = val;
        if (entity.busGroup === 'B' || entity.busGroup === 'SHARED') hall.powerBusB[idx] = val;
      } else if (entity.kind === 'pdu' || entity.kind === 'ups') {
        if (entity.busGroup === 'A' || entity.busGroup === 'SHARED') hall.powerBusA[idx] = val;
        if (entity.busGroup === 'B' || entity.busGroup === 'SHARED') hall.powerBusB[idx] = val;
      } else if (entity.kind === 'containment_door') {
        hall.containmentMask[idx] = add
          ? ContainmentBit.NORTH | ContainmentBit.EAST | ContainmentBit.SOUTH | ContainmentBit.WEST
          : 0;
      }
    }
  }
}

function syncRackBusFlags(hall: DataHallGrid): void {
  for (const t of hall.tiles) {
    if (t.kind !== 'rack') continue;
    const idx = t.y * hall.width + t.x;
    if (idx < 0 || idx >= hall.powerBusA.length) continue;
    const onA = hall.powerBusA[idx] === 1 || t.busGroup === 'A' || t.busGroup === 'SHARED';
    const onB = hall.powerBusB[idx] === 1 || t.busGroup === 'B' || t.busGroup === 'SHARED';
    t.busAConnected = onA;
    t.busBConnected = onB;
  }
}

// ============================================================================
// Player Command Dispatcher (All 34 SimAction Variants)
// ============================================================================

export function dispatchAction(
  state: SimulationState,
  action: SimAction,
): { ok: boolean; error?: string } {
  switch (action.type) {
    case 'PLACE_CAMPUS_BUILDING': {
      const powerSpec = POWER_FACILITY_BY_ID[action.catalogId];
      const coolSpec = EXTERNAL_COOLING_BY_ID[action.catalogId];
      const supportSpec = CAMPUS_SUPPORT_BY_ID[action.catalogId];

      const spec = powerSpec ?? coolSpec ?? supportSpec;
      if (!spec) {
        return { ok: false, error: `알 수 없는 건물 카탈로그 ID입니다: ${action.catalogId}` };
      }

      if (!hasTech(state, spec.requiresTechId)) {
        const tech = spec.requiresTechId ? TECH_TREE_BY_ID[spec.requiresTechId] : null;
        return {
          ok: false,
          error: `선행 기술이 필요합니다: ${tech ? tech.nameKo : spec.requiresTechId}`,
        };
      }

      if (coolSpec?.coastalOnly && !state.site.seawaterAvailable) {
        return { ok: false, error: '해수 열교환 플랜트는 해안 입지에서만 건설할 수 있습니다.' };
      }
      if (powerSpec?.geothermalOnly && !state.site.geothermalAvailable) {
        return { ok: false, error: '지열 발전소는 지열 잠재 입지(한랭지/사막)에서만 건설 가능합니다.' };
      }
      if (powerSpec?.requiresSmrLicense && !state.regulation.smrLicensed) {
        return { ok: false, error: 'SMR 건설에는 3단계 원자력 안전 인허가 승인이 필요합니다.' };
      }

      const buildingKind = powerSpec
        ? powerSpec.buildingKind
        : coolSpec
          ? coolSpec.kind
          : supportSpec.buildingKind;

      if (
        (buildingKind === 'grid_substation' || buildingKind === 'hv_substation') &&
        state.regulation.expansionFrozenDays > 0
      ) {
        return {
          ok: false,
          error: `소음 민원 행정 처분으로 변전소 증설이 ${state.regulation.expansionFrozenDays}일간 동결되었습니다.`,
        };
      }

      const { x, y } = action;
      const { width, height } = spec;
      if (x < 0 || y < 0 || x + width > state.campusWidth || y + height > state.campusHeight) {
        return { ok: false, error: '캠퍼스 부지 경계를 벗어났습니다.' };
      }

      for (const b of state.buildings) {
        if (rectsOverlap(x, y, width, height, b.x, b.y, b.width, b.height)) {
          return { ok: false, error: `기존 건물(${b.name})과 영역이 겹칩니다.` };
        }
      }

      const cost = Math.round(spec.capexUsd * state.site.constructionCostMultiplier);
      if (state.finance.cashUsd < cost) {
        return { ok: false, error: `자금이 부족합니다. (필요: $${cost.toLocaleString()})` };
      }

      state.finance.cashUsd -= cost;
      const buildingId = `bldg_${buildingKind}_${state.fastTickCount}_${state.buildings.length + 1}`;
      const busGroup: BusGroup = action.busGroup ?? (powerSpec ? 'A' : 'SHARED');

      let linkedHallId: string | undefined;
      if (buildingKind === 'data_hall' && supportSpec) {
        const hallNum = Object.keys(state.halls).length + 1;
        linkedHallId = `hall-${hallNum}`;
        const hallName = action.name ?? `Data Hall ${String.fromCharCode(64 + hallNum)}`;
        state.halls[linkedHallId] = createDataHallGrid(
          linkedHallId,
          hallName,
          buildingId,
          supportSpec.era,
          supportSpec.hallGridWidth ?? 20,
          supportSpec.hallGridHeight ?? 20,
          state.weather.dryBulbC,
        );
      }

      const newBuilding: CampusBuilding = {
        id: buildingId,
        kind: buildingKind,
        catalogId: spec.id,
        name: action.name ?? spec.nameKo,
        x,
        y,
        width,
        height,
        ratedKw: powerSpec ? powerSpec.ratedKw : coolSpec ? coolSpec.heatRejectionKw : 0,
        currentLoadKw: 0,
        health: 100,
        ageDays: 0,
        autonomyLevel: 1,
        busGroup,
        isTripped: false,
        isOffline: false,
        isOnFire: false,
        fuelStock: powerSpec?.fuelType === 'diesel' ? 1000 : 0,
        fuelCapacity: powerSpec?.fuelType === 'diesel' ? 1000 : 0,
        constructionRemainingDays: powerSpec
          ? powerSpec.constructionDays
          : supportSpec
            ? supportSpec.constructionDays
            : 5,
        noiseDb: powerSpec ? powerSpec.noiseDb : coolSpec ? coolSpec.noiseDb : 42,
        waterUseLPerKwh: powerSpec ? powerSpec.waterUseLPerKwh : coolSpec ? coolSpec.waterUseLPerKwh : 0,
        dustPenalty: 0,
        linkedHallId,
        storageMwh: powerSpec?.storageMwh ? powerSpec.storageMwh : undefined,
        currentSocMwh: powerSpec?.storageMwh
          ? buildingKind === 'ups_bank'
            ? powerSpec.storageMwh
            : powerSpec.storageMwh * 0.5
          : undefined,
      };

      state.buildings.push(newBuilding);
      state.powerDag = evaluatePowerDag(state, { forceRebuild: true });
      state.regulation.noiseBoundaryDb = evaluateCampusNoise(state).boundaryDb;
      updateAutonomyMetrics(state);
      return { ok: true };
    }

    case 'DEMOLISH_CAMPUS_BUILDING': {
      const idx = state.buildings.findIndex((b) => b.id === action.buildingId);
      if (idx === -1) return { ok: false, error: '건물을 찾을 수 없습니다.' };
      const b = state.buildings[idx];

      if (b.linkedHallId && state.halls[b.linkedHallId]) {
        const hall = state.halls[b.linkedHallId];
        const rackIdsInHall = new Set(hall.tiles.filter((t) => t.kind === 'rack').map((t) => t.id));
        const hasBoundContract = state.contracts.some(
          (c) => c.isActive && c.assignedRackIds.some((rid) => rackIdsInHall.has(rid)),
        );
        if (hasBoundContract) {
          return { ok: false, error: '활성 계약이 할당된 데이터홀은 철거할 수 없습니다.' };
        }
        delete state.halls[b.linkedHallId];
      }

      const spec =
        POWER_FACILITY_BY_ID[b.catalogId] ??
        EXTERNAL_COOLING_BY_ID[b.catalogId] ??
        CAMPUS_SUPPORT_BY_ID[b.catalogId];
      if (spec) {
        state.finance.cashUsd += Math.round(spec.capexUsd * 0.35);
      }

      state.buildings.splice(idx, 1);
      state.powerDag = evaluatePowerDag(state, { forceRebuild: true });
      state.regulation.noiseBoundaryDb = evaluateCampusNoise(state).boundaryDb;
      updateAutonomyMetrics(state);
      return { ok: true };
    }

    case 'PLACE_HALL_ENTITY': {
      const hall = state.halls[action.hallId];
      if (!hall) return { ok: false, error: `데이터홀을 찾을 수 없습니다: ${action.hallId}` };

      const rackSpec = action.kind === 'rack' ? RACK_CATALOG_BY_ID[action.catalogId] : undefined;
      const coolSpec = INTERNAL_COOLING_BY_ID[action.catalogId];
      const infraSpec = HALL_INFRA_BY_ID[action.catalogId];

      const spec = rackSpec ?? coolSpec ?? infraSpec;
      if (!spec) {
        return { ok: false, error: `알 수 없는 홀 설비 카탈로그 ID입니다: ${action.catalogId}` };
      }

      if (!hasTech(state, spec.requiresTechId)) {
        const tech = spec.requiresTechId ? TECH_TREE_BY_ID[spec.requiresTechId] : null;
        return {
          ok: false,
          error: `선행 기술이 필요합니다: ${tech ? tech.nameKo : spec.requiresTechId}`,
        };
      }

      if (rackSpec?.requiresLightsOut && !hall.isSealedLightsOut && hall.era < 4) {
        return {
          ok: false,
          error: '2상 액침 200kW 탱크는 4세대 또는 Lights-Out 밀폐 홀에서만 설치할 수 있습니다.',
        };
      }

      const width = 'width' in spec ? spec.width : 1;
      const height = 'height' in spec ? spec.height : 1;
      const { x, y } = action;
      if (x < 0 || y < 0 || x + width > hall.width || y + height > hall.height) {
        return { ok: false, error: '데이터홀 그리드 경계를 벗어났습니다.' };
      }

      const placingFloor = isFloorLayerKind(action.kind);
      for (const existing of hall.tiles) {
        if (!rectsOverlap(x, y, width, height, existing.x, existing.y, existing.width, existing.height)) {
          continue;
        }
        if (placingFloor && isFloorLayerKind(existing.kind)) {
          return { ok: false, error: '이미 다른 설비가 배치된 타일입니다.' };
        }
        if (!placingFloor && existing.kind === action.kind) {
          return { ok: false, error: '동일 레이어에 이미 같은 설비가 설치되어 있습니다.' };
        }
      }

      const isGpuRack =
        rackSpec &&
        (rackSpec.id === 'rack_ai_train_100kw' ||
          rackSpec.id === 'rack_ai_infer_50kw' ||
          rackSpec.id === 'rack_immersion_200kw');
      const cost = Math.round(spec.capexUsd * (isGpuRack ? state.gpuPriceMultiplier : 1));
      if (state.finance.cashUsd < cost) {
        return { ok: false, error: `자금이 부족합니다. (필요: $${cost.toLocaleString()})` };
      }

      state.finance.cashUsd -= cost;
      const busGroup: BusGroup = action.busGroup ?? 'A';
      const tileIdx = y * hall.width + x;

      const entity: HallTileEntity = {
        id: `tile_${action.kind}_${state.fastTickCount}_${hall.tiles.length + 1}`,
        kind: action.kind,
        catalogId: spec.id,
        x,
        y,
        width,
        height,
        rotation: action.rotation ?? 0,
        busGroup,
        health: 100,
        ageDays: 0,
        tempC: hall.airTemp[tileIdx] ?? hall.avgTemp,
        throttledRatio: 0,
        isOffline: false,
        isOnFire: false,
        hasLeak: false,
        ratedKw: rackSpec
          ? rackSpec.itPowerKw
          : coolSpec
            ? coolSpec.coolingCapacityKw
            : infraSpec.ratedKw,
        currentLoadKw: 0,
        busAConnected: hall.powerBusA[tileIdx] === 1 || busGroup === 'A' || busGroup === 'SHARED',
        busBConnected: hall.powerBusB[tileIdx] === 1 || busGroup === 'B' || busGroup === 'SHARED',
        coolantConnected: false,
      };

      hall.tiles.push(entity);
      applyHallBusMasks(hall, entity, true);
      syncRackBusFlags(hall);

      state.powerDag = evaluatePowerDag(state, { forceRebuild: true });
      updateAutonomyMetrics(state);
      return { ok: true };
    }

    case 'DEMOLISH_HALL_ENTITY': {
      const hall = state.halls[action.hallId];
      if (!hall) return { ok: false, error: '데이터홀을 찾을 수 없습니다.' };
      const idx = hall.tiles.findIndex((t) => t.id === action.entityId);
      if (idx === -1) return { ok: false, error: '설비를 찾을 수 없습니다.' };
      const entity = hall.tiles[idx];

      // Detach from any active contract
      if (entity.contractId) {
        const contract = state.contracts.find((c) => c.id === entity.contractId);
        if (contract) {
          contract.assignedRackIds = contract.assignedRackIds.filter((id) => id !== entity.id);
        }
      }

      const spec =
        RACK_CATALOG_BY_ID[entity.catalogId] ??
        INTERNAL_COOLING_BY_ID[entity.catalogId] ??
        HALL_INFRA_BY_ID[entity.catalogId];
      if (spec) {
        state.finance.cashUsd += Math.round(spec.capexUsd * 0.3);
      }

      applyHallBusMasks(hall, entity, false);
      hall.tiles.splice(idx, 1);
      syncRackBusFlags(hall);

      state.powerDag = evaluatePowerDag(state, { forceRebuild: true });
      updateAutonomyMetrics(state);
      return { ok: true };
    }

    case 'TOGGLE_CONTAINMENT_EDGE': {
      const hall = state.halls[action.hallId];
      if (!hall) return { ok: false, error: '데이터홀을 찾을 수 없습니다.' };
      const { x, y, edge } = action;
      if (x < 0 || x >= hall.width || y < 0 || y >= hall.height) {
        return { ok: false, error: '유효하지 않은 타일 좌표입니다.' };
      }

      const idx = y * hall.width + x;
      let bit = 0;
      let oppBit = 0;
      let nx = x;
      let ny = y;

      switch (edge) {
        case 'N':
          bit = ContainmentBit.NORTH;
          oppBit = ContainmentBit.SOUTH;
          ny = y - 1;
          break;
        case 'E':
          bit = ContainmentBit.EAST;
          oppBit = ContainmentBit.WEST;
          nx = x + 1;
          break;
        case 'S':
          bit = ContainmentBit.SOUTH;
          oppBit = ContainmentBit.NORTH;
          ny = y + 1;
          break;
        case 'W':
          bit = ContainmentBit.WEST;
          oppBit = ContainmentBit.EAST;
          nx = x - 1;
          break;
      }

      const enabling = (hall.containmentMask[idx] & bit) === 0;
      if (enabling) {
        hall.containmentMask[idx] |= bit;
        if (nx >= 0 && nx < hall.width && ny >= 0 && ny < hall.height) {
          hall.containmentMask[ny * hall.width + nx] |= oppBit;
        }
      } else {
        hall.containmentMask[idx] &= ~bit;
        if (nx >= 0 && nx < hall.width && ny >= 0 && ny < hall.height) {
          hall.containmentMask[ny * hall.width + nx] &= ~oppBit;
        }
      }
      return { ok: true };
    }

    case 'SIGN_CONTRACT': {
      const offerIdx = state.contractOffers.findIndex((o) => o.id === action.offerId);
      if (offerIdx === -1) return { ok: false, error: '계약 제안이 만료되었거나 존재하지 않습니다.' };
      const offer = state.contractOffers[offerIdx];

      if (state.powerDag.effectiveCampusTier < offer.requiredTier) {
        return {
          ok: false,
          error: `요구 Tier ${offer.requiredTier} 미달 (현재 캠퍼스 Tier ${state.powerDag.effectiveCampusTier})`,
        };
      }

      const net = evaluateNetwork(state);
      if (offer.maxLatencyMs !== null && net.effectiveLatencyMs > offer.maxLatencyMs) {
        return {
          ok: false,
          error: `지연시간 초과 (${net.effectiveLatencyMs.toFixed(1)}ms > 허용 ${offer.maxLatencyMs}ms)`,
        };
      }

      // Gather candidate racks (either explicitly supplied or auto-matched)
      const allRacks: HallTileEntity[] = [];
      for (const hall of Object.values(state.halls)) {
        for (const tile of hall.tiles) {
          if (tile.kind === 'rack' && !tile.contractId) {
            allRacks.push(tile);
          }
        }
      }

      let selectedRacks: HallTileEntity[] = [];
      if (action.assignedRackIds && action.assignedRackIds.length > 0) {
        const wanted = new Set(action.assignedRackIds);
        selectedRacks = allRacks.filter((r) => wanted.has(r.id));
      } else {
        const compatible = allRacks
          .filter((r) => {
            const spec = RACK_CATALOG_BY_ID[r.catalogId];
            return spec && spec.supportedClients.includes(offer.clientType);
          })
          .sort((a, b) => b.ratedKw - a.ratedKw);

        let accumKw = 0;
        for (const r of compatible) {
          selectedRacks.push(r);
          accumKw += r.ratedKw;
          if (accumKw >= offer.contractedItKw) break;
        }
      }

      const assignedCapacityKw = selectedRacks.reduce((sum, r) => sum + r.ratedKw, 0);
      if (assignedCapacityKw < offer.contractedItKw) {
        return {
          ok: false,
          error: `할당 가능한 호환 서버 랙 용량이 부족합니다. (가용 ${assignedCapacityKw}kW / 필요 ${offer.contractedItKw}kW)`,
        };
      }

      const newContract: DataContract = {
        id: `contract_${state.totalElapsedDays}_${state.contracts.length + 1}`,
        clientName: offer.clientName,
        clientType: offer.clientType,
        requiredTier: offer.requiredTier,
        slaTarget: offer.slaTarget,
        maxLatencyMs: offer.maxLatencyMs,
        contractedItKw: offer.contractedItKw,
        requiredDensityKw: offer.requiredDensityKw,
        drCurtailableRatio: offer.drCurtailableRatio,
        requiresRe100: offer.requiresRe100,
        monthlyRevenueUsd: offer.monthlyRevenueUsd,
        durationMonths: offer.durationMonths,
        remainingMonths: offer.durationMonths,
        downtimeSecondsThisMonth: 0,
        currentMonthUptime: 1.0,
        penaltyUsdThisMonth: 0,
        consecutiveBreachMonths: 0,
        assignedRackIds: selectedRacks.map((r) => r.id),
        isActive: true,
      };

      let remainingKw = offer.contractedItKw;
      for (const r of selectedRacks) {
        r.contractId = newContract.id;
        r.currentLoadKw = Math.min(r.ratedKw, Math.max(0, remainingKw));
        remainingKw -= r.currentLoadKw;
      }

      state.contracts.push(newContract);
      state.contractOffers.splice(offerIdx, 1);
      state.powerDag = evaluatePowerDag(state, { forceRebuild: true });
      state.totalItKw = state.powerDag.totalItKw;
      return { ok: true };
    }

    case 'CANCEL_CONTRACT': {
      const idx = state.contracts.findIndex((c) => c.id === action.contractId);
      if (idx === -1) return { ok: false, error: '계약을 찾을 수 없습니다.' };
      const contract = state.contracts[idx];

      if (contract.remainingMonths > 0) {
        state.finance.cashUsd -= contract.monthlyRevenueUsd;
        state.reputation = Math.max(0, state.reputation - 5);
      }

      const assignedSet = new Set(contract.assignedRackIds);
      for (const hall of Object.values(state.halls)) {
        for (const tile of hall.tiles) {
          if (assignedSet.has(tile.id) || tile.contractId === contract.id) {
            tile.contractId = undefined;
            tile.currentLoadKw = 0;
          }
        }
      }

      state.contracts.splice(idx, 1);
      state.powerDag = evaluatePowerDag(state, { forceRebuild: true });
      state.totalItKw = state.powerDag.totalItKw;
      return { ok: true };
    }

    case 'SIGN_PPA': {
      if (!hasTech(state, 'tech_p2_ppa_renewables_bess')) {
        return { ok: false, error: 'PPA 계약은 2시대 전력 거래 기술 해금 후 체결할 수 있습니다.' };
      }
      const idx = state.powerMarket.availablePPAs.findIndex((p) => p.id === action.ppaId);
      if (idx === -1) return { ok: false, error: '해당 PPA 제안을 찾을 수 없습니다.' };
      const [ppa] = state.powerMarket.availablePPAs.splice(idx, 1);
      state.powerMarket.activePPAs.push(ppa);
      return { ok: true };
    }

    case 'CANCEL_PPA': {
      const idx = state.powerMarket.activePPAs.findIndex((p) => p.id === action.ppaId);
      if (idx === -1) return { ok: false, error: '활성 PPA 계약을 찾을 수 없습니다.' };
      const [ppa] = state.powerMarket.activePPAs.splice(idx, 1);
      state.finance.cashUsd -= Math.round(ppa.contractedMw * 25_000);
      return { ok: true };
    }

    case 'SET_BESS_MODE': {
      state.powerMarket.bessMode = action.mode;
      return { ok: true };
    }

    case 'SET_DR_CURTAILMENT': {
      state.powerMarket.drCurtailmentRatio = Math.max(0, Math.min(0.8, action.ratio));
      if (action.autoBid !== undefined) {
        state.powerMarket.drAutoBidEnabled = action.autoBid;
      }
      return { ok: true };
    }

    case 'REQUEST_GRID_EXPANSION': {
      if (state.regulation.expansionFrozenDays > 0) {
        return {
          ok: false,
          error: `확장 허가가 ${state.regulation.expansionFrozenDays}일간 동결되어 있습니다.`,
        };
      }
      if (state.powerMarket.gridExpansionTargetMw !== null) {
        return { ok: false, error: '이미 수전 증설 공사가 진행 중입니다.' };
      }
      if (action.additionalMw <= 0) {
        return { ok: false, error: '증설 용량은 0보다 커야 합니다.' };
      }
      const fee = Math.round(action.additionalMw * 150_000);
      if (state.finance.cashUsd < fee) {
        return { ok: false, error: `수전 증설 부담금이 부족합니다. (필요: $${fee.toLocaleString()})` };
      }
      state.finance.cashUsd -= fee;
      state.powerMarket.gridExpansionTargetMw = state.powerMarket.gridCapacityMw + action.additionalMw;
      state.powerMarket.gridExpansionRemainingDays = state.site.gridExpansionWaitMonths * 30;
      return { ok: true };
    }

    case 'HIRE_STAFF': {
      const spec = STAFF_ROLE_CATALOG[action.role];
      if (!spec) return { ok: false, error: '유효하지 않은 직군입니다.' };
      const hiringBonus = Math.round(spec.monthlySalaryUsd * 0.5);
      if (state.finance.cashUsd < hiringBonus) {
        return { ok: false, error: `채용 비용($${hiringBonus.toLocaleString()})이 부족합니다.` };
      }
      state.finance.cashUsd -= hiringBonus;

      const shift =
        action.shift ??
        (['day', 'swing', 'night'][state.staff.length % 3] as 'day' | 'swing' | 'night');
      const firstHallId = Object.keys(state.halls)[0];
      const inHall = action.role === 'rack_tech' && Boolean(firstHallId);
      const name = `${STAFF_NAME_POOL[state.staff.length % STAFF_NAME_POOL.length]} (${spec.nameKo})`;

      const member: StaffMember = {
        id: `staff_${action.role}_${state.fastTickCount}_${state.staff.length + 1}`,
        name,
        role: action.role,
        skillLevel: 1,
        monthlySalaryUsd: spec.monthlySalaryUsd,
        shift,
        onDuty: true,
        fatigue: 0,
        location: inHall ? 'hall' : 'campus',
        hallId: inHall ? firstHallId : undefined,
        x: 2,
        y: 2,
        path: [],
        state: 'idle',
        assignedWorkOrderId: null,
      };
      state.staff.push(member);
      return { ok: true };
    }

    case 'FIRE_STAFF': {
      const idx = state.staff.findIndex((s) => s.id === action.staffId);
      if (idx === -1) return { ok: false, error: '직원을 찾을 수 없습니다.' };
      const [removed] = state.staff.splice(idx, 1);
      if (removed.assignedWorkOrderId) {
        const wo = state.workOrders.find((w) => w.id === removed.assignedWorkOrderId);
        if (wo) {
          wo.assignedAgentId = null;
          wo.assignedAgentKind = null;
        }
      }
      return { ok: true };
    }

    case 'BUY_ROBOT': {
      const spec = ROBOT_CATALOG[action.robotType];
      if (!spec) return { ok: false, error: '유효하지 않은 로봇 기종입니다.' };
      if (!hasTech(state, spec.requiresTechId)) {
        return { ok: false, error: '4시대 로보틱스 기술 연구를 먼저 완료해야 합니다.' };
      }
      if (state.finance.cashUsd < spec.capexUsd) {
        return { ok: false, error: `자금이 부족합니다. (필요: $${spec.capexUsd.toLocaleString()})` };
      }

      const targetHallId = spec.operatesInHall
        ? action.hallId ?? Object.keys(state.halls)[0]
        : undefined;
      let startX = 2;
      let startY = 2;
      let dockId = action.dockId ?? 'dock_auto';

      if (targetHallId && state.halls[targetHallId]) {
        const dock = state.halls[targetHallId].tiles.find(
          (t) => t.kind === 'robot_dock' && (!action.dockId || t.id === action.dockId),
        );
        if (dock) {
          dockId = dock.id;
          startX = dock.x;
          startY = dock.y;
        }
      } else {
        const pad = state.buildings.find((b) => b.kind === 'drone_pad');
        if (pad) {
          dockId = pad.id;
          startX = pad.x;
          startY = pad.y;
        }
      }

      state.finance.cashUsd -= spec.capexUsd;
      const robot: RobotUnit = {
        id: `robot_${action.robotType}_${state.fastTickCount}_${state.robots.length + 1}`,
        type: action.robotType,
        dockId,
        location: targetHallId ? 'hall' : 'campus',
        hallId: targetHallId,
        x: startX,
        y: startY,
        path: [],
        batteryPct: 100,
        health: 100,
        state: 'idle',
        assignedWorkOrderId: null,
        autonomyCoverageRadius: spec.coverageRadiusTiles,
      };
      state.robots.push(robot);
      updateAutonomyMetrics(state);
      return { ok: true };
    }

    case 'SCRAP_ROBOT': {
      const idx = state.robots.findIndex((r) => r.id === action.robotId);
      if (idx === -1) return { ok: false, error: '로봇을 찾을 수 없습니다.' };
      const [removed] = state.robots.splice(idx, 1);
      if (removed.assignedWorkOrderId) {
        const wo = state.workOrders.find((w) => w.id === removed.assignedWorkOrderId);
        if (wo) {
          wo.assignedAgentId = null;
          wo.assignedAgentKind = null;
        }
      }
      const spec = ROBOT_CATALOG[removed.type];
      state.finance.cashUsd += Math.round(spec.capexUsd * 0.25);
      updateAutonomyMetrics(state);
      return { ok: true };
    }

    case 'TOGGLE_LIGHTS_OUT': {
      const hall = state.halls[action.hallId];
      if (!hall) return { ok: false, error: '데이터홀을 찾을 수 없습니다.' };

      if (action.enabled) {
        if (!hasTech(state, 'tech_c4_lights_out_hall')) {
          return { ok: false, error: '밀폐형 Lights-Out 홀 기술 연구를 먼저 완료해야 합니다.' };
        }
        updateAutonomyMetrics(state);
        const hasDock = hall.tiles.some((t) => t.kind === 'robot_dock');
        const hasHallRobot = state.robots.some((r) => ROBOT_CATALOG[r.type].operatesInHall);
        if (!hasDock || !hasHallRobot) {
          return {
            ok: false,
            error: 'Lights-Out 전환에는 홀 내부 로봇 충전 도크와 AMR/크롤러 로봇 배치가 필수입니다.',
          };
        }
        if (hall.sensorCoveragePct < 80) {
          return {
            ok: false,
            error: `DCIM 센서 커버리지 80% 이상이 필요합니다. (현재 ${hall.sensorCoveragePct}%)`,
          };
        }

        // Evacuate all human staff out of the sealed hall
        for (const s of state.staff) {
          if (s.location === 'hall' && s.hallId === hall.hallId) {
            if (s.assignedWorkOrderId) {
              const wo = state.workOrders.find((w) => w.id === s.assignedWorkOrderId);
              if (wo) {
                wo.assignedAgentId = null;
                wo.assignedAgentKind = null;
              }
              s.assignedWorkOrderId = null;
            }
            s.location = 'campus';
            s.hallId = undefined;
            s.path = [];
            s.state = 'idle';
          }
        }

        hall.isSealedLightsOut = true;
        hall.inertGasActive = true;
      } else {
        hall.isSealedLightsOut = false;
        hall.inertGasActive = false;
      }

      state.powerDag = evaluatePowerDag(state, { forceRebuild: true });
      updateAutonomyMetrics(state);
      return { ok: true };
    }

    case 'UPGRADE_BUILDING_AUTONOMY': {
      const b = state.buildings.find((item) => item.id === action.buildingId);
      if (!b) return { ok: false, error: '건물을 찾을 수 없습니다.' };
      if (b.constructionRemainingDays > 0) {
        return { ok: false, error: '건설 중인 건물은 업그레이드할 수 없습니다.' };
      }
      if (action.targetLevel <= b.autonomyLevel) {
        return { ok: false, error: '현재 자율화 등급보다 높은 단계를 선택해야 합니다.' };
      }

      const requiredTech =
        action.targetLevel === 2
          ? 'tech_a2_dcim_scada'
          : action.targetLevel === 3
            ? 'tech_a3_ai_ops'
            : 'tech_a4_robotics';

      if (!hasTech(state, requiredTech)) {
        const node = TECH_TREE_BY_ID[requiredTech];
        return {
          ok: false,
          error: `선행 자율화 기술이 필요합니다: ${node ? node.nameKo : requiredTech}`,
        };
      }

      const cost = 120_000 * action.targetLevel * (b.ratedKw >= 5_000 ? 2 : 1);
      if (state.finance.cashUsd < cost) {
        return { ok: false, error: `자금이 부족합니다. (필요: $${cost.toLocaleString()})` };
      }

      state.finance.cashUsd -= cost;
      b.autonomyLevel = action.targetLevel;
      updateAutonomyMetrics(state);
      return { ok: true };
    }

    case 'START_RESEARCH': {
      const check = canStartResearch(state, action.techId);
      if (!check.ok) return { ok: false, error: check.reason };
      const node = TECH_TREE_BY_ID[action.techId];
      state.finance.cashUsd -= node.moneyCostUsd;
      state.research.activeTechId = node.id;
      state.research.progressPoints = 0;
      return { ok: true };
    }

    case 'ADD_AI_POLICY': {
      const newRule = {
        ...action.rule,
        id: `policy_custom_${state.mediumTickCount}_${state.aiPolicies.length + 1}`,
        triggeredCount: 0,
        lastTriggeredTick: null,
      };
      state.aiPolicies.push(newRule);
      return { ok: true };
    }

    case 'UPDATE_AI_POLICY': {
      const rule = state.aiPolicies.find((r) => r.id === action.ruleId);
      if (!rule) return { ok: false, error: 'AI 정책 규칙을 찾을 수 없습니다.' };
      Object.assign(rule, action.patch);
      return { ok: true };
    }

    case 'DELETE_AI_POLICY': {
      const idx = state.aiPolicies.findIndex((r) => r.id === action.ruleId);
      if (idx === -1) return { ok: false, error: 'AI 정책 규칙을 찾을 수 없습니다.' };
      state.aiPolicies.splice(idx, 1);
      return { ok: true };
    }

    case 'SUBMIT_SMR_STAGE': {
      const res = submitSmrLicenseStage(state);
      return { ok: res.ok, error: res.error };
    }

    case 'DONATE_COMMUNITY_PROJECT': {
      const costMap = {
        green_park: 350_000,
        sound_barrier_subsidy: 500_000,
        district_heating_grant: 900_000,
      };
      const cost = costMap[action.project];
      if (state.finance.cashUsd < cost) {
        return { ok: false, error: `기부금이 부족합니다. (필요: $${cost.toLocaleString()})` };
      }
      state.finance.cashUsd -= cost;
      if (action.project === 'green_park') {
        state.regulation.communityTrust = Math.min(100, state.regulation.communityTrust + 8);
      } else if (action.project === 'sound_barrier_subsidy') {
        state.regulation.communityTrust = Math.min(100, state.regulation.communityTrust + 10);
        state.regulation.noiseViolationDays = Math.max(0, state.regulation.noiseViolationDays - 15);
      } else if (action.project === 'district_heating_grant') {
        state.regulation.communityTrust = Math.min(100, state.regulation.communityTrust + 14);
        state.regulation.districtHeatingActive = true;
      }
      return { ok: true };
    }

    case 'BUY_LAND_PARCEL': {
      if (state.regulation.expansionFrozenDays > 0) {
        return {
          ok: false,
          error: `확장 허가가 ${state.regulation.expansionFrozenDays}일간 동결되어 있습니다.`,
        };
      }
      if (
        state.campusWidth >= state.site.maxGridWidth &&
        state.campusHeight >= state.site.maxGridHeight
      ) {
        return { ok: false, error: '캠퍼스 부지가 이미 최대 면적에 도달했습니다.' };
      }
      const cost = state.site.parcelCostUsd;
      if (state.finance.cashUsd < cost) {
        return { ok: false, error: `부지 매입 자금이 부족합니다. (필요: $${cost.toLocaleString()})` };
      }
      state.finance.cashUsd -= cost;
      state.campusWidth = Math.min(state.site.maxGridWidth, state.campusWidth + state.site.parcelSize);
      state.campusHeight = Math.min(
        state.site.maxGridHeight,
        state.campusHeight + state.site.parcelSize,
      );
      state.purchasedParcels += 1;
      state.regulation.noiseBoundaryDb = evaluateCampusNoise(state).boundaryDb;
      return { ok: true };
    }

    case 'TAKE_LOAN': {
      if (action.amountUsd <= 0 || action.amountUsd > 250_000_000) {
        return { ok: false, error: '유효하지 않은 대출 금액입니다.' };
      }
      if (action.termMonths < 6 || action.termMonths > 120) {
        return { ok: false, error: '대출 기간은 6~120개월 사이여야 합니다.' };
      }
      const annualRate = CREDIT_INTEREST_RATES[state.finance.creditRating] ?? 0.08;
      const monthlyRate = annualRate / 12;
      const n = action.termMonths;
      const monthlyPayment =
        (action.amountUsd * (monthlyRate * Math.pow(1 + monthlyRate, n))) /
        (Math.pow(1 + monthlyRate, n) - 1);

      const loan: LoanRecord = {
        id: `loan_${state.totalElapsedDays}_${state.finance.loans.length + 1}`,
        principalUsd: action.amountUsd,
        remainingPrincipalUsd: action.amountUsd,
        annualInterestRate: annualRate,
        monthlyPaymentUsd: Math.round(monthlyPayment),
        remainingMonths: n,
      };
      state.finance.loans.push(loan);
      state.finance.cashUsd += action.amountUsd;
      return { ok: true };
    }

    case 'REPAY_LOAN': {
      const idx = state.finance.loans.findIndex((l) => l.id === action.loanId);
      if (idx === -1) return { ok: false, error: '대출 계좌를 찾을 수 없습니다.' };
      const loan = state.finance.loans[idx];
      const pay = Math.min(loan.remainingPrincipalUsd, Math.max(0, action.amountUsd));
      if (pay <= 0) return { ok: false, error: '상환 금액이 0보다 커야 합니다.' };
      if (state.finance.cashUsd < pay) {
        return { ok: false, error: '상환할 현금이 부족합니다.' };
      }
      state.finance.cashUsd -= pay;
      loan.remainingPrincipalUsd -= pay;
      if (loan.remainingPrincipalUsd <= 1) {
        state.finance.loans.splice(idx, 1);
      }
      return { ok: true };
    }

    case 'SET_SPEED': {
      state.speed = action.speed;
      if (action.speed === 0) {
        state.paused = true;
      } else {
        state.paused = false;
      }
      return { ok: true };
    }

    case 'SET_PAUSED': {
      state.paused = action.paused;
      if (!action.paused && state.speed === 0) {
        state.speed = 1;
      }
      return { ok: true };
    }

    case 'RESOLVE_EVENT_CHOICE': {
      return resolveIncidentChoice(state, action.incidentId, action.choiceId);
    }

    case 'ACKNOWLEDGE_ALERT': {
      const alert = state.alerts.find((a) => a.id === action.alertId);
      if (!alert) return { ok: false, error: '경보를 찾을 수 없습니다.' };
      alert.acknowledged = true;
      return { ok: true };
    }

    case 'REPAIR_ENTITY_NOW': {
      const emergencyFee = 15_000;
      if (state.finance.cashUsd < emergencyFee) {
        return { ok: false, error: `긴급 정비 비용($${emergencyFee.toLocaleString()})이 부족합니다.` };
      }

      if (action.scale === 'hall' && action.hallId && state.halls[action.hallId]) {
        const hall = state.halls[action.hallId];
        const entity = hall.tiles.find((t) => t.id === action.entityId);
        if (!entity) return { ok: false, error: '홀 설비를 찾을 수 없습니다.' };
        state.finance.cashUsd -= emergencyFee;
        entity.health = 100;
        entity.isOffline = false;
        entity.isOnFire = false;
        entity.hasLeak = false;
        entity.throttledRatio = 0;
        const tileIdx = entity.y * hall.width + entity.x;
        if (tileIdx >= 0 && tileIdx < hall.pipeLeakMask.length) hall.pipeLeakMask[tileIdx] = 0;
        hall.fireTiles = hall.fireTiles.filter((i) => i !== tileIdx);
        hall.leakTiles = hall.leakTiles.filter((i) => i !== tileIdx);
        state.powerDag = evaluatePowerDag(state, { forceRebuild: true });
        return { ok: true };
      }

      const b = state.buildings.find((item) => item.id === action.entityId);
      if (!b) return { ok: false, error: '캠퍼스 건물을 찾을 수 없습니다.' };
      state.finance.cashUsd -= emergencyFee;
      b.health = 100;
      b.isOffline = false;
      b.isTripped = false;
      b.isOnFire = false;
      b.dustPenalty = 0;
      if (b.fuelCapacity > 0) b.fuelStock = b.fuelCapacity;
      state.powerDag = evaluatePowerDag(state, { forceRebuild: true });
      return { ok: true };
    }

    case 'TOGGLE_SANDBOX_MODE': {
      state.certTracker.sandboxMode = action.enabled;
      if (action.enabled) {
        state.gameOver = false;
        state.gameOverReason = null;
      }
      return { ok: true };
    }

    case 'LOAD_SNAPSHOT': {
      const restored = deserializeSimulationState(action.snapshot);
      // Mutate `state` in place so external references remain valid
      Object.assign(state, restored);
      runtimeMap.delete(state);
      return { ok: true };
    }

    default: {
      const _exhaustive: never = action;
      void _exhaustive;
      return { ok: false, error: '지원하지 않는 명령입니다.' };
    }
  }
}

// ============================================================================
// Multi-Rate Simulation Ticks: Fast / Medium / Slow / Macro
// ============================================================================

/**
 * Fast Tick (Physics, Cooling, Thermal, Power DAG, Contracts Load, Agents).
 */
export function stepFastTick(
  state: SimulationState,
  dtSeconds = 1,
  options?: { maxThermalIntegrationDt?: number },
): { newFireCount: number; newLeakCount: number } {
  const trackers = getTrackers(state);
  const rng = advanceSeed(state);

  // 1. Contract workload distribution & diurnal/DR curtailment
  stepContractsFastTick(state, dtSeconds);

  // 2. External cooling plants & coolant loop hydraulics
  const coolingRes = stepCoolingAndWater(state, dtSeconds);
  trackers.lastCoolingRatios = coolingRes.hallCoolingRatios;
  state.campusWue = coolingRes.campusWue;
  state.regulation.cumulativeWaterLiters += coolingRes.waterUsedLiters;

  // 3. Per-hall 2D thermal diffusion & advection (insulated building envelope)
  const envelopeAmbientC = Math.max(14, Math.min(34, 20 + (state.weather.dryBulbC - 20) * 0.25));
  const thermalOptions =
    options?.maxThermalIntegrationDt !== undefined
      ? { maxThermalIntegrationDt: options.maxThermalIntegrationDt }
      : undefined;
  let newFireCount = 0;
  for (const hall of Object.values(state.halls)) {
    const extRatio = coolingRes.hallCoolingRatios[hall.hallId] ?? 1.0;
    const thermalRes = stepHallThermal(hall, dtSeconds, envelopeAmbientC, extRatio, thermalOptions);
    hall.overheadKw = thermalRes.fanOverheadKw;
    newFireCount += thermalRes.newFireTiles.length;
  }

  // 4. Power DAG load evaluation & PUE
  state.powerDag = evaluatePowerDag(state);
  state.totalItKw = state.powerDag.totalItKw;

  // 5. Network latency & bandwidth evaluation
  evaluateNetwork(state);

  // 6. Staff & Robot agents (work orders, pathfinding, repairs)
  const agentRes = stepAgentsFastTick(state, dtSeconds, rng);
  trackers.dailyHumanInterventions += agentRes.humanInterventionsDelta;

  state.fastTickCount += 1;
  return {
    newFireCount,
    newLeakCount: coolingRes.newLeakTiles.length,
  };
}

/**
 * Medium Tick (every 15 in-game minutes = 900 sim seconds):
 * Weather, AI Policy Engine, 15-min Power Market/BESS/DR, Noise, Dynamic Events.
 */
export function stepMediumTick(state: SimulationState): void {
  const trackers = getTrackers(state);
  const rng = advanceSeed(state);

  // 1. Weather update
  stepWeather(state, rng);

  // 2. AI Policy Rules Engine (Era 3+)
  evaluateAiPolicies(state);

  // 3. 15-min Power Market, Self-Gen, BESS, PPA, DR, Grid Export
  // (stepPowerMarketMediumTick already updates state.regulation.cumulativeCarbonTons)
  const marketRes = stepPowerMarketMediumTick(state, rng);
  trackers.dailyGridImportKwh += marketRes.gridImportKwh;
  trackers.dailyCarbonTons += marketRes.carbonTons;

  // 4. Acoustic noise evaluation
  const noiseRes = evaluateCampusNoise(state);
  state.regulation.noiseBoundaryDb = noiseRes.boundaryDb;
  if (noiseRes.isViolating) {
    trackers.dailyNoiseViolating = true;
  }

  // 5. Dynamic causal events & active incident timers
  stepDynamicEventsMediumTick(state, rng);

  state.mediumTickCount += 1;
}

/**
 * Slow Tick (every 1 in-game day = 96 medium ticks):
 * Construction timers, grid expansion timer, hardware Arrhenius degradation,
 * R&D research, regulation/NIMBY/trust, daily finance, Sovereign Certification.
 */
export function stepSlowTick(state: SimulationState): void {
  const trackers = getTrackers(state);
  const rng = advanceSeed(state);

  // 1. Advance building construction timers
  // (Solar dust buildup & SMR refuel schedule are handled by stepHardwareDegradationSlowTick)
  let topologyChanged = false;
  for (const b of state.buildings) {
    if (b.constructionRemainingDays > 0) {
      b.constructionRemainingDays = Math.max(0, b.constructionRemainingDays - 1);
      if (b.constructionRemainingDays === 0) {
        topologyChanged = true;
      }
    }
  }

  // 2. Grid expansion countdown
  if (state.powerMarket.gridExpansionTargetMw !== null) {
    state.powerMarket.gridExpansionRemainingDays = Math.max(
      0,
      state.powerMarket.gridExpansionRemainingDays - 1,
    );
    if (state.powerMarket.gridExpansionRemainingDays === 0) {
      state.powerMarket.gridCapacityMw = state.powerMarket.gridExpansionTargetMw;
      state.powerMarket.gridExpansionTargetMw = null;
      topologyChanged = true;
    }
  }

  if (topologyChanged) {
    state.powerDag = evaluatePowerDag(state, { forceRebuild: true });
  }

  // 3. Hardware degradation (Arrhenius MTBF)
  stepHardwareDegradationSlowTick(state, rng);

  // 4. R&D Research progression
  stepResearchSlowTick(state);

  // 5. Regulation, NIMBY, Community Trust
  stepRegulationSlowTick(state, trackers.dailyNoiseViolating);

  // 6. Daily Finance & Net Worth
  stepFinanceSlowTick(state);

  // 7. Sovereign Autonomous Campus 365-day Certification check
  stepCertificationSlowTick(
    state,
    trackers.dailyGridImportKwh,
    trackers.dailyHumanInterventions,
    trackers.dailyCarbonTons,
  );

  // 8. Refresh expired contract offers periodically
  state.contractOffers = state.contractOffers.filter((o) => o.expiresAtDay >= state.totalElapsedDays);
  if (state.contractOffers.length < 4) {
    const fresh = generateContractOffers(state, rng, 4 - state.contractOffers.length);
    state.contractOffers.push(...fresh);
  }

  // Reset daily trackers
  trackers.dailyGridImportKwh = 0;
  trackers.dailyHumanInterventions = 0;
  trackers.dailyCarbonTons = 0;
  trackers.dailyNoiseViolating = false;

  // Check game-over conditions (unless sandbox mode)
  if (!state.certTracker.sandboxMode) {
    if (state.finance.isBankrupt) {
      state.gameOver = true;
      state.gameOverReason = '파산: 30일 이상 현금 적자가 지속되어 사업이 청산되었습니다.';
    } else if (state.finance.licenseRevoked) {
      state.gameOver = true;
      state.gameOverReason = '운영 면허 취소: 중대한 SLA/규제 위반으로 데이터센터 면허가 박탈되었습니다.';
    }
  }

  state.slowTickCount += 1;
}

/**
 * Macro Tick (every 30 in-game days = 1 month):
 * Full monthly financial settlement (includes contract SLA settlement, churn/expiration,
 * OPEX, salaries, loans, carbon tax, water, credit rating), Power DAG refresh, and new offers.
 */
export function stepMacroTick(state: SimulationState): void {
  const rng = advanceSeed(state);

  // 1. Monthly financial & contract SLA settlement (internally calls settleContractsMonthly)
  stepFinanceMacroTick(state);

  // 2. Sync Power DAG in case contracts expired or churned
  state.powerDag = evaluatePowerDag(state, { forceRebuild: true });
  state.totalItKw = state.powerDag.totalItKw;

  // 3. Refresh market contract offers
  const freshOffers = generateContractOffers(state, rng, Math.max(0, 5 - state.contractOffers.length));
  state.contractOffers.push(...freshOffers);

  state.macroTickCount += 1;
}

// ============================================================================
// Calendar Advancement & Main Loop Drivers
// ============================================================================

function advanceCalendar15Minutes(state: SimulationState): { dayRolled: boolean; monthRolled: boolean } {
  let dayRolled = false;
  let monthRolled = false;

  state.gameMinute += 15;
  if (state.gameMinute >= 60) {
    state.gameMinute -= 60;
    state.gameHour += 1;
  }
  if (state.gameHour >= 24) {
    state.gameHour -= 24;
    state.gameDay += 1;
    state.totalElapsedDays += 1;
    dayRolled = true;

    if (state.gameDay > 30) {
      state.gameDay = 1;
      state.gameMonth += 1;
      monthRolled = true;
      if (state.gameMonth > 12) {
        state.gameMonth = 1;
        state.gameYear += 1;
      }
    }
  }

  state.weather.dayOfYear = ((state.gameMonth - 1) * 30 + state.gameDay) % 365 || 365;
  state.weather.hourOfDay = state.gameHour + state.gameMinute / 60;

  return { dayRolled, monthRolled };
}

/**
 * Real-time frame driver.
 * Maps 1 real second -> `speed` game hours (`1 = 1h/s = 3,600 sim sec`, `24 = 1d/s = 86,400 sim sec`).
 * Steps every 15-minute Medium Tick, daily Slow Tick, and monthly Macro Tick accurately while
 * capping 2D thermal PDE sub-steps per fast tick and auto-pausing on urgent emergencies.
 */
export function advanceSimulation(state: SimulationState, realDeltaSeconds: number): void {
  if (state.paused || state.speed === 0 || state.gameOver) return;

  const clampedRealDt = Math.max(0, Math.min(1.0, realDeltaSeconds));
  const simDeltaSeconds = clampedRealDt * 3600 * state.speed;
  if (simDeltaSeconds <= 0) return;

  const trackers = getTrackers(state);

  // Align fast ticks to 15-minute (900s) medium-tick boundaries and stop immediately on emergency auto-pause
  let remaining = simDeltaSeconds;
  while (remaining > 1e-6) {
    const untilNextMedium = Math.max(1e-6, 900 - trackers.mediumSimSecAccum);
    const chunk = Math.min(remaining, untilNextMedium);
    const fastRes = stepFastTick(state, chunk, { maxThermalIntegrationDt: 2.25 });

    state.totalSimSeconds += chunk;
    remaining -= chunk;
    trackers.mediumSimSecAccum += chunk;

    let shouldAutoPause = fastRes.newFireCount > 0 || fastRes.newLeakCount > 0;

    if (trackers.mediumSimSecAccum >= 900 - 1e-6) {
      trackers.mediumSimSecAccum = Math.max(0, trackers.mediumSimSecAccum - 900);
      const prevIncidentIds = new Set(state.activeIncidents.map((inc) => inc.id));
      const prevBlackout = state.powerMarket.gridBlackoutRemainingTicks;

      const { dayRolled, monthRolled } = advanceCalendar15Minutes(state);
      stepMediumTick(state);
      if (dayRolled) {
        stepSlowTick(state);
      }
      if (monthRolled) {
        stepMacroTick(state);
      }
      if (state.gameOver && !state.certTracker.sandboxMode) return;

      const hasNewIncident = state.activeIncidents.some(
        (inc) => !inc.resolved && !prevIncidentIds.has(inc.id),
      );
      const hasNewBlackout =
        prevBlackout === 0 && state.powerMarket.gridBlackoutRemainingTicks > 0;
      if (hasNewIncident || hasNewBlackout) {
        shouldAutoPause = true;
      }
    }

    if (shouldAutoPause) {
      state.paused = true;
      return;
    }
  }
}

/**
 * Rapid headless fast-forward for Bot Soak Tests & 365-day certification verification.
 * Runs all 96 medium ticks/day, daily slow ticks, and monthly macro ticks intact,
 * with 8 representative 1-second fast ticks per day (every 3 game hours) so thermal,
 * cooling, power DAG, contracts, and agent repairs stay accurate at ~20x higher speed.
 */
export function fastForwardDays(state: SimulationState, days: number): void {
  const totalDays = Math.max(0, Math.floor(days));
  const trackers = getTrackers(state);
  for (let d = 0; d < totalDays; d++) {
    for (let m = 0; m < 96; m++) {
      if (m % 12 === 0) {
        stepFastTick(state, 1);
        if (state.workOrders.length > 0) {
          const agentRes = stepAgentsFastTick(state, 15, advanceSeed(state));
          trackers.dailyHumanInterventions += agentRes.humanInterventionsDelta;
        }
      }
      state.totalSimSeconds += 900;
      const { dayRolled, monthRolled } = advanceCalendar15Minutes(state);
      stepMediumTick(state);
      if (dayRolled) {
        stepSlowTick(state);
      }
      if (monthRolled) {
        stepMacroTick(state);
      }
      if (state.gameOver && !state.certTracker.sandboxMode) return;
    }
  }
}
