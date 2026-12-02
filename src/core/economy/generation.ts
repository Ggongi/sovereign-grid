import { POWER_FACILITY_BY_ID } from '../catalog';
import type { CampusBuilding, SimulationState } from '../types';

export interface SelfGenerationResult {
  totalSelfGenKw: number;
  byBuildingKw: Record<string, number>;
  fuelCostUsd: number;
  carbonTons: number;
  renewableKw: number;
  zeroCarbonKw: number;
}

const WIND_CUT_IN_MS = 3;
const WIND_RATED_MS = 12;
const WIND_CUT_OUT_MS = 25;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function isGeneratorOperational(b: CampusBuilding): boolean {
  return (
    b.constructionRemainingDays <= 0 &&
    !b.isTripped &&
    !b.isOffline &&
    !b.isOnFire &&
    b.health > 0
  );
}

/**
 * Textbook cubic wind turbine power curve:
 * 0 below 3 m/s, cubic ramp from 3..12 m/s, rated 1.0 from 12..25 m/s, 0 at >= 25 m/s.
 */
function windPowerCurveFactor(windSpeedMs: number): number {
  if (windSpeedMs < WIND_CUT_IN_MS || windSpeedMs >= WIND_CUT_OUT_MS) {
    return 0;
  }
  if (windSpeedMs >= WIND_RATED_MS) {
    return 1;
  }
  const v3 = windSpeedMs * windSpeedMs * windSpeedMs;
  const vIn3 = WIND_CUT_IN_MS * WIND_CUT_IN_MS * WIND_CUT_IN_MS;
  const vRated3 = WIND_RATED_MS * WIND_RATED_MS * WIND_RATED_MS;
  return clamp((v3 - vIn3) / (vRated3 - vIn3), 0, 1);
}

/**
 * Computes available utility substation capacity (kW) to inform emergency/peaker dispatch.
 */
function getEffectiveGridImportCapKw(state: SimulationState): number {
  if (state.powerMarket.gridBlackoutRemainingTicks > 0) {
    return 0;
  }
  let subCapKw = 0;
  for (const b of state.buildings) {
    if (
      (b.kind === 'grid_substation' || b.kind === 'hv_substation') &&
      isGeneratorOperational(b)
    ) {
      subCapKw += b.ratedKw;
    }
  }
  return Math.min(subCapKw, Math.max(0, state.powerMarket.gridCapacityMw * 1000));
}

/**
 * Evaluates all on-site generation buildings over `dtHours` (e.g., 0.25h for 15-min Medium Tick).
 * Updates each generator's `currentLoadKw` (and `fuelStock` for diesel) and returns totals.
 */
export function computeSelfGeneration(
  state: SimulationState,
  dtHours: number,
): SelfGenerationResult {
  const dt = Math.max(0, dtHours);
  const byBuildingKw: Record<string, number> = {};
  let totalSelfGenKw = 0;
  let fuelCostUsd = 0;
  let carbonTons = 0;
  let renewableKw = 0;
  let zeroCarbonKw = 0;

  const { site, weather, powerMarket, regulation } = state;
  const pue = Math.max(1, state.powerDag.campusPue || 1.5);
  const campusBaseDemandKw = Math.max(0, state.totalItKw) * pue;
  const gridCapKw = getEffectiveGridImportCapKw(state);
  const isBlackout = powerMarket.gridBlackoutRemainingTicks > 0;
  const isDrActive = Boolean(powerMarket.activeDREvent?.active);
  const spotPrice = powerMarket.currentSpotPricePerKwh;

  // Separate dispatch order:
  // Pass 1: Zero-carbon & renewable baseload/intermittent (solar, wind, geothermal, smr, sofc)
  // Pass 2: Dispatchable thermal peakers (gas_turbine)
  // Pass 3: Emergency backup (diesel_gen)
  const gasTurbines: CampusBuilding[] = [];
  const dieselGens: CampusBuilding[] = [];

  for (const b of state.buildings) {
    const isGenKind =
      b.kind === 'solar_array' ||
      b.kind === 'wind_turbine' ||
      b.kind === 'geothermal' ||
      b.kind === 'smr' ||
      b.kind === 'sofc' ||
      b.kind === 'gas_turbine' ||
      b.kind === 'diesel_gen';

    if (!isGenKind) continue;

    if (!isGeneratorOperational(b)) {
      b.currentLoadKw = 0;
      byBuildingKw[b.id] = 0;
      continue;
    }

    if (b.kind === 'gas_turbine') {
      gasTurbines.push(b);
      continue;
    }
    if (b.kind === 'diesel_gen') {
      dieselGens.push(b);
      continue;
    }

    const catalog = POWER_FACILITY_BY_ID[b.catalogId];
    const healthFactor = clamp(b.health / 100, 0, 1);
    let outputKw = 0;

    switch (b.kind) {
      case 'solar_array': {
        const dust = clamp(b.dustPenalty, 0, 0.8);
        outputKw =
          b.ratedKw * site.solarMultiplier * weather.solarIrradiance * (1 - dust) * healthFactor;
        renewableKw += outputKw;
        zeroCarbonKw += outputKw;
        break;
      }
      case 'wind_turbine': {
        const curve = windPowerCurveFactor(weather.windSpeedMs);
        outputKw = b.ratedKw * curve * site.windMultiplier * healthFactor;
        renewableKw += outputKw;
        zeroCarbonKw += outputKw;
        break;
      }
      case 'geothermal': {
        // 24/7 zero-carbon baseload (~92% capacity factor)
        outputKw = b.ratedKw * 0.92 * healthFactor;
        renewableKw += outputKw;
        zeroCarbonKw += outputKw;
        break;
      }
      case 'smr': {
        // 24/7 zero-carbon baseload (96% availability), pauses during periodic refuel
        const isRefueling = (b.smrRefuelRemainingDays ?? 0) > 0;
        outputKw = isRefueling ? 0 : b.ratedKw * 0.96 * healthFactor;
        zeroCarbonKw += outputKw;
        break;
      }
      case 'sofc': {
        // Dispatchable clean baseload (SOFC + CCUS: low carbon, steady 24/7)
        const hasFuel = b.fuelCapacity <= 0 || b.fuelStock > 0;
        outputKw = hasFuel ? b.ratedKw * 0.92 * healthFactor : 0;
        break;
      }
    }

    outputKw = Math.max(0, outputKw);
    b.currentLoadKw = outputKw;
    byBuildingKw[b.id] = outputKw;
    totalSelfGenKw += outputKw;

    if (outputKw > 0 && catalog) {
      const mwh = (outputKw * dt) / 1000;
      fuelCostUsd += mwh * catalog.fuelCostPerMwhUsd;
      carbonTons += mwh * catalog.carbonTonsPerMwh;
    }
  }

  // Pass 2: Natural Gas Turbines (dispatchable base/peaker)
  for (const b of gasTurbines) {
    const catalog = POWER_FACILITY_BY_ID[b.catalogId];
    const healthFactor = clamp(b.health / 100, 0, 1);
    const maxKw = b.ratedKw * healthFactor;
    const fuelCostPerMwh = catalog?.fuelCostPerMwhUsd ?? 78;
    const carbonPerMwh = catalog?.carbonTonsPerMwh ?? 0.42;
    const marginalCostPerKwh = (fuelCostPerMwh + carbonPerMwh * regulation.carbonTaxPerTon) / 1000;

    const deficitAfterBase = Math.max(0, campusBaseDemandKw - totalSelfGenKw);
    const gridExceeded = deficitAfterBase > gridCapKw;
    const economicallyProfitable = spotPrice >= marginalCostPerKwh;
    const shouldDispatch = isBlackout || isDrActive || gridExceeded || economicallyProfitable;

    let outputKw = 0;
    if (shouldDispatch && maxKw > 0) {
      if (isBlackout || isDrActive || economicallyProfitable) {
        // Run to cover deficit (or full output if spot price is significantly above marginal cost)
        const desiredKw =
          spotPrice > marginalCostPerKwh * 1.25 ? maxKw : Math.min(maxKw, deficitAfterBase);
        outputKw = Math.max(0, desiredKw);
      } else if (gridExceeded) {
        outputKw = Math.min(maxKw, deficitAfterBase - gridCapKw);
      }
    }

    b.currentLoadKw = outputKw;
    byBuildingKw[b.id] = outputKw;
    totalSelfGenKw += outputKw;

    if (outputKw > 0) {
      const mwh = (outputKw * dt) / 1000;
      fuelCostUsd += mwh * fuelCostPerMwh;
      carbonTons += mwh * carbonPerMwh;
    }
  }

  // Pass 3: Emergency Diesel Generators
  // Only dispatch during grid blackout, DR emergency, or when grid capacity is exceeded
  for (const b of dieselGens) {
    const catalog = POWER_FACILITY_BY_ID[b.catalogId];
    const healthFactor = clamp(b.health / 100, 0, 1);
    const maxKw = b.ratedKw * healthFactor;
    const deficit = Math.max(0, campusBaseDemandKw - totalSelfGenKw);
    const gridExceeded = deficit > gridCapKw;
    const emergencyNeeded = isBlackout || isDrActive || gridExceeded;

    let outputKw = 0;
    if (emergencyNeeded && maxKw > 0 && b.fuelStock > 0) {
      const desiredKw = isBlackout || isDrActive ? Math.min(maxKw, deficit) : Math.min(maxKw, deficit - gridCapKw);

      if (desiredKw > 0) {
        // Unit-agnostic 24-hour full-load autonomy fuel burn model
        const tankCap = b.fuelCapacity > 0 ? b.fuelCapacity : Math.max(100, b.fuelStock);
        const fullLoadBurnPerHour = tankCap / 24;
        const neededFuel = (desiredKw / Math.max(1, b.ratedKw)) * fullLoadBurnPerHour * dt;

        if (neededFuel <= b.fuelStock) {
          outputKw = desiredKw;
          b.fuelStock = Math.max(0, b.fuelStock - neededFuel);
        } else {
          // Partial output limited by remaining fuel in tank
          const fuelFraction = b.fuelStock / Math.max(1e-9, neededFuel);
          outputKw = desiredKw * clamp(fuelFraction, 0, 1);
          b.fuelStock = 0;
        }
      }
    }

    b.currentLoadKw = outputKw;
    byBuildingKw[b.id] = outputKw;
    totalSelfGenKw += outputKw;

    if (outputKw > 0) {
      const mwh = (outputKw * dt) / 1000;
      fuelCostUsd += mwh * (catalog?.fuelCostPerMwhUsd ?? 260);
      carbonTons += mwh * (catalog?.carbonTonsPerMwh ?? 0.85);
    }
  }

  return {
    totalSelfGenKw,
    byBuildingKw,
    fuelCostUsd,
    carbonTons,
    renewableKw,
    zeroCarbonKw,
  };
}
