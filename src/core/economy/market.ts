import { POWER_FACILITY_BY_ID } from '../catalog';
import type {
  CampusBuilding,
  PPAContract,
  PowerMarketHistoryPoint,
  PowerMarketState,
  SeasonId,
  SimulationState,
  SiteConfig,
} from '../types';
import { computeSelfGeneration } from './generation';

export interface PowerMarketStepResult {
  spotCostUsd: number;
  ppaCostUsd: number;
  exportRevenueUsd: number;
  drRevenueUsd: number;
  fuelCostUsd: number;
  carbonTons: number;
  gridImportKwh: number;
  gridExportKwh: number;
  powerBalanceErrorPct: number;
}

const DT_HOURS = 0.25; // 15-minute medium tick
const BESS_ROUND_TRIP_EFF = 0.88;
const BESS_ONE_WAY_EFF = Math.sqrt(BESS_ROUND_TRIP_EFF);
const GRID_CARBON_TONS_PER_MWH = 0.38;
const MIN_SPOT_PRICE = -0.05;
const MAX_SPOT_PRICE = 1.5;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function formatHourLabel(hourFloat: number): string {
  const normalized = ((hourFloat % 24) + 24) % 24;
  const h = Math.floor(normalized);
  const m = Math.round((normalized - h) * 60) % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function isBuildingOperational(b: CampusBuilding): boolean {
  return (
    b.constructionRemainingDays <= 0 &&
    !b.isTripped &&
    !b.isOffline &&
    !b.isOnFire &&
    b.health > 0
  );
}

/**
 * Models a realistic 15-minute Duck Curve spot electricity price ($/kWh):
 * - Low/negative prices on sunny spring/autumn middays (solar oversupply)
 * - Sharp evening ramp spike 17:00-21:00 as solar sets and demand peaks
 * - Extreme 5x-10x spikes during Heat Dome or Polar Vortex events
 */
function computeDuckCurveSpotPrice(params: {
  basePrice: number;
  solarMultiplier: number;
  hourOfDay: number;
  season: SeasonId;
  dryBulbC: number;
  solarIrradiance: number;
  heatDomeActive: boolean;
  polarVortexActive: boolean;
  drActive: boolean;
  noiseJitter: number; // roughly -1..+1
}): number {
  const {
    basePrice,
    solarMultiplier,
    hourOfDay,
    season,
    dryBulbC,
    solarIrradiance,
    heatDomeActive,
    polarVortexActive,
    drActive,
    noiseJitter,
  } = params;

  const h = ((hourOfDay % 24) + 24) % 24;

  // Baseline diurnal multiplier (Duck Curve)
  let curveMult: number;
  if (h < 5) {
    // Deep night trough
    curveMult = 0.62 + 0.08 * Math.cos(((h - 2.5) / 5) * Math.PI);
  } else if (h < 9.5) {
    // Morning business ramp
    const t = (h - 5) / 4.5;
    curveMult = 0.66 + 0.44 * Math.sin((t * Math.PI) / 2);
  } else if (h < 16) {
    // Midday solar belly (deeper with high irradiance and solar-rich grids)
    const bellyCenter = 1 - Math.abs(h - 13) / 3.5;
    const bellyShape = clamp(bellyCenter, 0, 1);
    const solarDepress = solarIrradiance * (0.45 + 0.35 * solarMultiplier) * bellyShape;
    curveMult = 1.04 - solarDepress;
  } else if (h < 21.5) {
    // Evening Duck-neck ramp spike (peaks around 19:00)
    const peakDist = (h - 19) / 2.2;
    const eveningSpike = Math.exp(-peakDist * peakDist);
    curveMult = 1.05 + 1.15 * eveningSpike;
  } else {
    // Late evening cool-down
    const t = (h - 21.5) / 2.5;
    curveMult = 1.05 - 0.38 * t;
  }

  let price = basePrice * curveMult;

  // Mild-weather spring/autumn sunny midday oversupply -> can push spot price negative (-$0.05/kWh)
  const isShoulderSeason = season === 'spring' || season === 'autumn';
  if (isShoulderSeason && h >= 10.5 && h <= 15.0 && solarIrradiance > 0.65 && !heatDomeActive && !polarVortexActive) {
    const excessSolar = (solarIrradiance - 0.65) / 0.35;
    const dip = (0.04 + 0.045 * solarMultiplier) * excessSolar;
    price -= dip;
  }

  // Temperature-driven HVAC load surge
  if (dryBulbC > 30) {
    price += (dryBulbC - 30) * 0.012;
  } else if (dryBulbC < 0) {
    price += -dryBulbC * 0.008;
  }

  // Extreme climate grid stress: 5x-10x scarcity pricing
  if (heatDomeActive) {
    const afternoonPeak = h >= 13 && h <= 21 ? 1.35 : 0.9;
    price = Math.max(price, basePrice) * (5.5 + 2.8 * afternoonPeak);
  }
  if (polarVortexActive) {
    const winterPeak = h >= 7 && h <= 10 || (h >= 17 && h <= 21) ? 1.3 : 0.9;
    price = Math.max(price, basePrice) * (5.0 + 2.5 * winterPeak);
  }

  // Active DR scarcity premium
  if (drActive) {
    price = Math.max(price * 1.45, price + 0.18);
  }

  // Market noise jitter (±7%)
  const volatility = Math.max(0.006, Math.abs(price) * 0.07);
  price += noiseJitter * volatility;

  return Number(clamp(price, MIN_SPOT_PRICE, MAX_SPOT_PRICE).toFixed(4));
}

function estimateFutureIrradiance(hourOfDay: number, season: SeasonId): number {
  const seasonalWave =
    season === 'summer' ? 0.9 : season === 'winter' ? -0.9 : 0.05;
  const halfDay = 6.0 + seasonalWave * 1.5;
  const sunrise = 13 - halfDay;
  const sunset = 13 + halfDay;
  const h = ((hourOfDay % 24) + 24) % 24;
  if (h <= sunrise || h >= sunset) return 0;
  const u = (h - sunrise) / (sunset - sunrise);
  const seasonalElev = 0.78 + 0.22 * ((seasonalWave + 1) * 0.5);
  return clamp(Math.pow(Math.sin(Math.PI * u), 1.35) * seasonalElev * 0.9, 0, 1);
}

function buildForecast48Ticks(
  site: SiteConfig,
  startHour: number,
  season: SeasonId,
  dryBulbC: number,
  heatDomeActive: boolean,
  polarVortexActive: boolean,
  drRemainingTicks: number,
): number[] {
  const forecast: number[] = [];
  for (let i = 1; i <= 48; i++) {
    const h = (startHour + i * DT_HOURS) % 24;
    const irr = estimateFutureIrradiance(h, season);
    // Decay extreme anomaly expectation gracefully beyond immediate window
    const price = computeDuckCurveSpotPrice({
      basePrice: site.baseSpotPricePerKwh,
      solarMultiplier: site.solarMultiplier,
      hourOfDay: h,
      season,
      dryBulbC,
      solarIrradiance: irr,
      heatDomeActive: heatDomeActive && i <= 24,
      polarVortexActive: polarVortexActive && i <= 24,
      drActive: drRemainingTicks >= i,
      noiseJitter: 0,
    });
    forecast.push(price);
  }
  return forecast;
}

function createStarterPPAs(site: SiteConfig): PPAContract[] {
  const base = site.baseSpotPricePerKwh;
  return [
    {
      id: 'ppa_starter_solar',
      providerName: 'Helios Utility Solar Partners',
      source: 'solar',
      contractedMw: 5,
      fixedPricePerKwh: Number(Math.max(0.04, base * 0.82).toFixed(4)),
      isRe100: true,
      durationMonths: 24,
      remainingMonths: 24,
      takeOrPayMinRatio: 0.75,
      monthlyPenaltyUsd: 0,
      cumulativeSavingsUsd: 0,
    },
    {
      id: 'ppa_starter_wind',
      providerName: 'Zephyr Offshore Wind Co-op',
      source: 'wind',
      contractedMw: 8,
      fixedPricePerKwh: Number(Math.max(0.045, base * 0.88).toFixed(4)),
      isRe100: true,
      durationMonths: 36,
      remainingMonths: 36,
      takeOrPayMinRatio: 0.8,
      monthlyPenaltyUsd: 0,
      cumulativeSavingsUsd: 0,
    },
    {
      id: 'ppa_starter_nuclear',
      providerName: 'Sovereign Baseload Nuclear Corp',
      source: 'nuclear',
      contractedMw: 15,
      fixedPricePerKwh: Number(Math.max(0.052, base * 0.94).toFixed(4)),
      isRe100: true,
      durationMonths: 48,
      remainingMonths: 48,
      takeOrPayMinRatio: 0.85,
      monthlyPenaltyUsd: 0,
      cumulativeSavingsUsd: 0,
    },
  ];
}

/**
 * Populates an immediately rich 24h Power Market state (48-tick history + 48-tick forecast + 3 PPAs).
 */
export function createInitialPowerMarket(
  site: SiteConfig,
  rng: () => number,
): PowerMarketState {
  const startHour = 8.0;
  const season: SeasonId = 'winter';
  const history48Ticks: PowerMarketHistoryPoint[] = [];

  for (let i = 47; i >= 0; i--) {
    const h = (startHour - i * DT_HOURS + 24) % 24;
    const irr = estimateFutureIrradiance(h, season);
    const jitter = (rng() - 0.5) * 2;
    const spot = computeDuckCurveSpotPrice({
      basePrice: site.baseSpotPricePerKwh,
      solarMultiplier: site.solarMultiplier,
      hourOfDay: h,
      season,
      dryBulbC: site.avgDryBulbC - 4,
      solarIrradiance: irr,
      heatDomeActive: false,
      polarVortexActive: false,
      drActive: false,
      noiseJitter: jitter,
    });
    history48Ticks.push({
      tick: -i,
      hourLabel: formatHourLabel(h),
      spotPricePerKwh: spot,
      totalDemandMw: 0.06,
      selfGenMw: 0,
      bessSocPct: 0,
      gridImportMw: 0.06,
      gridExportMw: 0,
    });
  }

  const currentSpotPricePerKwh =
    history48Ticks[history48Ticks.length - 1]?.spotPricePerKwh ?? site.baseSpotPricePerKwh;
  const forecastNext48Ticks = buildForecast48Ticks(
    site,
    startHour,
    season,
    site.avgDryBulbC - 4,
    false,
    false,
    0,
  );

  return {
    currentSpotPricePerKwh,
    history48Ticks,
    forecastNext48Ticks,
    activePPAs: [],
    availablePPAs: createStarterPPAs(site),
    activeDREvent: null,
    gridBlackoutRemainingTicks: 0,
    gridCapacityMw: site.initialGridLimitMw,
    gridExpansionTargetMw: null,
    gridExpansionRemainingDays: 0,
    bessSocMwh: 0,
    bessCapacityMwh: 0,
    bessMaxPowerMw: 0,
    bessMode: 'auto',
    drCurtailmentRatio: 0,
    drAutoBidEnabled: false,
    gridImportKw: 0,
    gridExportKw: 0,
    selfGenKw: 0,
    bessNetDischargeKw: 0,
    totalDemandKw: 0,
    selfSufficiencyPct: 0,
    cumulativeGridExportRevenue: 0,
    cumulativeDrRevenue: 0,
    cumulativeGridImportCost: 0,
  };
}

/**
 * Curtails excess self-generation in reverse merit order (expensive/fossil first)
 * so supply matches demand cleanly without wasting fuel or causing balance errors.
 */
function curtailSelfGeneration(
  state: SimulationState,
  curtailKw: number,
  dtHours: number,
): { savedFuelCostUsd: number; savedCarbonTons: number; actualCurtailedKw: number } {
  const order: CampusBuilding['kind'][] = [
    'diesel_gen',
    'gas_turbine',
    'sofc',
    'smr',
    'wind_turbine',
    'solar_array',
    'geothermal',
  ];

  let remaining = curtailKw;
  let savedFuelCostUsd = 0;
  let savedCarbonTons = 0;

  for (const kind of order) {
    if (remaining <= 1e-6) break;
    for (const b of state.buildings) {
      if (remaining <= 1e-6) break;
      if (b.kind !== kind || b.currentLoadKw <= 0) continue;

      const cut = Math.min(b.currentLoadKw, remaining);
      b.currentLoadKw = Math.max(0, b.currentLoadKw - cut);
      remaining -= cut;

      const catalog = POWER_FACILITY_BY_ID[b.catalogId];
      if (catalog) {
        const mwhCut = (cut * dtHours) / 1000;
        savedFuelCostUsd += mwhCut * catalog.fuelCostPerMwhUsd;
        savedCarbonTons += mwhCut * catalog.carbonTonsPerMwh;
      }
    }
  }

  return {
    savedFuelCostUsd,
    savedCarbonTons,
    actualCurtailedKw: curtailKw - remaining,
  };
}

/**
 * Executes one 15-minute Medium Tick of the Energy Market, BESS dispatch,
 * strict power balance conservation, PPA/Spot/Export/DR settlement.
 */
export function stepPowerMarketMediumTick(
  state: SimulationState,
  rng: () => number,
): PowerMarketStepResult {
  const { site, weather, powerMarket: pm } = state;

  // Roll over monthly market accumulators at the very start of a new month (after Macro Tick)
  if (state.mediumTickCount > 1 && (state.mediumTickCount - 1) % (96 * 30) === 0) {
    state.finance.monthlyPowerCostUsd = 0;
    state.finance.monthlyDrAndExportUsd = 0;
  }

  const isBlackout = pm.gridBlackoutRemainingTicks > 0;
  const isDrActive = Boolean(pm.activeDREvent?.active);

  // 1. Compute 15-minute Spot Price ($/kWh)
  const noiseJitter = (rng() - 0.5) * 2;
  const spotPrice = computeDuckCurveSpotPrice({
    basePrice: site.baseSpotPricePerKwh,
    solarMultiplier: site.solarMultiplier,
    hourOfDay: weather.hourOfDay,
    season: weather.season,
    dryBulbC: weather.dryBulbC,
    solarIrradiance: weather.solarIrradiance,
    heatDomeActive: weather.heatDomeActive,
    polarVortexActive: weather.polarVortexActive,
    drActive: isDrActive,
    noiseJitter,
  });
  pm.currentSpotPricePerKwh = spotPrice;

  // 2. Compute on-site self-generation (0.25h)
  const genResult = computeSelfGeneration(state, DT_HOURS);
  let selfGenKw = genResult.totalSelfGenKw;
  let fuelCostUsd = genResult.fuelCostUsd;
  let genCarbonTons = genResult.carbonTons;

  // 3. Determine grid substation import & bidirectional export limits
  let substationImportCapKw = 0;
  let exportCapKw = 0;
  for (const b of state.buildings) {
    if (!isBuildingOperational(b)) continue;
    if (b.kind === 'grid_substation' || b.kind === 'hv_substation') {
      substationImportCapKw += b.ratedKw;
      const cat = POWER_FACILITY_BY_ID[b.catalogId];
      if (b.kind === 'hv_substation' || cat?.bidirectionalExport) {
        exportCapKw += b.ratedKw;
      }
    }
  }
  const gridLimitKw = Math.max(0, pm.gridCapacityMw * 1000);
  const gridCapKw = isBlackout ? 0 : Math.min(substationImportCapKw, gridLimitKw);
  exportCapKw = isBlackout ? 0 : Math.min(exportCapKw, gridLimitKw);
  const canBidirectionalExport = exportCapKw > 0;

  // 4. Compute campus IT + PUE base demand
  const totalItKw = Math.max(0, state.totalItKw);
  const pue = Math.max(1, state.powerDag.campusPue || 1.5);
  const baseDemandKw = totalItKw * pue;

  // 5. Aggregate BESS buildings and solve BESS charge / discharge
  const bessBuildings: CampusBuilding[] = [];
  let bessCapacityMwh = 0;
  let bessMaxPowerKw = 0;
  let bessSocMwh = 0;

  for (const b of state.buildings) {
    if (b.kind !== 'bess') continue;
    if (!isBuildingOperational(b)) {
      b.currentLoadKw = 0;
      continue;
    }
    const cat = POWER_FACILITY_BY_ID[b.catalogId];
    const cap = b.storageMwh ?? cat?.storageMwh ?? 40;
    const soc = clamp(b.currentSocMwh ?? cap * 0.5, 0, cap);
    b.storageMwh = cap;
    b.currentSocMwh = soc;
    bessBuildings.push(b);
    bessCapacityMwh += cap;
    bessMaxPowerKw += b.ratedKw;
    bessSocMwh += soc;
  }

  pm.bessCapacityMwh = bessCapacityMwh;
  pm.bessMaxPowerMw = bessMaxPowerKw / 1000;

  let bessChargeKw = 0;
  let bessDischargeKw = 0;

  if (bessCapacityMwh > 0 && bessMaxPowerKw > 0) {
    const maxDischargeBySocKw = (bessSocMwh * BESS_ONE_WAY_EFF * 1000) / DT_HOURS;
    const maxDischargeKw = Math.max(0, Math.min(bessMaxPowerKw, maxDischargeBySocKw));

    const headroomMwh = Math.max(0, bessCapacityMwh - bessSocMwh);
    const maxChargeBySpaceKw = ((headroomMwh / BESS_ONE_WAY_EFF) * 1000) / DT_HOURS;
    // Also limit charging power to available supply headroom (self-gen + grid - baseDemand)
    const supplyHeadroomKw = Math.max(0, selfGenKw + gridCapKw - baseDemandKw);
    const maxChargeKw = Math.max(
      0,
      Math.min(bessMaxPowerKw, maxChargeBySpaceKw, supplyHeadroomKw),
    );

    const deficitBeforeBessKw = Math.max(0, baseDemandKw - selfGenKw);
    const surplusBeforeBessKw = Math.max(0, selfGenKw - baseDemandKw);

    switch (pm.bessMode) {
      case 'standby':
        break;
      case 'charge': {
        bessChargeKw = maxChargeKw;
        break;
      }
      case 'discharge': {
        const exportAllowance = canBidirectionalExport && spotPrice > 0 ? exportCapKw : 0;
        bessDischargeKw = Math.min(maxDischargeKw, deficitBeforeBessKw + exportAllowance);
        break;
      }
      case 'peak_shave': {
        const shaveThresholdKw = gridCapKw * 0.75;
        if (isBlackout || isDrActive) {
          bessDischargeKw = Math.min(maxDischargeKw, deficitBeforeBessKw);
        } else if (deficitBeforeBessKw > shaveThresholdKw) {
          bessDischargeKw = Math.min(maxDischargeKw, deficitBeforeBessKw - shaveThresholdKw);
        } else if (surplusBeforeBessKw > 0) {
          bessChargeKw = Math.min(maxChargeKw, surplusBeforeBessKw);
        } else if (spotPrice < site.baseSpotPricePerKwh * 0.85) {
          const gridChargeHeadroom = Math.max(0, shaveThresholdKw - deficitBeforeBessKw);
          bessChargeKw = Math.min(maxChargeKw, gridChargeHeadroom);
        }
        break;
      }
      case 'auto': {
        if (isBlackout) {
          bessDischargeKw = Math.min(maxDischargeKw, deficitBeforeBessKw);
        } else if (isDrActive || spotPrice > site.baseSpotPricePerKwh * 1.35) {
          // Arbitrage export when spot spikes high and bidirectional HV substation exists
          const exportArbitrage =
            canBidirectionalExport && spotPrice > site.baseSpotPricePerKwh * 1.65
              ? exportCapKw
              : 0;
          bessDischargeKw = Math.min(maxDischargeKw, deficitBeforeBessKw + exportArbitrage);
        } else if (spotPrice < site.baseSpotPricePerKwh * 0.65 || spotPrice < 0) {
          // Charge aggressively on cheap or negative spot prices
          bessChargeKw = maxChargeKw;
        } else if (surplusBeforeBessKw > 0) {
          // Store excess self-generation rather than curtailing
          bessChargeKw = Math.min(maxChargeKw, surplusBeforeBessKw);
        }
        break;
      }
    }

    // Update individual BESS SoCs and loads
    if (bessChargeKw > 0 && headroomMwh > 0) {
      const storedDeltaMwh = (bessChargeKw * DT_HOURS * BESS_ONE_WAY_EFF) / 1000;
      for (const b of bessBuildings) {
        const cap = b.storageMwh ?? 40;
        const bHeadroom = Math.max(0, cap - (b.currentSocMwh ?? 0));
        const share = bHeadroom / headroomMwh;
        b.currentSocMwh = clamp((b.currentSocMwh ?? 0) + storedDeltaMwh * share, 0, cap);
        b.currentLoadKw = bessChargeKw * share;
      }
      bessSocMwh = clamp(bessSocMwh + storedDeltaMwh, 0, bessCapacityMwh);
    } else if (bessDischargeKw > 0 && bessSocMwh > 0) {
      const drawnDeltaMwh = (bessDischargeKw * DT_HOURS) / (BESS_ONE_WAY_EFF * 1000);
      for (const b of bessBuildings) {
        const cap = b.storageMwh ?? 40;
        const bSoc = b.currentSocMwh ?? 0;
        const share = bSoc / bessSocMwh;
        b.currentSocMwh = clamp(bSoc - drawnDeltaMwh * share, 0, cap);
        b.currentLoadKw = bessDischargeKw * share;
      }
      bessSocMwh = clamp(bessSocMwh - drawnDeltaMwh, 0, bessCapacityMwh);
    } else {
      for (const b of bessBuildings) {
        b.currentLoadKw = 0;
      }
    }
  }

  pm.bessSocMwh = bessSocMwh;

  // 6. Strict Power Balance Conservation
  const totalDemandKw = baseDemandKw + bessChargeKw;
  const netBeforeGrid = selfGenKw + bessDischargeKw - totalDemandKw;

  let gridImportKw = 0;
  let gridExportKw = 0;
  let upsDischargeKw = 0;

  if (netBeforeGrid >= 0) {
    gridImportKw = 0;
    // Only export to grid when bidirectional substation exists and price is positive
    gridExportKw = canBidirectionalExport && spotPrice > 0 ? Math.min(netBeforeGrid, exportCapKw) : 0;
    const excessToCurtailKw = netBeforeGrid - gridExportKw;

    if (excessToCurtailKw > 1e-6) {
      const curtailed = curtailSelfGeneration(state, excessToCurtailKw, DT_HOURS);
      selfGenKw = Math.max(0, selfGenKw - curtailed.actualCurtailedKw);
      fuelCostUsd = Math.max(0, fuelCostUsd - curtailed.savedFuelCostUsd);
      genCarbonTons = Math.max(0, genCarbonTons - curtailed.savedCarbonTons);

      // If any excess remains (e.g. from BESS discharge without export), trim discharge cleanly
      const leftover = excessToCurtailKw - curtailed.actualCurtailedKw;
      if (leftover > 1e-6) {
        bessDischargeKw = Math.max(0, bessDischargeKw - leftover);
      }
    }
  } else {
    const deficitKw = -netBeforeGrid;
    gridExportKw = 0;

    if (isBlackout) {
      gridImportKw = 0;
      // Engage UPS banks to bridge remaining deficit during grid blackout
      let remainingDeficit = deficitKw;
      for (const b of state.buildings) {
        if (remainingDeficit <= 1e-6) break;
        if (b.kind !== 'ups_bank' || !isBuildingOperational(b)) continue;
        const cat = POWER_FACILITY_BY_ID[b.catalogId];
        const capMwh = b.storageMwh ?? cat?.storageMwh ?? 0.25;
        const socMwh = clamp(b.currentSocMwh ?? capMwh, 0, capMwh);
        const maxUpsKw = Math.min(b.ratedKw, (socMwh * 1000) / DT_HOURS);
        const takeKw = Math.min(remainingDeficit, maxUpsKw);
        if (takeKw > 0) {
          b.storageMwh = capMwh;
          b.currentSocMwh = Math.max(0, socMwh - (takeKw * DT_HOURS) / 1000);
          b.currentLoadKw = takeKw;
          upsDischargeKw += takeKw;
          remainingDeficit -= takeKw;
        }
      }
    } else {
      gridImportKw = Math.min(deficitKw, gridCapKw);
      // Recharge any depleted UPS banks gently while grid is healthy
      for (const b of state.buildings) {
        if (b.kind !== 'ups_bank' || !isBuildingOperational(b)) continue;
        const cat = POWER_FACILITY_BY_ID[b.catalogId];
        const capMwh = b.storageMwh ?? cat?.storageMwh ?? 0.25;
        b.storageMwh = capMwh;
        if (b.currentSocMwh === undefined) {
          b.currentSocMwh = capMwh;
        } else if (b.currentSocMwh < capMwh) {
          b.currentSocMwh = Math.min(capMwh, b.currentSocMwh + capMwh * 0.25);
        }
      }
    }
  }

  const totalSupplyKw =
    selfGenKw + bessDischargeKw + upsDischargeKw + gridImportKw - gridExportKw;
  const powerBalanceErrorPct =
    (Math.abs(totalSupplyKw - totalDemandKw) / Math.max(1, totalDemandKw)) * 100;

  // 7. Financial Settlement (PPA + Spot + Export + DR) & Carbon Accounting
  const gridImportKwh = gridImportKw * DT_HOURS;
  const gridExportKwh = gridExportKw * DT_HOURS;

  let remainingImportKwh = gridImportKwh;
  let ppaCostUsd = 0;
  let re100PpaKwh = 0;

  for (const ppa of pm.activePPAs) {
    const ppaMaxKwh = Math.max(0, ppa.contractedMw * 1000 * DT_HOURS);
    const usedKwh = Math.min(remainingImportKwh, ppaMaxKwh);
    remainingImportKwh -= usedKwh;

    ppaCostUsd += usedKwh * ppa.fixedPricePerKwh;
    ppa.cumulativeSavingsUsd += usedKwh * (spotPrice - ppa.fixedPricePerKwh);

    if (ppa.isRe100) {
      re100PpaKwh += usedKwh;
    }

    // Take-or-Pay minimum obligation penalty
    const minTakeKwh = ppaMaxKwh * clamp(ppa.takeOrPayMinRatio, 0, 1);
    if (usedKwh < minTakeKwh) {
      const shortfallKwh = minTakeKwh - usedKwh;
      const takeOrPayPenalty = shortfallKwh * ppa.fixedPricePerKwh * 0.5;
      ppa.monthlyPenaltyUsd += takeOrPayPenalty;
      ppaCostUsd += takeOrPayPenalty;
    }
  }

  // Remaining grid import settles at spot price (can be negative revenue when spot < 0!)
  const spotCostUsd = remainingImportKwh * spotPrice;

  // Export VPP revenue
  const exportRevenueUsd = gridExportKwh * Math.max(0, spotPrice);

  // Active Demand Response (DR) settlement (3x-8x spot payout)
  let drRevenueUsd = 0;
  if (pm.activeDREvent && pm.activeDREvent.active) {
    const dr = pm.activeDREvent;
    let curtailedItKw = 0;
    const requestedRatio = clamp(pm.drCurtailmentRatio, 0, 0.8);
    for (const c of state.contracts) {
      if (!c.isActive) continue;
      curtailedItKw += c.contractedItKw * Math.min(requestedRatio, c.drCurtailableRatio);
    }

    // Reduction combines curtailed IT+PUE load plus on-site self-gen & BESS displacing grid draw
    const achievedReductionKw = Math.max(
      0,
      curtailedItKw * pue + selfGenKw + bessDischargeKw,
    );
    const achievedReductionMw = achievedReductionKw / 1000;
    dr.achievedReductionMw = Number(achievedReductionMw.toFixed(3));

    // Compensate up to 125% of target reduction at rewardMultiplier * effective spot price
    const creditedMw = Math.min(achievedReductionMw, dr.targetReductionMw * 1.25);
    const drKwh = creditedMw * 1000 * DT_HOURS;
    const drBasePrice = Math.max(site.baseSpotPricePerKwh, spotPrice);
    drRevenueUsd = drKwh * drBasePrice * clamp(dr.rewardMultiplier, 3, 8);
    dr.estimatedPayoutUsd += drRevenueUsd;

    dr.remainingTicks = Math.max(0, dr.remainingTicks - 1);
    if (dr.remainingTicks <= 0) {
      dr.active = false;
    }
  }

  // Decrement blackout timer
  if (pm.gridBlackoutRemainingTicks > 0) {
    pm.gridBlackoutRemainingTicks = Math.max(0, pm.gridBlackoutRemainingTicks - 1);
  }

  // Carbon emissions: on-site thermal generation + non-RE100 utility grid import
  const nonRe100ImportMwh = Math.max(0, gridImportKwh - re100PpaKwh) / 1000;
  const gridCarbonTons = nonRe100ImportMwh * GRID_CARBON_TONS_PER_MWH;
  const totalCarbonTons = genCarbonTons + gridCarbonTons;
  state.regulation.cumulativeCarbonTons += totalCarbonTons;

  // Apply real-time cashflow & monthly finance accumulators
  const totalPowerExpense = spotCostUsd + ppaCostUsd + fuelCostUsd;
  const totalMarketIncome = exportRevenueUsd + drRevenueUsd;
  state.finance.monthlyPowerCostUsd += totalPowerExpense;
  state.finance.monthlyDrAndExportUsd += totalMarketIncome;
  state.finance.cashUsd += totalMarketIncome - totalPowerExpense;

  // 8. Update PowerMarketState & PowerDagSummary telemetry
  pm.gridImportKw = gridImportKw;
  pm.gridExportKw = gridExportKw;
  pm.selfGenKw = selfGenKw;
  pm.bessNetDischargeKw = bessDischargeKw - bessChargeKw;
  pm.totalDemandKw = totalDemandKw;
  pm.selfSufficiencyPct =
    baseDemandKw > 1e-3
      ? clamp(((baseDemandKw - gridImportKw) / baseDemandKw) * 100, 0, 100)
      : selfGenKw > 0
        ? 100
        : 0;
  pm.cumulativeGridExportRevenue += exportRevenueUsd;
  pm.cumulativeDrRevenue += drRevenueUsd;
  pm.cumulativeGridImportCost += spotCostUsd + ppaCostUsd;
  state.powerDag.powerBalanceErrorPct = powerBalanceErrorPct;

  // 9. Update rolling 48-tick history & 48-tick forecast
  const bessSocPct = bessCapacityMwh > 0 ? (bessSocMwh / bessCapacityMwh) * 100 : 0;
  pm.history48Ticks.push({
    tick: state.mediumTickCount,
    hourLabel: formatHourLabel(weather.hourOfDay),
    spotPricePerKwh: spotPrice,
    totalDemandMw: Number((totalDemandKw / 1000).toFixed(3)),
    selfGenMw: Number((selfGenKw / 1000).toFixed(3)),
    bessSocPct: Number(bessSocPct.toFixed(1)),
    gridImportMw: Number((gridImportKw / 1000).toFixed(3)),
    gridExportMw: Number((gridExportKw / 1000).toFixed(3)),
  });
  if (pm.history48Ticks.length > 48) {
    pm.history48Ticks.splice(0, pm.history48Ticks.length - 48);
  }

  pm.forecastNext48Ticks = buildForecast48Ticks(
    site,
    weather.hourOfDay,
    weather.season,
    weather.dryBulbC,
    weather.heatDomeActive,
    weather.polarVortexActive,
    pm.activeDREvent?.active ? pm.activeDREvent.remainingTicks : 0,
  );

  return {
    spotCostUsd,
    ppaCostUsd,
    exportRevenueUsd,
    drRevenueUsd,
    fuelCostUsd,
    carbonTons: totalCarbonTons,
    gridImportKwh,
    gridExportKwh,
    powerBalanceErrorPct,
  };
}
