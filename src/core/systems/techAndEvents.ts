import {
  CAMPUS_SUPPORT_BY_ID,
  EVENT_CATALOG,
  EVENT_CATALOG_BY_ID,
  TECH_TREE_BY_ID,
} from '../catalog';
import type {
  ActiveIncident,
  BessMode,
  DynamicEventTemplate,
  EraId,
  SimulationState,
} from '../types';
import { spawnAutomaticWorkOrders } from './agents';
import { submitSmrLicenseStage } from './regulation';

function formatGameDate(state: SimulationState): string {
  const y = state.gameYear;
  const m = String(state.gameMonth).padStart(2, '0');
  const d = String(state.gameDay).padStart(2, '0');
  const h = String(state.gameHour).padStart(2, '0');
  const min = String(state.gameMinute).padStart(2, '0');
  return `${y}-${m}-${d} ${h}:${min}`;
}

function pushAlert(
  state: SimulationState,
  severity: 'info' | 'warning' | 'critical' | 'success',
  category: 'event' | 'autonomy' | 'market' | 'regulation',
  title: string,
  message: string,
): void {
  state.alerts.unshift({
    id: `alert_${category}_${state.mediumTickCount}_${state.alerts.length}`,
    tick: state.mediumTickCount,
    gameDateLabel: formatGameDate(state),
    severity,
    category,
    title,
    message,
    acknowledged: false,
  });
  if (state.alerts.length > 60) {
    state.alerts.length = 60;
  }
}

// ============================================================================
// Research System (Slow Tick)
// ============================================================================

export function canStartResearch(
  state: SimulationState,
  techId: string,
): { ok: boolean; reason?: string } {
  const node = TECH_TREE_BY_ID[techId];
  if (!node) {
    return { ok: false, reason: `존재하지 않는 기술 ID입니다: ${techId}` };
  }
  if (state.research.unlockedTechIds.includes(techId)) {
    return { ok: false, reason: '이미 연구가 완료된 기술입니다.' };
  }

  for (const prereq of node.prerequisiteIds) {
    if (!state.research.unlockedTechIds.includes(prereq)) {
      const prereqNode = TECH_TREE_BY_ID[prereq];
      return {
        ok: false,
        reason: `선행 기술이 필요합니다: ${prereqNode ? prereqNode.nameKo : prereq}`,
      };
    }
  }

  const req = node.opDataRequirement;
  if (req.minOperatingDays !== undefined && state.totalElapsedDays < req.minOperatingDays) {
    return {
      ok: false,
      reason: `운영 일수 ${req.minOperatingDays}일 이상 필요 (현재 ${state.totalElapsedDays}일)`,
    };
  }
  if (
    req.minIncidentFreeDays !== undefined &&
    state.regulation.incidentFreeDays < req.minIncidentFreeDays
  ) {
    return {
      ok: false,
      reason: `무사고 ${req.minIncidentFreeDays}일 이상 필요 (현재 ${state.regulation.incidentFreeDays}일)`,
    };
  }
  if (req.minActiveItMw !== undefined && state.totalItKw / 1000 < req.minActiveItMw) {
    return {
      ok: false,
      reason: `활성 IT 부하 ${req.minActiveItMw} MW 이상 필요 (현재 ${(state.totalItKw / 1000).toFixed(2)} MW)`,
    };
  }
  if (req.minAutonomyPct !== undefined && state.overallAutonomyPct < req.minAutonomyPct) {
    return {
      ok: false,
      reason: `자율화율 ${req.minAutonomyPct}% 이상 필요 (현재 ${state.overallAutonomyPct}%)`,
    };
  }

  if (state.finance.cashUsd < node.moneyCostUsd) {
    return {
      ok: false,
      reason: `연구 자금이 부족합니다. (필요: $${node.moneyCostUsd.toLocaleString()})`,
    };
  }

  return { ok: true };
}

/**
 * Daily research progression: computes researchPointsPerDay (base 5 + R&D centers + AI clusters),
 * advances activeTechId, unlocks completed tech, updates currentEra, and emits success alert.
 */
export function stepResearchSlowTick(state: SimulationState): void {
  let rpPerDay = 5;

  // R&D Centers
  for (const b of state.buildings) {
    if (b.kind === 'rd_center' && b.constructionRemainingDays <= 0 && !b.isOffline) {
      const spec = CAMPUS_SUPPORT_BY_ID[b.catalogId];
      rpPerDay += spec?.researchPointsPerDay ?? 25;
    }
  }

  // AI Cluster research acceleration bonus
  let aiClusterBonus = 0;
  for (const hall of Object.values(state.halls)) {
    for (const tile of hall.tiles) {
      if (tile.kind !== 'rack' || tile.isOffline) continue;
      if (
        tile.catalogId === 'rack_ai_train_100kw' ||
        tile.catalogId === 'rack_ai_infer_50kw' ||
        tile.catalogId === 'rack_immersion_200kw'
      ) {
        aiClusterBonus += 2;
      }
    }
  }
  rpPerDay += Math.min(150, aiClusterBonus);

  state.research.researchPointsPerDay = rpPerDay;
  state.research.researchPoints += rpPerDay;

  if (!state.research.activeTechId) return;

  const node = TECH_TREE_BY_ID[state.research.activeTechId];
  if (!node) {
    state.research.activeTechId = null;
    state.research.progressPoints = 0;
    return;
  }

  state.research.progressPoints += rpPerDay;

  if (state.research.progressPoints >= node.researchPointCost) {
    if (!state.research.unlockedTechIds.includes(node.id)) {
      state.research.unlockedTechIds.push(node.id);
    }
    state.research.activeTechId = null;
    state.research.progressPoints = 0;

    // Update currentEra to highest unlocked era
    let maxEra: EraId = state.research.currentEra;
    for (const unlockedId of state.research.unlockedTechIds) {
      const unlockedNode = TECH_TREE_BY_ID[unlockedId];
      if (unlockedNode && unlockedNode.era > maxEra) {
        maxEra = unlockedNode.era;
      }
    }
    state.research.currentEra = maxEra;

    pushAlert(
      state,
      'success',
      'autonomy',
      `🔬 연구 완료: ${node.nameKo}`,
      `Era ${node.era} 기술 해금! 신규 설비 및 기능이 활성화되었습니다.`,
    );
  }
}

// ============================================================================
// Dynamic Causal Events & Incident Resolution (Medium Tick)
// ============================================================================

function spawnIncidentFromTemplate(state: SimulationState, tpl: DynamicEventTemplate): ActiveIncident {
  const incident: ActiveIncident = {
    id: `inc_${tpl.id}_${state.mediumTickCount}`,
    templateId: tpl.id,
    titleKo: tpl.titleKo,
    descriptionKo: tpl.descriptionKo,
    category: tpl.category,
    startedTick: state.mediumTickCount,
    remainingTicks: tpl.durationMediumTicks,
    resolved: false,
    choices: tpl.choices.map((c) => ({ ...c, effects: { ...c.effects } })),
  };

  state.activeIncidents.push(incident);
  state.eventCooldowns[tpl.id] = state.totalElapsedDays + tpl.cooldownDays;

  pushAlert(state, tpl.severity, 'event', tpl.titleKo, tpl.descriptionKo);
  return incident;
}

function isTemplateEligible(state: SimulationState, tpl: DynamicEventTemplate): boolean {
  if (state.research.currentEra < tpl.minEra) return false;
  const cooldownUntilDay = state.eventCooldowns[tpl.id] ?? 0;
  if (state.totalElapsedDays < cooldownUntilDay) return false;
  const alreadyActive = state.activeIncidents.some(
    (inc) => inc.templateId === tpl.id && (!inc.resolved || inc.remainingTicks > 0),
  );
  return !alreadyActive;
}

function applyIncidentStartEffects(state: SimulationState, tplId: string): void {
  switch (tplId) {
    case 'evt_heat_dome': {
      state.weather.heatDomeActive = true;
      if (!state.powerMarket.activeDREvent || !state.powerMarket.activeDREvent.active) {
        const targetMw = Math.max(0.5, Number(((state.totalItKw / 1000) * 0.35).toFixed(2)));
        state.powerMarket.activeDREvent = {
          id: `dr_heat_${state.mediumTickCount}`,
          active: true,
          targetReductionMw: targetMw,
          achievedReductionMw: 0,
          rewardMultiplier: 5.5,
          remainingTicks: 32,
          totalTicks: 32,
          estimatedPayoutUsd: 0,
        };
      }
      break;
    }
    case 'evt_polar_vortex': {
      state.weather.polarVortexActive = true;
      break;
    }
    case 'evt_drought_water_limit': {
      state.weather.droughtActive = true;
      state.regulation.waterQuotaRatio = 0.5;
      break;
    }
    case 'evt_grid_blackout': {
      state.powerMarket.gridBlackoutRemainingTicks = Math.max(
        state.powerMarket.gridBlackoutRemainingTicks,
        24,
      );
      break;
    }
    case 'evt_duck_curve_negative_price': {
      state.powerMarket.currentSpotPricePerKwh = -0.05;
      break;
    }
    case 'evt_ai_boom_gpu_shortage': {
      state.gpuPriceMultiplier = 1.6;
      state.aiContractPriceMultiplier = 2.2;
      break;
    }
    case 'evt_nimby_noise_protest': {
      state.regulation.expansionFrozenDays = Math.max(state.regulation.expansionFrozenDays, 180);
      break;
    }
    default:
      break;
  }
}

function clearIncidentExpiredEffects(state: SimulationState, tplId: string): void {
  switch (tplId) {
    case 'evt_heat_dome':
      state.weather.heatDomeActive = false;
      break;
    case 'evt_polar_vortex':
      state.weather.polarVortexActive = false;
      break;
    case 'evt_drought_water_limit':
      state.weather.droughtActive = false;
      state.regulation.waterQuotaRatio = 1.0;
      break;
    case 'evt_ai_boom_gpu_shortage':
      state.gpuPriceMultiplier = 1.0;
      state.aiContractPriceMultiplier = 1.0;
      break;
    default:
      break;
  }
}

/**
 * Steps active incidents (countdown + cleanup) and causally evaluates EVENT_CATALOG triggers.
 */
export function stepDynamicEventsMediumTick(state: SimulationState, rng: () => number): void {
  // 1. Decrement timers on active incidents and clear expired flags
  for (const inc of state.activeIncidents) {
    if (inc.remainingTicks > 0) {
      inc.remainingTicks -= 1;
      if (inc.remainingTicks <= 0) {
        clearIncidentExpiredEffects(state, inc.templateId);
        inc.resolved = true;
      }
    }
  }

  // Keep unresolved incidents and active timed incidents (prune old completed ones)
  if (state.activeIncidents.length > 12) {
    state.activeIncidents = state.activeIncidents.filter(
      (inc) => !inc.resolved || inc.remainingTicks > 0,
    );
  }

  // Avoid overwhelming player with > 3 unresolved choice modals at once
  const unresolvedCount = state.activeIncidents.filter((inc) => !inc.resolved).length;
  if (unresolvedCount >= 3) return;

  // 2. Causal trigger evaluation across EVENT_CATALOG
  const trigger = (id: string): void => {
    const tpl = EVENT_CATALOG_BY_ID[id];
    if (!tpl || !isTemplateEligible(state, tpl)) return;
    spawnIncidentFromTemplate(state, tpl);
    applyIncidentStartEffects(state, id);
  };

  // NIMBY protest (deterministic when noise violation >= 30 days)
  if (state.regulation.noiseViolationDays >= 30) {
    trigger('evt_nimby_noise_protest');
    return;
  }

  // Equipment incident hooks (reactive to live physics state)
  let anyLeak = false;
  let anyFire = false;
  for (const hall of Object.values(state.halls)) {
    if (hall.leakTiles.length > 0 || hall.tiles.some((t) => t.hasLeak)) anyLeak = true;
    if (hall.fireTiles.length > 0 || hall.tiles.some((t) => t.isOnFire)) anyFire = true;
  }
  if (anyFire) {
    trigger('evt_thermal_runaway_fire');
    return;
  }
  if (anyLeak) {
    trigger('evt_coolant_leak');
    return;
  }

  // BESS thermal risk when a BESS building is degraded (<35% health)
  const degradedBess = state.buildings.some(
    (b) => b.kind === 'bess' && b.constructionRemainingDays <= 0 && b.health < 35,
  );
  if (degradedBess && rng() < 0.015) {
    trigger('evt_bess_thermal_runaway');
    return;
  }

  // Climate & Grid causal triggers
  if (
    state.weather.season === 'summer' &&
    state.weather.dryBulbC >= state.site.maxDryBulbC - 6 &&
    rng() < 0.008
  ) {
    trigger('evt_heat_dome');
    return;
  }

  if (
    state.weather.season === 'winter' &&
    (state.siteId === 'nordic' || state.siteId === 'urban') &&
    state.weather.dryBulbC <= state.site.minDryBulbC + 7 &&
    rng() < 0.006
  ) {
    trigger('evt_polar_vortex');
    return;
  }

  if (
    (state.weather.season === 'spring' || state.weather.season === 'autumn') &&
    state.weather.hourOfDay >= 11 &&
    state.weather.hourOfDay <= 14 &&
    state.weather.solarIrradiance >= 0.7 &&
    rng() < 0.015
  ) {
    trigger('evt_duck_curve_negative_price');
    return;
  }

  if (
    state.weather.season === 'summer' &&
    state.site.droughtRisk !== 'none' &&
    rng() < (state.site.droughtRisk === 'extreme' ? 0.01 : 0.004)
  ) {
    trigger('evt_drought_water_limit');
    return;
  }

  // Grid blackout (elevated chance during heat dome or high grid utilization)
  const gridUtil =
    state.powerMarket.gridCapacityMw > 0
      ? state.powerMarket.gridImportKw / (state.powerMarket.gridCapacityMw * 1000)
      : 0;
  const blackoutChance =
    state.weather.heatDomeActive || state.weather.polarVortexActive
      ? 0.004
      : gridUtil > 0.75
        ? 0.0025
        : 0.0005;
  if (state.totalElapsedDays > 14 && rng() < blackoutChance) {
    trigger('evt_grid_blackout');
    return;
  }

  // Market & Policy triggers
  if (state.research.currentEra >= 3 && rng() < 0.015) {
    trigger('evt_ai_boom_gpu_shortage');
    return;
  }

  if (state.research.currentEra >= 2 && state.totalElapsedDays >= 150 && rng() < 0.006) {
    trigger('evt_carbon_tax_re100_mandate');
    return;
  }

  if (
    state.research.currentEra >= 2 &&
    state.regulation.communityTrust >= 40 &&
    !state.regulation.districtHeatingActive &&
    rng() < 0.005
  ) {
    trigger('evt_municipal_district_heating_pact');
    return;
  }

  // DDoS / Physical intrusion when holding high-value HFT or AI contracts
  const hasHighValueContract = state.contracts.some(
    (c) =>
      c.isActive &&
      (c.clientType === 'HFT_FINANCE' ||
        c.clientType === 'AI_TRAINING' ||
        c.clientType === 'AI_INFERENCE'),
  );
  if (hasHighValueContract) {
    const hasSecurityGate = state.buildings.some(
      (b) => b.kind === 'security_gate' && b.constructionRemainingDays <= 0 && !b.isOffline,
    );
    const ddosChance = hasSecurityGate ? 0.0006 : 0.003;
    if (rng() < ddosChance) {
      trigger('evt_ddos_physical_intrusion');
      return;
    }
  }

  // SMR hearing prompt once SMR tech is unlocked
  if (
    state.research.unlockedTechIds.includes('tech_p4_smr_microgrid') &&
    !state.regulation.smrLicensed &&
    rng() < 0.008
  ) {
    trigger('evt_smr_licensing_hearing');
  }

  // Keep EVENT_CATALOG referenced cleanly for completeness
  void EVENT_CATALOG;
}

/**
 * Resolves a player's choice on an active incident, applying financial, trust,
 * operational, and market effects.
 */
export function resolveIncidentChoice(
  state: SimulationState,
  incidentId: string,
  choiceId: string,
): { ok: boolean; error?: string } {
  const incident = state.activeIncidents.find((inc) => inc.id === incidentId);
  if (!incident) {
    return { ok: false, error: '해당 이벤트를 찾을 수 없습니다.' };
  }
  if (incident.resolved) {
    return { ok: false, error: '이미 처리된 이벤트입니다.' };
  }

  const choice = incident.choices.find((c) => c.id === choiceId);
  if (!choice) {
    return { ok: false, error: '유효하지 않은 선택지입니다.' };
  }

  // Special handling for SMR stage choice so fee isn't charged twice
  if (choice.effects.advanceSmrStage === true) {
    const smrRes = submitSmrLicenseStage(state);
    if (!smrRes.ok) {
      return { ok: false, error: smrRes.error };
    }
    state.regulation.communityTrust = Math.max(
      0,
      Math.min(100, state.regulation.communityTrust + choice.trustDelta),
    );
    incident.resolved = true;
    incident.chosenOptionId = choiceId;
    return { ok: true };
  }

  if (choice.costUsd > 0 && state.finance.cashUsd < choice.costUsd) {
    return {
      ok: false,
      error: `자금이 부족합니다. (필요: $${choice.costUsd.toLocaleString()})`,
    };
  }

  state.finance.cashUsd -= choice.costUsd;
  state.regulation.communityTrust = Math.max(
    0,
    Math.min(100, state.regulation.communityTrust + choice.trustDelta),
  );

  const fx = choice.effects;
  if (typeof fx.drCurtailmentTarget === 'number') {
    state.powerMarket.drCurtailmentRatio = Math.max(0, Math.min(0.8, fx.drCurtailmentTarget));
  }
  if (typeof fx.bessMode === 'string') {
    state.powerMarket.bessMode = fx.bessMode as BessMode;
  }
  if (typeof fx.heatDome === 'boolean') {
    state.weather.heatDomeActive = fx.heatDome;
  }
  if (typeof fx.polarVortex === 'boolean') {
    state.weather.polarVortexActive = fx.polarVortex;
  }
  if (typeof fx.droughtActive === 'boolean') {
    state.weather.droughtActive = fx.droughtActive;
  }
  if (typeof fx.waterQuotaRatio === 'number') {
    state.regulation.waterQuotaRatio = fx.waterQuotaRatio;
  }
  if (typeof fx.blackoutTicks === 'number') {
    state.powerMarket.gridBlackoutRemainingTicks = Math.max(
      state.powerMarket.gridBlackoutRemainingTicks,
      fx.blackoutTicks,
    );
  }
  if (fx.activateBackupGen === true) {
    for (const b of state.buildings) {
      if (
        (b.kind === 'diesel_gen' || b.kind === 'gas_turbine' || b.kind === 'sofc') &&
        b.constructionRemainingDays <= 0
      ) {
        b.isOffline = false;
        b.isTripped = false;
      }
    }
    state.powerMarket.bessMode = 'discharge';
  }
  if (typeof fx.spotPriceOverride === 'number') {
    state.powerMarket.currentSpotPricePerKwh = fx.spotPriceOverride;
  }
  if (fx.spawnLeakWorkOrder === true || fx.spawnFireWorkOrder === true) {
    spawnAutomaticWorkOrders(state);
  }
  if (fx.resetIncidentFreeDays === true) {
    state.regulation.incidentFreeDays = 0;
  }
  if (typeof fx.bessHealthPenalty === 'number') {
    const bess = state.buildings.find((b) => b.kind === 'bess');
    if (bess) bess.health = Math.max(5, bess.health - fx.bessHealthPenalty);
  }
  if (fx.bessFireIncident === true) {
    const bess = state.buildings.find((b) => b.kind === 'bess');
    if (bess) {
      bess.isOnFire = true;
      bess.health = Math.max(10, bess.health - 30);
    }
    spawnAutomaticWorkOrders(state);
  }
  if (typeof fx.gpuPriceMultiplier === 'number') {
    state.gpuPriceMultiplier = fx.gpuPriceMultiplier;
  }
  if (typeof fx.aiContractPriceMultiplier === 'number') {
    state.aiContractPriceMultiplier = fx.aiContractPriceMultiplier;
  }
  if (typeof fx.expansionFrozenDays === 'number') {
    state.regulation.expansionFrozenDays = fx.expansionFrozenDays;
  }
  if (typeof fx.carbonTaxPerTon === 'number') {
    state.regulation.carbonTaxPerTon = Math.max(
      state.regulation.carbonTaxPerTon,
      fx.carbonTaxPerTon,
    );
  }
  if (typeof fx.re100Mandated === 'boolean') {
    state.regulation.re100Mandated = fx.re100Mandated;
  }
  if (typeof fx.districtHeatingActive === 'boolean') {
    state.regulation.districtHeatingActive = fx.districtHeatingActive;
  }
  if (typeof fx.bonusResearchPoints === 'number') {
    state.research.researchPoints += fx.bonusResearchPoints;
    if (state.research.activeTechId) {
      state.research.progressPoints += fx.bonusResearchPoints;
    }
  }

  incident.resolved = true;
  incident.chosenOptionId = choiceId;
  return { ok: true };
}
