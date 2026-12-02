import { describe, expect, it } from 'vitest';
import {
  createNewGame,
  createRng,
  evaluatePowerDag,
  POWER_FACILITY_BY_ID,
  stepPowerMarketMediumTick,
  stepWeather,
  type CampusBuilding,
  type SimulationState,
} from '@/core';

function addPowerBuilding(
  state: SimulationState,
  catalogId: string,
  id: string,
  x: number,
  y: number,
  overrides: Partial<CampusBuilding> = {},
): CampusBuilding {
  const spec = POWER_FACILITY_BY_ID[catalogId];
  if (!spec) throw new Error(`Unknown power catalogId: ${catalogId}`);
  const b: CampusBuilding = {
    id,
    kind: spec.buildingKind,
    catalogId: spec.id,
    name: spec.nameEn,
    x,
    y,
    width: spec.width,
    height: spec.height,
    ratedKw: spec.ratedKw,
    currentLoadKw: 0,
    health: 100,
    ageDays: 0,
    autonomyLevel: 1,
    busGroup: 'A',
    isTripped: false,
    isOffline: false,
    isOnFire: false,
    fuelStock: spec.fuelType === 'diesel' ? 1000 : 0,
    fuelCapacity: spec.fuelType === 'diesel' ? 1000 : 0,
    constructionRemainingDays: 0,
    noiseDb: spec.noiseDb,
    waterUseLPerKwh: spec.waterUseLPerKwh,
    dustPenalty: 0,
    storageMwh: spec.storageMwh > 0 ? spec.storageMwh : undefined,
    currentSocMwh: spec.storageMwh > 0 ? spec.storageMwh * 0.5 : undefined,
    ...overrides,
  };
  state.buildings.push(b);
  return b;
}

function advanceHour15m(state: SimulationState): void {
  state.gameMinute += 15;
  if (state.gameMinute >= 60) {
    state.gameMinute -= 60;
    state.gameHour += 1;
  }
  if (state.gameHour >= 24) {
    state.gameHour -= 24;
    state.gameDay += 1;
    state.totalElapsedDays += 1;
    state.weather.dayOfYear = ((state.weather.dayOfYear % 365) + 1);
  }
  state.weather.hourOfDay = state.gameHour + state.gameMinute / 60;
  state.mediumTickCount += 1;
}

function assertTickInvariants(
  state: SimulationState,
  res: ReturnType<typeof stepPowerMarketMediumTick>,
): void {
  expect(Number.isFinite(res.powerBalanceErrorPct)).toBe(true);
  expect(res.powerBalanceErrorPct).toBeLessThan(0.01);
  expect(state.powerDag.powerBalanceErrorPct).toBeLessThan(0.01);

  expect(Number.isFinite(state.powerMarket.bessSocMwh)).toBe(true);
  expect(state.powerMarket.bessSocMwh).toBeGreaterThanOrEqual(-1e-6);
  expect(state.powerMarket.bessSocMwh).toBeLessThanOrEqual(
    state.powerMarket.bessCapacityMwh + 1e-6,
  );
  expect(Number.isFinite(state.finance.cashUsd)).toBe(true);
}

describe('Power Balance & Energy Trading — 96+ Medium Ticks (24h+)', () => {
  it('maintains <0.01% power balance error across 96 ticks of pure grid import', () => {
    const state = createNewGame('urban', 2001);
    const rng = createRng(2001);
    state.totalItKw = 2_000;
    state.powerDag.campusPue = 1.6;

    let totalImportKwh = 0;
    for (let tick = 0; tick < 96; tick++) {
      advanceHour15m(state);
      stepWeather(state, rng);
      const res = stepPowerMarketMediumTick(state, rng);
      assertTickInvariants(state, res);
      expect(res.gridImportKwh).toBeGreaterThan(0);
      expect(res.gridExportKwh).toBe(0);
      totalImportKwh += res.gridImportKwh;
    }

    // 2000 kW * 1.6 PUE * 24h = 76,800 kWh
    expect(totalImportKwh).toBeCloseTo(76_800, -1);
  });

  it('maintains <0.01% power balance and BESS SoC bounds during Solar + BESS peak-shaving over 120 ticks', () => {
    const state = createNewGame('desert', 2002);
    const rng = createRng(2002);

    // 6 MW Solar + 10 MW / 40 MWh BESS in peak_shave mode
    addPowerBuilding(state, 'solar_array_2mw', 'solar_1', 2, 2);
    addPowerBuilding(state, 'solar_array_2mw', 'solar_2', 11, 2);
    addPowerBuilding(state, 'solar_array_2mw', 'solar_3', 20, 2);
    addPowerBuilding(state, 'bess_10mw_40mwh', 'bess_1', 2, 12, { currentSocMwh: 20 });

    state.powerMarket.bessMode = 'peak_shave';
    evaluatePowerDag(state, { forceRebuild: true });
    state.totalItKw = 6_000;
    state.powerDag.campusPue = 1.35; // ~8.1 MW base demand (> 75% of 10 MW grid cap)

    let sawSolar = false;
    let sawBessCharge = false;
    let sawBessDischarge = false;

    for (let tick = 0; tick < 120; tick++) {
      advanceHour15m(state);
      stepWeather(state, rng);
      const res = stepPowerMarketMediumTick(state, rng);
      assertTickInvariants(state, res);

      if (state.powerMarket.selfGenKw > 100) sawSolar = true;
      if (state.powerMarket.bessNetDischargeKw < -1) sawBessCharge = true;
      if (state.powerMarket.bessNetDischargeKw > 1) sawBessDischarge = true;
    }

    expect(sawSolar).toBe(true);
    expect(sawBessCharge || sawBessDischarge).toBe(true);
  });

  it('charges BESS on Duck Curve negative / ultra-cheap spring midday spot prices', () => {
    const state = createNewGame('desert', 2003);
    const rng = createRng(2003);

    addPowerBuilding(state, 'bess_10mw_40mwh', 'bess_duck', 2, 2, { currentSocMwh: 4 });
    state.powerMarket.bessMode = 'auto';
    state.totalItKw = 1_000;
    state.powerDag.campusPue = 1.25;

    // Set spring sunny midday window (dayOfYear = 105 -> spring, 11:00..14:30)
    state.weather.season = 'spring';
    state.weather.dayOfYear = 105;
    state.gameMonth = 4;
    state.gameDay = 15;
    state.gameHour = 10;
    state.gameMinute = 45;

    let sawNegativeSpot = false;
    let sawNegativeImportProfit = false;
    const initialSoc = state.powerMarket.bessSocMwh || 4;

    for (let tick = 0; tick < 16; tick++) {
      advanceHour15m(state);
      // Force clear spring midday irradiance so Duck Curve oversupply triggers reliably
      state.weather.season = 'spring';
      state.weather.dryBulbC = 22;
      state.weather.solarIrradiance = 0.96;
      const res = stepPowerMarketMediumTick(state, rng);
      assertTickInvariants(state, res);

      if (state.powerMarket.currentSpotPricePerKwh < 0) {
        sawNegativeSpot = true;
        if (res.spotCostUsd < 0) {
          sawNegativeImportProfit = true;
        }
      }
    }

    expect(sawNegativeSpot).toBe(true);
    expect(sawNegativeImportProfit).toBe(true);
    // BESS charged aggressively during negative-price Duck Curve trough
    expect(state.powerMarket.bessSocMwh).toBeGreaterThan(initialSoc + 5);
  });

  it('pays positive DR revenue during active DR event with up to 80% AI Training curtailment', () => {
    const state = createNewGame('urban', 2004);
    const rng = createRng(2004);

    // Add an active 5 MW AI Training contract (80% DR curtailable) + BESS
    state.contracts.push({
      id: 'contract_ai_dr',
      clientName: 'HyperTrain AI Labs',
      clientType: 'AI_TRAINING',
      requiredTier: 2,
      slaTarget: 0.999,
      maxLatencyMs: null,
      contractedItKw: 5_000,
      requiredDensityKw: 100,
      drCurtailableRatio: 0.8,
      requiresRe100: false,
      monthlyRevenueUsd: 1_500_000,
      durationMonths: 24,
      remainingMonths: 24,
      downtimeSecondsThisMonth: 0,
      currentMonthUptime: 1.0,
      penaltyUsdThisMonth: 0,
      consecutiveBreachMonths: 0,
      assignedRackIds: [],
      isActive: true,
    });
    addPowerBuilding(state, 'bess_10mw_40mwh', 'bess_dr', 2, 2, { currentSocMwh: 25 });

    state.totalItKw = 2_000; // Already curtailed IT load
    state.powerDag.campusPue = 1.2;
    state.powerMarket.drCurtailmentRatio = 0.8;
    state.powerMarket.bessMode = 'auto';
    state.powerMarket.activeDREvent = {
      id: 'dr_test_heat',
      active: true,
      targetReductionMw: 5.0,
      achievedReductionMw: 0,
      rewardMultiplier: 6.0,
      remainingTicks: 12,
      totalTicks: 12,
      estimatedPayoutUsd: 0,
    };

    let totalDrRevenue = 0;
    for (let tick = 0; tick < 12; tick++) {
      advanceHour15m(state);
      stepWeather(state, rng);
      const res = stepPowerMarketMediumTick(state, rng);
      assertTickInvariants(state, res);
      expect(res.drRevenueUsd).toBeGreaterThan(0);
      totalDrRevenue += res.drRevenueUsd;
    }

    expect(totalDrRevenue).toBeGreaterThan(0);
    expect(state.powerMarket.cumulativeDrRevenue).toBeCloseTo(totalDrRevenue, 2);
    expect(state.powerMarket.activeDREvent?.active).toBe(false);
  });

  it('generates positive VPP export revenue when surplus self-gen exports via bidirectional HV substation', () => {
    const state = createNewGame('urban', 2005);
    const rng = createRng(2005);

    // 50 MW Bidirectional HV Substation + 50 MW SMR generating massive clean surplus
    addPowerBuilding(state, 'hv_substation_50mw', 'hv_sub_1', 2, 2);
    addPowerBuilding(state, 'smr_50mw', 'smr_1', 10, 2);
    state.powerMarket.gridCapacityMw = 50;
    state.totalItKw = 5_000;
    state.powerDag.campusPue = 1.1; // 5.5 MW demand vs ~48 MW SMR output -> >40 MW surplus export

    let totalExportRevenue = 0;
    let totalExportKwh = 0;

    for (let tick = 0; tick < 96; tick++) {
      advanceHour15m(state);
      stepWeather(state, rng);
      // Ensure positive spot price during winter/summer (day 1 = winter -> positive spot)
      const res = stepPowerMarketMediumTick(state, rng);
      assertTickInvariants(state, res);
      expect(res.gridImportKwh).toBe(0);
      if (state.powerMarket.currentSpotPricePerKwh > 0) {
        expect(res.gridExportKwh).toBeGreaterThan(0);
        expect(res.exportRevenueUsd).toBeGreaterThan(0);
      }
      totalExportKwh += res.gridExportKwh;
      totalExportRevenue += res.exportRevenueUsd;
    }

    expect(totalExportKwh).toBeGreaterThan(0);
    expect(totalExportRevenue).toBeGreaterThan(0);
    expect(state.powerMarket.cumulativeGridExportRevenue).toBeCloseTo(totalExportRevenue, 2);
  });

  it('bridges a Grid Blackout using Diesel + UPS with 0 grid import and <0.01% balance error', () => {
    const state = createNewGame('urban', 2006);
    const rng = createRng(2006);

    // Starter campus already has 2 MW Diesel (full fuel) + 1 MW UPS (0.25 MWh).
    // Set demand to 1.5 MW so Diesel + UPS cleanly bridge the entire blackout.
    state.totalItKw = 1_000;
    state.powerDag.campusPue = 1.5; // 1.5 MW demand <= 2 MW diesel
    state.powerMarket.gridBlackoutRemainingTicks = 8;

    const diesel = state.buildings.find((b) => b.kind === 'diesel_gen')!;
    const initialFuel = diesel.fuelStock;

    for (let tick = 0; tick < 8; tick++) {
      advanceHour15m(state);
      stepWeather(state, rng);
      const res = stepPowerMarketMediumTick(state, rng);
      assertTickInvariants(state, res);
      expect(res.gridImportKwh).toBe(0);
      expect(res.gridExportKwh).toBe(0);
      expect(state.powerMarket.selfGenKw).toBeGreaterThan(0);
    }

    expect(diesel.fuelStock).toBeLessThan(initialFuel);
    expect(state.powerMarket.gridBlackoutRemainingTicks).toBe(0);

    // Also verify pure UPS bridging when diesel is offline during short 15-min blackout
    diesel.isOffline = true;
    state.totalItKw = 400;
    state.powerDag.campusPue = 1.5; // 600 kW demand <= 1 MW UPS (250 kWh / 0.25h = 1000 kW)
    state.powerMarket.gridBlackoutRemainingTicks = 1;
    const ups = state.buildings.find((b) => b.kind === 'ups_bank')!;
    ups.currentSocMwh = 0.25;

    advanceHour15m(state);
    stepWeather(state, rng);
    const upsRes = stepPowerMarketMediumTick(state, rng);
    assertTickInvariants(state, upsRes);
    expect(upsRes.gridImportKwh).toBe(0);
    expect(ups.currentSocMwh!).toBeLessThan(0.25);
  });
});
