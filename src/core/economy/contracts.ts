import {
  CONTRACT_ARCHETYPES,
  CONTRACT_CLIENT_NAMES,
  INTERNAL_COOLING_BY_ID,
  RACK_CATALOG_BY_ID,
} from '../catalog';
import type {
  ClientType,
  ContractArchetype,
  ContractOffer,
  HallTileEntity,
  SimulationState,
  TierLevel,
} from '../types';

export interface ContractFastTickResult {
  activeItLoadKw: number;
  curtailedItKw: number;
  downtimeAddedSec: number;
}

export interface ContractMonthlySettlement {
  revenueUsd: number;
  penaltyUsd: number;
  churnedContractIds: string[];
  expiredContractIds: string[];
  reputationDelta: number;
}

export interface DegradationResult {
  newlyFailedEntityIds: string[];
  preventiveCandidateIds: string[];
}

const SECONDS_PER_MONTH = 30 * 24 * 3600; // 2,592,000s

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function pickRandom<T>(arr: readonly T[], rng: () => number): T {
  const idx = Math.min(arr.length - 1, Math.floor(rng() * arr.length));
  return arr[idx];
}

function roundToStep(value: number, step: number): number {
  if (step <= 0) return Math.round(value);
  return Math.max(step, Math.round(value / step) * step);
}

/**
 * Generates realistic client contract offers filtered by current Era,
 * using `CONTRACT_ARCHETYPES`, `CONTRACT_CLIENT_NAMES`, and `state.aiContractPriceMultiplier`.
 */
export function generateContractOffers(
  state: SimulationState,
  rng: () => number,
  count = 4,
): ContractOffer[] {
  const era = state.research.currentEra;
  const eligible = CONTRACT_ARCHETYPES.filter((a) => a.eraMin <= era);
  if (eligible.length === 0) return [];

  const latencyCompatible = eligible.filter(
    (a) => a.maxLatencyMs === null || state.site.networkLatencyMs <= a.maxLatencyMs,
  );
  const pool = latencyCompatible.length > 0 ? latencyCompatible : eligible;

  const offers: ContractOffer[] = [];
  const repMultiplier = 0.92 + 0.16 * clamp(state.reputation / 100, 0, 1);

  for (let i = 0; i < count; i++) {
    // 85% chance to pick latency-compatible archetype, 15% chance from full era pool
    const sourcePool = rng() < 0.85 ? pool : eligible;
    const arch: ContractArchetype = pickRandom(sourcePool, rng);

    const names = CONTRACT_CLIENT_NAMES[arch.clientType];
    const baseName = pickRandom(names, rng);
    const batchSuffix = Math.floor(10 + rng() * 90);
    const clientName = `${baseName} #${batchSuffix}`;

    const tierSpan = arch.requiredTierMax - arch.requiredTierMin;
    const requiredTier = (arch.requiredTierMin +
      Math.floor(rng() * (tierSpan + 1))) as TierLevel;

    const rawDensity =
      arch.densityKwMin + rng() * (arch.densityKwMax - arch.densityKwMin);
    const requiredDensityKw = roundToStep(rawDensity, 5);

    const rawItKw =
      arch.contractedItKwMin +
      rng() * (arch.contractedItKwMax - arch.contractedItKwMin);
    const contractedItKw = clamp(
      roundToStep(rawItKw, requiredDensityKw),
      arch.contractedItKwMin,
      arch.contractedItKwMax,
    );

    const basePricePerKw =
      arch.revenuePerKwMonthMinUsd +
      rng() * (arch.revenuePerKwMonthMaxUsd - arch.revenuePerKwMonthMinUsd);

    const isAi =
      arch.clientType === 'AI_TRAINING' || arch.clientType === 'AI_INFERENCE';
    const marketMult = isAi ? Math.max(0.4, state.aiContractPriceMultiplier) : 1.0;
    const pricePerKwUsd = Number((basePricePerKw * marketMult * repMultiplier).toFixed(2));
    const monthlyRevenueUsd = Math.round(contractedItKw * pricePerKwUsd);

    const durationMonths =
      arch.durationMonthsMin +
      Math.floor(rng() * (arch.durationMonthsMax - arch.durationMonthsMin + 1));

    const expiresAtDay = state.totalElapsedDays + 20 + Math.floor(rng() * 35);
    const randTag = Math.floor(rng() * 1_000_000)
      .toString(36)
      .padStart(4, '0');

    offers.push({
      id: `offer_${state.totalElapsedDays}_${i}_${randTag}`,
      clientName,
      clientType: arch.clientType,
      requiredTier,
      slaTarget: arch.slaTarget,
      maxLatencyMs: arch.maxLatencyMs,
      contractedItKw,
      requiredDensityKw,
      drCurtailableRatio: arch.drCurtailableRatio,
      requiresRe100: arch.requiresRe100,
      monthlyRevenueUsd,
      pricePerKwUsd,
      durationMonths,
      expiresAtDay,
    });
  }

  return offers;
}

/**
 * Diurnal workload utilization curve (0..1) by client archetype.
 * AI Inference & HFT peak sharply during daytime business hours; AI Training & Colocation run steady.
 */
function getDiurnalWorkloadFactor(clientType: ClientType, hourOfDay: number): number {
  const h = ((hourOfDay % 24) + 24) % 24;
  switch (clientType) {
    case 'AI_INFERENCE': {
      // Strong daytime peak (06:00-22:00 peaking at 14:00), quiet overnight (~55%)
      if (h >= 6 && h <= 22) {
        return 0.55 + 0.45 * Math.sin(((h - 6) / 16) * Math.PI);
      }
      return 0.55;
    }
    case 'HFT_FINANCE': {
      // Market hours (08:00-17:00) at 100%, off-hours 70%
      if (h >= 8 && h <= 17) return 1.0;
      if (h >= 6 && h < 8) return 0.85;
      if (h > 17 && h <= 19) return 0.85;
      return 0.7;
    }
    case 'CLOUD_IAAS': {
      // Moderate business-hour wave (75%..100%)
      return clamp(0.86 + 0.14 * Math.sin(((h - 7) / 24) * 2 * Math.PI), 0.72, 1.0);
    }
    case 'COLOCATION': {
      // Steady enterprise utilization (88%..98%)
      return clamp(0.93 + 0.05 * Math.sin(((h - 8) / 24) * 2 * Math.PI), 0.85, 1.0);
    }
    case 'AI_TRAINING': {
      // Continuous 24/7 GPU batch training (~98%)
      return 0.98;
    }
  }
}

/**
 * Fast Tick contract workload & SLA uptime evaluator.
 * Distributes active contracted IT load across assigned racks, applies diurnal curves
 * and DR curtailment, and records downtime whenever racks are offline, throttled, or unpowered.
 */
export function stepContractsFastTick(
  state: SimulationState,
  dtSeconds: number,
): ContractFastTickResult {
  const dt = Math.max(0, dtSeconds);
  const rackById = new Map<string, HallTileEntity>();

  for (const hall of Object.values(state.halls)) {
    for (const tile of hall.tiles) {
      if (tile.kind === 'rack') {
        tile.currentLoadKw = 0;
        rackById.set(tile.id, tile);
      }
    }
  }

  const hourOfDay = state.weather.hourOfDay;
  const drActive = Boolean(state.powerMarket.activeDREvent?.active);
  const requestedCurtail = drActive
    ? clamp(state.powerMarket.drCurtailmentRatio, 0, 0.8)
    : 0;

  // Unbacked campus blackout occurs when grid is out and backup (BESS/Diesel/UPS) cannot hold load
  const campusUnbackedBlackout =
    state.powerMarket.gridBlackoutRemainingTicks > 0 &&
    state.powerDag.powerBalanceErrorPct > 1.0;

  let activeItLoadKw = 0;
  let curtailedItKw = 0;
  let downtimeAddedSec = 0;

  for (const contract of state.contracts) {
    if (!contract.isActive) continue;

    const diurnal = getDiurnalWorkloadFactor(contract.clientType, hourOfDay);
    const nominalItKw = contract.contractedItKw * diurnal;
    const effectiveCurtailRatio = Math.min(requestedCurtail, contract.drCurtailableRatio);
    const contractCurtailedKw = nominalItKw * effectiveCurtailRatio;
    const targetItKw = Math.max(0, nominalItKw - contractCurtailedKw);

    curtailedItKw += contractCurtailedKw;

    // Resolve assigned racks (fallback to scanning tile.contractId if list is empty)
    const assignedRacks: HallTileEntity[] = [];
    if (contract.assignedRackIds.length > 0) {
      for (const id of contract.assignedRackIds) {
        const rack = rackById.get(id);
        if (rack) assignedRacks.push(rack);
      }
    } else {
      for (const rack of rackById.values()) {
        if (rack.contractId === contract.id) {
          assignedRacks.push(rack);
        }
      }
    }

    // Compute healthy, powered deliverable capacity across assigned racks
    let totalAvailKw = 0;
    const rackCapacities: Array<{ rack: HallTileEntity; availKw: number }> = [];

    for (const rack of assignedRacks) {
      const hasPower =
        !campusUnbackedBlackout && (rack.busAConnected || rack.busBConnected);
      const operational =
        !rack.isOffline && !rack.isOnFire && rack.health > 0 && hasPower;
      const throttleFactor = 1 - clamp(rack.throttledRatio, 0, 1);
      const availKw = operational ? Math.max(0, rack.ratedKw * throttleFactor) : 0;
      totalAvailKw += availKw;
      if (availKw > 0) {
        rackCapacities.push({ rack, availKw });
      }
    }

    const deliveredKw = Math.min(targetItKw, totalAvailKw);
    if (deliveredKw > 0 && totalAvailKw > 0) {
      for (const entry of rackCapacities) {
        entry.rack.currentLoadKw += (entry.availKw / totalAvailKw) * deliveredKw;
      }
    }

    activeItLoadKw += deliveredKw;

    // Track SLA downtime whenever deliverable compute falls short of target load
    if (targetItKw > 1e-3 && dt > 0) {
      const shortfallRatio = clamp((targetItKw - deliveredKw) / targetItKw, 0, 1);
      if (shortfallRatio > 0.01) {
        const addedSec = dt * shortfallRatio;
        contract.downtimeSecondsThisMonth += addedSec;
        downtimeAddedSec += addedSec;
      }
    }

    contract.currentMonthUptime = clamp(
      1 - contract.downtimeSecondsThisMonth / SECONDS_PER_MONTH,
      0,
      1,
    );
  }

  state.totalItKw = activeItLoadKw;

  return {
    activeItLoadKw,
    curtailedItKw,
    downtimeAddedSec,
  };
}

function getBreachSeverityMultiplier(clientType: ClientType): number {
  const arch = CONTRACT_ARCHETYPES.find((a) => a.clientType === clientType);
  return arch?.breachPenaltySeverity ?? 1.5;
}

function releaseContractRacks(state: SimulationState, contractId: string, rackIds: string[]): void {
  const idSet = new Set(rackIds);
  for (const hall of Object.values(state.halls)) {
    for (const tile of hall.tiles) {
      if (tile.kind !== 'rack') continue;
      if (tile.contractId === contractId || idSet.has(tile.id)) {
        tile.contractId = undefined;
        tile.currentLoadKw = 0;
      }
    }
  }
}

/**
 * Monthly SLA evaluation, tiered penalty calculation (10% -> 30% -> 100% + damages),
 * forced churn after 2 consecutive major breaches, contract expiration, and counter reset.
 */
export function settleContractsMonthly(state: SimulationState): ContractMonthlySettlement {
  let revenueUsd = 0;
  let penaltyUsd = 0;
  let reputationDelta = 0;
  const churnedContractIds: string[] = [];
  const expiredContractIds: string[] = [];

  for (const contract of state.contracts) {
    if (!contract.isActive) continue;

    const uptime = clamp(
      1 - contract.downtimeSecondsThisMonth / SECONDS_PER_MONTH,
      0,
      1,
    );
    contract.currentMonthUptime = uptime;

    let contractPenalty = 0;

    if (uptime >= contract.slaTarget) {
      contract.consecutiveBreachMonths = 0;
      reputationDelta += 0.5;
    } else {
      const allowedUnavailability = Math.max(1e-7, 1 - contract.slaTarget);
      const actualUnavailability = 1 - uptime;
      const breachMultiple = actualUnavailability / allowedUnavailability;
      const severity = getBreachSeverityMultiplier(contract.clientType);

      if (breachMultiple <= 2.0) {
        // Tier 1 minor SLA breach: 10% credit
        contractPenalty = contract.monthlyRevenueUsd * 0.1;
        reputationDelta -= 1.5;
      } else if (breachMultiple <= 5.0) {
        // Tier 2 moderate/major SLA breach: 30% credit
        contractPenalty = contract.monthlyRevenueUsd * 0.3;
        contract.consecutiveBreachMonths += 1;
        reputationDelta -= 4.0;
      } else {
        // Tier 3 severe SLA breach: 100% monthly fee + liquidated damages
        contractPenalty = contract.monthlyRevenueUsd * (1.0 + 0.25 * severity);
        contract.consecutiveBreachMonths += 1;
        reputationDelta -= 7.0 * Math.min(2.0, severity / 1.5);
      }
    }

    contract.penaltyUsdThisMonth = contractPenalty;
    revenueUsd += contract.monthlyRevenueUsd;
    penaltyUsd += contractPenalty;

    // 2 consecutive major breaches -> forced customer churn
    if (contract.consecutiveBreachMonths >= 2) {
      contract.isActive = false;
      churnedContractIds.push(contract.id);
      releaseContractRacks(state, contract.id, contract.assignedRackIds);
      reputationDelta -= 6.0;
    } else {
      contract.remainingMonths -= 1;
      if (contract.remainingMonths <= 0) {
        contract.isActive = false;
        expiredContractIds.push(contract.id);
        releaseContractRacks(state, contract.id, contract.assignedRackIds);
      }
    }

    // Reset monthly SLA counters for the upcoming billing cycle
    contract.downtimeSecondsThisMonth = 0;
    contract.currentMonthUptime = 1.0;
    contract.penaltyUsdThisMonth = 0;
  }

  // Prune expired offers from the marketplace
  state.contractOffers = state.contractOffers.filter(
    (offer) => offer.expiresAtDay > state.totalElapsedDays,
  );

  // Cap net monthly reputation gain so reputation grows organically
  const boundedRepDelta = clamp(reputationDelta, -25, 4);
  state.reputation = clamp(state.reputation + boundedRepDelta, 0, 100);

  return {
    revenueUsd,
    penaltyUsd,
    churnedContractIds,
    expiredContractIds,
    reputationDelta: boundedRepDelta,
  };
}

/**
 * Daily Slow Tick hardware aging, Arrhenius thermal degradation, MTBF failure roll,
 * solar dust buildup, and SMR refueling schedule.
 *
 * Simplified Arrhenius Law: lambda(T) = lambda0 * 2^(max(0, T - T_opt) / 10)
 */
export function stepHardwareDegradationSlowTick(
  state: SimulationState,
  rng: () => number,
): DegradationResult {
  const newlyFailedEntityIds: string[] = [];
  const preventiveCandidateIds: string[] = [];

  // 1. Data Hall internal entities (racks, cooling units, hall power infra)
  for (const hall of Object.values(state.halls)) {
    for (const tile of hall.tiles) {
      tile.ageDays += 1;

      let optimalTempC = 30;
      let lifespanDays = 12 * 365;
      let baseMtbfHours = 65_000;
      let isPassive = false;

      if (tile.kind === 'rack') {
        const spec = RACK_CATALOG_BY_ID[tile.catalogId];
        optimalTempC = spec?.optimalTempC ?? 24;
        lifespanDays = (spec?.lifespanYears ?? 5) * 365;
        baseMtbfHours = spec?.baseMtbfHours ?? 25_000;
      } else if (
        tile.kind === 'crac' ||
        tile.kind === 'crah' ||
        tile.kind === 'cdu' ||
        tile.kind === 'immersion_hx'
      ) {
        const spec = INTERNAL_COOLING_BY_ID[tile.catalogId];
        optimalTempC = spec ? Math.max(24, spec.coolantSupplyTempC) : 28;
        lifespanDays = 10 * 365;
        baseMtbfHours = 45_000;
      } else if (tile.kind === 'ups' || tile.kind === 'pdu') {
        optimalTempC = 28;
        lifespanDays = 12 * 365;
        baseMtbfHours = 60_000;
      } else {
        // Passive infrastructure (busway, pipes, containment doors, sensors, docks)
        isPassive = true;
        optimalTempC = 40;
        lifespanDays = 25 * 365;
        baseMtbfHours = 250_000;
      }

      if (tile.isOffline) continue;

      const tempExcess = Math.max(0, tile.tempC - optimalTempC);
      const arrheniusFactor = Math.pow(2, Math.min(6, tempExcess / 10));
      const loadFactor =
        tile.ratedKw > 0
          ? 0.5 + 0.5 * clamp(tile.currentLoadKw / tile.ratedKw, 0, 1.5)
          : 0.65;

      const dailyWear = (100 / lifespanDays) * loadFactor * arrheniusFactor;
      tile.health = Math.max(0, tile.health - dailyWear);

      // Daily stochastic MTBF failure probability under Arrhenius acceleration
      const lambda0 = 24 / Math.max(1000, baseMtbfHours);
      const ageRiskMult = 1 + Math.max(0, (100 - tile.health) / 50);
      const healthyDamping = tile.health > 85 && tempExcess <= 3 ? 0.25 : 1.0;
      const lambdaT = lambda0 * arrheniusFactor * loadFactor * ageRiskMult * healthyDamping;
      const failProb = isPassive ? 0 : 1 - Math.exp(-lambdaT);

      if (tile.health <= 0 || (!isPassive && rng() < failProb)) {
        tile.isOffline = true;
        tile.currentLoadKw = 0;
        tile.health = Math.min(tile.health, 15);
        newlyFailedEntityIds.push(tile.id);
      } else if (!isPassive && tile.health < 25) {
        preventiveCandidateIds.push(tile.id);
      }
    }
  }

  // 2. Campus macro buildings (power plants, chillers, substations, halls)
  const ambientTempC = state.weather.dryBulbC;

  for (const b of state.buildings) {
    if (b.constructionRemainingDays > 0) continue;

    b.ageDays += 1;

    // Solar panel dust accumulation (higher in desert)
    if (b.kind === 'solar_array') {
      const dustRate = state.siteId === 'desert' ? 0.008 : 0.003;
      b.dustPenalty = clamp(b.dustPenalty + dustRate, 0, 0.4);
    }

    // SMR 24-month periodic nuclear fuel cycle (14-day planned refuel outage)
    if (b.kind === 'smr') {
      if (b.smrRefuelRemainingDays && b.smrRefuelRemainingDays > 0) {
        b.smrRefuelRemainingDays = Math.max(0, b.smrRefuelRemainingDays - 1);
      } else if (b.ageDays > 0 && b.ageDays % 720 === 0) {
        b.smrRefuelRemainingDays = 14;
      }
    }

    if (b.isOffline) continue;

    const isStaticStructure =
      b.kind === 'data_hall' ||
      b.kind === 'green_park' ||
      b.kind === 'sound_barrier' ||
      b.kind === 'staff_lounge' ||
      b.kind === 'rd_center' ||
      b.kind === 'security_gate' ||
      b.kind === 'drone_pad';

    const optimalTempC = 32;
    const tempExcess = Math.max(0, ambientTempC - optimalTempC);
    const arrheniusFactor = Math.pow(2, Math.min(4, tempExcess / 10));
    const loadFactor =
      b.ratedKw > 0
        ? 0.45 + 0.55 * clamp(b.currentLoadKw / b.ratedKw, 0, 1.5)
        : 0.5;
    const lifespanDays = isStaticStructure ? 30 * 365 : 15 * 365;

    const dailyWear = (100 / lifespanDays) * loadFactor * arrheniusFactor;
    b.health = Math.max(0, b.health - dailyWear);

    if (isStaticStructure) continue;

    const baseMtbfHours = b.kind === 'smr' ? 180_000 : 85_000;
    const lambda0 = 24 / baseMtbfHours;
    const ageRiskMult = 1 + Math.max(0, (100 - b.health) / 45);
    const healthyDamping = b.health > 80 && tempExcess <= 5 ? 0.2 : 1.0;
    const lambdaT = lambda0 * arrheniusFactor * loadFactor * ageRiskMult * healthyDamping;
    const failProb = 1 - Math.exp(-lambdaT);

    if (b.health <= 0 || rng() < failProb) {
      b.isOffline = true;
      b.currentLoadKw = 0;
      b.health = Math.min(b.health, 15);
      newlyFailedEntityIds.push(b.id);
    } else if (b.health < 25) {
      preventiveCandidateIds.push(b.id);
    }
  }

  return {
    newlyFailedEntityIds,
    preventiveCandidateIds,
  };
}
