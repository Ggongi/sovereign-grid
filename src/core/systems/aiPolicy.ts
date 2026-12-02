import type {
  AiPolicyRule,
  PolicyAction,
  PolicyCondition,
  PolicyMetric,
  SimulationState,
  WorkOrder,
} from '../types';

/**
 * 3 clean preset IF-THEN AI policies matching 05_UIUX §3.3.
 * Activated automatically once `tech_a3_ai_ops` is unlocked.
 */
export function createDefaultAiPolicies(): AiPolicyRule[] {
  return [
    {
      id: 'policy_peak_arbitrage',
      name: '피크 요금 차익거래 & DR 감축',
      enabled: true,
      condition: { metric: 'spot_price', op: '>', value: 0.35 },
      secondaryCondition: { metric: 'bess_soc', op: '>', value: 25 },
      actions: [
        { type: 'bess_discharge' },
        { type: 'set_dr_curtailment', value: 0.5 },
      ],
      triggeredCount: 0,
      lastTriggeredTick: null,
    },
    {
      id: 'policy_negative_charge',
      name: '저가·마이너스 전력 급속 충전 & AI 최대 가동',
      enabled: true,
      condition: { metric: 'spot_price', op: '<', value: 0.02 },
      actions: [
        { type: 'bess_charge' },
        { type: 'maximize_ai_batch' },
      ],
      triggeredCount: 0,
      lastTriggeredTick: null,
    },
    {
      id: 'policy_preventive_maint',
      name: '설비 열화 예지 보전 자동 발주',
      enabled: true,
      condition: { metric: 'min_equipment_health', op: '<', value: 20 },
      actions: [
        { type: 'dispatch_preventive_maintenance', value: 25 },
      ],
      triggeredCount: 0,
      lastTriggeredTick: null,
    },
  ];
}

function getLiveMetrics(state: SimulationState): Record<PolicyMetric, number> {
  const bessSocPct =
    state.powerMarket.bessCapacityMwh > 0
      ? (state.powerMarket.bessSocMwh / state.powerMarket.bessCapacityMwh) * 100
      : 0;

  let minHealth = 100;
  for (const b of state.buildings) {
    if (b.constructionRemainingDays > 0) continue;
    if (b.health < minHealth) minHealth = b.health;
  }

  let maxHallTemp = state.weather.dryBulbC;
  for (const hall of Object.values(state.halls)) {
    if (hall.maxTemp > maxHallTemp) maxHallTemp = hall.maxTemp;
    for (const tile of hall.tiles) {
      if (tile.health < minHealth) minHealth = tile.health;
    }
  }

  return {
    spot_price: state.powerMarket.currentSpotPricePerKwh,
    bess_soc: bessSocPct,
    wet_bulb_c: state.weather.wetBulbC,
    dry_bulb_c: state.weather.dryBulbC,
    dr_active: state.powerMarket.activeDREvent?.active ? 1 : 0,
    min_equipment_health: minHealth,
    grid_blackout: state.powerMarket.gridBlackoutRemainingTicks > 0 ? 1 : 0,
    max_hall_temp: maxHallTemp,
  };
}

function evaluateCondition(cond: PolicyCondition, metrics: Record<PolicyMetric, number>): boolean {
  const actual = metrics[cond.metric];
  switch (cond.op) {
    case '>':
      return actual > cond.value;
    case '>=':
      return actual >= cond.value;
    case '<':
      return actual < cond.value;
    case '<=':
      return actual <= cond.value;
    case '==':
      return Math.abs(actual - cond.value) < 1e-6;
  }
}

function spawnPreventiveWorkOrders(state: SimulationState, thresholdHealth: number): void {
  const existingTargets = new Set(state.workOrders.map((wo) => wo.targetId));

  for (const hall of Object.values(state.halls)) {
    for (const tile of hall.tiles) {
      if (tile.health >= thresholdHealth || tile.isOffline || existingTargets.has(tile.id)) {
        continue;
      }
      const wo: WorkOrder = {
        id: `wo_prev_${state.mediumTickCount}_${tile.id}`,
        type: 'preventive_replace',
        priority: 4,
        location: 'hall',
        hallId: hall.hallId,
        targetId: tile.id,
        targetX: tile.x,
        targetY: tile.y,
        requiredWorkSeconds: 20,
        progressSeconds: 0,
        assignedAgentId: null,
        assignedAgentKind: null,
        createdTick: state.mediumTickCount,
      };
      state.workOrders.push(wo);
      existingTargets.add(tile.id);
    }
  }

  for (const b of state.buildings) {
    if (b.constructionRemainingDays > 0 || b.health >= thresholdHealth || b.isOffline || existingTargets.has(b.id)) {
      continue;
    }
    const wo: WorkOrder = {
      id: `wo_prev_${state.mediumTickCount}_${b.id}`,
      type: 'preventive_replace',
      priority: 4,
      location: 'campus',
      targetId: b.id,
      targetX: b.x + Math.floor(b.width / 2),
      targetY: b.y + Math.floor(b.height / 2),
      requiredWorkSeconds: 30,
      progressSeconds: 0,
      assignedAgentId: null,
      assignedAgentKind: null,
      createdTick: state.mediumTickCount,
    };
    state.workOrders.push(wo);
    existingTargets.add(b.id);
  }
}

function executeAction(state: SimulationState, action: PolicyAction): void {
  switch (action.type) {
    case 'bess_discharge':
      state.powerMarket.bessMode = 'discharge';
      break;
    case 'bess_charge':
      state.powerMarket.bessMode = 'charge';
      break;
    case 'bess_auto':
      state.powerMarket.bessMode = 'auto';
      break;
    case 'set_dr_curtailment': {
      const ratio = Math.max(0, Math.min(0.8, action.value ?? 0.5));
      state.powerMarket.drCurtailmentRatio = ratio;
      break;
    }
    case 'enable_free_cooling': {
      // Ensure any healthy economizer/dry_cooler buildings are online and active
      for (const b of state.buildings) {
        if (
          (b.kind === 'economizer' || b.kind === 'dry_cooler') &&
          b.constructionRemainingDays <= 0 &&
          b.health > 20
        ) {
          b.isOffline = false;
          b.isTripped = false;
        }
      }
      break;
    }
    case 'dispatch_preventive_maintenance': {
      const threshold = action.value ?? 25;
      spawnPreventiveWorkOrders(state, threshold);
      break;
    }
    case 'activate_backup_gen': {
      for (const b of state.buildings) {
        if (
          (b.kind === 'diesel_gen' || b.kind === 'gas_turbine' || b.kind === 'sofc') &&
          b.constructionRemainingDays <= 0 &&
          b.health > 15 &&
          (b.fuelCapacity === 0 || b.fuelStock > 0)
        ) {
          b.isOffline = false;
          b.isTripped = false;
        }
      }
      if (state.powerMarket.bessSocMwh > 0) {
        state.powerMarket.bessMode = 'discharge';
      }
      break;
    }
    case 'maximize_ai_batch': {
      state.powerMarket.drCurtailmentRatio = 0;
      break;
    }
  }
}

/**
 * Evaluates all enabled AI policy rules when `tech_a3_ai_ops` is unlocked.
 */
export function evaluateAiPolicies(state: SimulationState): void {
  const aiUnlocked =
    state.research.unlockedTechIds.includes('tech_a3_ai_ops') ||
    state.research.unlockedTechIds.includes('autonomy_ai_ops');
  if (!aiUnlocked) return;

  const metrics = getLiveMetrics(state);

  for (const rule of state.aiPolicies) {
    if (!rule.enabled) continue;
    const primaryOk = evaluateCondition(rule.condition, metrics);
    if (!primaryOk) continue;
    if (rule.secondaryCondition && !evaluateCondition(rule.secondaryCondition, metrics)) {
      continue;
    }

    for (const action of rule.actions) {
      executeAction(state, action);
    }
    rule.triggeredCount += 1;
    rule.lastTriggeredTick = state.mediumTickCount;
  }
}
