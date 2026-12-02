import {
  CAMPUS_SUPPORT_BY_ID,
  EXTERNAL_COOLING_BY_ID,
  HALL_INFRA_BY_ID,
  INITIAL_UNLOCKED_TECH_IDS,
  INTERNAL_COOLING_BY_ID,
  POWER_FACILITY_BY_ID,
  RACK_CATALOG_BY_ID,
  SITE_CATALOG,
  STAFF_ROLE_CATALOG,
} from '../catalog';
import {
  createInitialFinance,
  createInitialPowerMarket,
  createInitialWeather,
  generateContractOffers,
} from '../economy';
import { evaluateCampusNoise, evaluateNetwork, evaluatePowerDag } from '../physics';
import type {
  CampusBuilding,
  DataContract,
  DataHallGrid,
  EraId,
  HallTileEntity,
  SimulationState,
  SiteId,
  StaffMember,
} from '../types';
import { updateAutonomyMetrics } from './agents';
import { createDefaultAiPolicies } from './aiPolicy';
import { createRng } from './rng';

/**
 * Allocates a clean DataHallGrid with all 10 TypedArrays sized to width * height.
 */
export function createDataHallGrid(
  hallId: string,
  name: string,
  buildingId: string,
  era: EraId,
  width: number,
  height: number,
  ambientC: number,
): DataHallGrid {
  const size = Math.max(1, width * height);
  const initialAirTemp = Math.max(18, Math.min(24, ambientC));

  const airTemp = new Float32Array(size);
  airTemp.fill(initialAirTemp);

  const coolantTemp = new Float32Array(size);
  coolantTemp.fill(18);

  return {
    hallId,
    name,
    buildingId,
    era,
    width,
    height,
    isSealedLightsOut: false,
    inertGasActive: false,
    airTemp,
    airflowX: new Float32Array(size),
    airflowY: new Float32Array(size),
    containmentMask: new Uint8Array(size),
    coolantTemp,
    coolantFlow: new Float32Array(size),
    pipeLeakMask: new Uint8Array(size),
    buswayMask: new Uint8Array(size),
    powerBusA: new Uint8Array(size),
    powerBusB: new Uint8Array(size),
    tiles: [],
    hallTier: 1,
    avgTemp: initialAirTemp,
    maxTemp: initialAirTemp,
    itLoadKw: 0,
    coolingLoadKw: 0,
    overheadKw: 0,
    pue: 1.0,
    fireTiles: [],
    leakTiles: [],
    sensorCoveragePct: 0,
    robotCoveragePct: 0,
    autonomyPct: 0,
    networkBandwidthGbps: era >= 2 ? 400 : 100,
    networkUsedGbps: 0,
  };
}

/**
 * Creates an immediately alive, visually interesting Era 1 starter campus on `siteId`.
 */
export function createNewGame(siteId: SiteId, seed = 20260401): SimulationState {
  const site = SITE_CATALOG[siteId];
  const rng = createRng(seed);
  const weather = createInitialWeather(site);
  const powerMarket = createInitialPowerMarket(site, rng);
  const finance = createInitialFinance(site);

  // Starter Era 1 Campus Buildings
  const subSpec = POWER_FACILITY_BY_ID['substation_10mw'];
  const upsSpec = POWER_FACILITY_BY_ID['ups_lead_1mw'];
  const dieselSpec = POWER_FACILITY_BY_ID['diesel_gen_2mw'];
  const chillerSpec = EXTERNAL_COOLING_BY_ID['air_chiller_500kw'];
  const loungeSpec = CAMPUS_SUPPORT_BY_ID['staff_lounge'];
  const hallSpec = CAMPUS_SUPPORT_BY_ID['data_hall_s1'];

  const cx = Math.floor(site.initialGridWidth / 2);
  const cy = Math.floor(site.initialGridHeight / 2);

  const buildings: CampusBuilding[] = [
    {
      id: 'bldg_sub_a',
      kind: 'grid_substation',
      catalogId: subSpec.id,
      name: '수전 변전소 A (10MW)',
      x: cx - 7,
      y: cy - 4,
      width: subSpec.width,
      height: subSpec.height,
      ratedKw: subSpec.ratedKw,
      currentLoadKw: 0,
      health: 100,
      ageDays: 0,
      autonomyLevel: 1,
      busGroup: 'A',
      isTripped: false,
      isOffline: false,
      isOnFire: false,
      fuelStock: 0,
      fuelCapacity: 0,
      constructionRemainingDays: 0,
      noiseDb: subSpec.noiseDb,
      waterUseLPerKwh: 0,
      dustPenalty: 0,
    },
    {
      id: 'bldg_ups_a',
      kind: 'ups_bank',
      catalogId: upsSpec.id,
      name: 'UPS 뱅크 A (1MW)',
      x: cx - 7,
      y: cy + 1,
      width: upsSpec.width,
      height: upsSpec.height,
      ratedKw: upsSpec.ratedKw,
      currentLoadKw: 0,
      health: 100,
      ageDays: 0,
      autonomyLevel: 1,
      busGroup: 'A',
      isTripped: false,
      isOffline: false,
      isOnFire: false,
      fuelStock: 0,
      fuelCapacity: 0,
      constructionRemainingDays: 0,
      noiseDb: upsSpec.noiseDb,
      waterUseLPerKwh: 0,
      dustPenalty: 0,
      storageMwh: upsSpec.storageMwh,
      currentSocMwh: upsSpec.storageMwh,
    },
    {
      id: 'bldg_diesel_1',
      kind: 'diesel_gen',
      catalogId: dieselSpec.id,
      name: '비상 디젤 발전기 #1',
      x: cx + 2,
      y: cy - 4,
      width: dieselSpec.width,
      height: dieselSpec.height,
      ratedKw: dieselSpec.ratedKw,
      currentLoadKw: 0,
      health: 100,
      ageDays: 0,
      autonomyLevel: 1,
      busGroup: 'A',
      isTripped: false,
      isOffline: false,
      isOnFire: false,
      fuelStock: 1000,
      fuelCapacity: 1000,
      constructionRemainingDays: 0,
      noiseDb: dieselSpec.noiseDb,
      waterUseLPerKwh: 0,
      dustPenalty: 0,
    },
    {
      id: 'bldg_chiller_1',
      kind: 'air_chiller',
      catalogId: chillerSpec.id,
      name: '공랭 칠러 #1 (500kW)',
      x: cx - 2,
      y: cy - 4,
      width: chillerSpec.width,
      height: chillerSpec.height,
      ratedKw: chillerSpec.heatRejectionKw,
      currentLoadKw: 0,
      health: 100,
      ageDays: 0,
      autonomyLevel: 1,
      busGroup: 'SHARED',
      isTripped: false,
      isOffline: false,
      isOnFire: false,
      fuelStock: 0,
      fuelCapacity: 0,
      constructionRemainingDays: 0,
      noiseDb: chillerSpec.noiseDb,
      waterUseLPerKwh: chillerSpec.waterUseLPerKwh,
      dustPenalty: 0,
    },
    {
      id: 'bldg_lounge_1',
      kind: 'staff_lounge',
      catalogId: loungeSpec.id,
      name: '중앙 제어실 & 휴게동',
      x: cx - 7,
      y: cy + 4,
      width: loungeSpec.width,
      height: loungeSpec.height,
      ratedKw: 0,
      currentLoadKw: 0,
      health: 100,
      ageDays: 0,
      autonomyLevel: 1,
      busGroup: 'SHARED',
      isTripped: false,
      isOffline: false,
      isOnFire: false,
      fuelStock: 0,
      fuelCapacity: 0,
      constructionRemainingDays: 0,
      noiseDb: 40,
      waterUseLPerKwh: 0,
      dustPenalty: 0,
    },
    {
      id: 'bldg_hall_a',
      kind: 'data_hall',
      catalogId: hallSpec.id,
      name: 'Data Hall A',
      x: cx - 2,
      y: cy,
      width: hallSpec.width,
      height: hallSpec.height,
      ratedKw: 0,
      currentLoadKw: 0,
      health: 100,
      ageDays: 0,
      autonomyLevel: 1,
      busGroup: 'SHARED',
      isTripped: false,
      isOffline: false,
      isOnFire: false,
      fuelStock: 0,
      fuelCapacity: 0,
      constructionRemainingDays: 0,
      noiseDb: 48,
      waterUseLPerKwh: 0,
      dustPenalty: 0,
      linkedHallId: 'hall-a',
    },
  ];

  // Urban zoning enforces strict 50 dB nighttime boundary limits; include starter acoustic shielding
  if (siteId === 'urban') {
    const barrierSpec = CAMPUS_SUPPORT_BY_ID['sound_barrier'];
    const parkSpec = CAMPUS_SUPPORT_BY_ID['green_park'];
    buildings.push(
      {
        id: 'bldg_barrier_starter_n',
        kind: 'sound_barrier',
        catalogId: barrierSpec.id,
        name: '초기 흡음 방음벽 (북측)',
        x: cx - 2,
        y: cy - 5,
        width: barrierSpec.width,
        height: barrierSpec.height,
        ratedKw: 0,
        currentLoadKw: 0,
        health: 100,
        ageDays: 0,
        autonomyLevel: 1,
        busGroup: 'SHARED',
        isTripped: false,
        isOffline: false,
        isOnFire: false,
        fuelStock: 0,
        fuelCapacity: 0,
        constructionRemainingDays: 0,
        noiseDb: 0,
        waterUseLPerKwh: 0,
        dustPenalty: 0,
      },
      {
        id: 'bldg_park_starter_e',
        kind: 'green_park',
        catalogId: parkSpec.id,
        name: '완충 녹지대 (동측)',
        x: cx + 7,
        y: cy - 4,
        width: parkSpec.width,
        height: parkSpec.height,
        ratedKw: 0,
        currentLoadKw: 0,
        health: 100,
        ageDays: 0,
        autonomyLevel: 1,
        busGroup: 'SHARED',
        isTripped: false,
        isOffline: false,
        isOnFire: false,
        fuelStock: 0,
        fuelCapacity: 0,
        constructionRemainingDays: 0,
        noiseDb: 0,
        waterUseLPerKwh: 0,
        dustPenalty: 0,
      },
      {
        id: 'bldg_park_starter_w',
        kind: 'green_park',
        catalogId: parkSpec.id,
        name: '완충 녹지대 (서측)',
        x: cx - 12,
        y: cy - 4,
        width: parkSpec.width,
        height: parkSpec.height,
        ratedKw: 0,
        currentLoadKw: 0,
        health: 100,
        ageDays: 0,
        autonomyLevel: 1,
        busGroup: 'SHARED',
        isTripped: false,
        isOffline: false,
        isOnFire: false,
        fuelStock: 0,
        fuelCapacity: 0,
        constructionRemainingDays: 0,
        noiseDb: 0,
        waterUseLPerKwh: 0,
        dustPenalty: 0,
      },
    );
  }

  // Starter Data Hall A (20x20 grid)
  const hallA = createDataHallGrid('hall-a', 'Data Hall A', 'bldg_hall_a', 1, 20, 20, weather.dryBulbC);
  const cracSpec = INTERNAL_COOLING_BY_ID['crac_40kw'];
  const pduSpec = HALL_INFRA_BY_ID['hall_pdu_500kw'];
  const buswaySpec = HALL_INFRA_BY_ID['hall_busway_tile'];
  const rackSpec = RACK_CATALOG_BY_ID['rack_colo_5kw'];

  const starterContractId = 'contract_starter_1';
  const starterRackIds: string[] = [];

  // 2 CRAC units blowing cool air across the hall
  const crac1: HallTileEntity = {
    id: 'tile_crac_1',
    kind: 'crac',
    catalogId: cracSpec.id,
    x: 4,
    y: 2,
    width: cracSpec.width,
    height: cracSpec.height,
    rotation: 180,
    busGroup: 'A',
    health: 100,
    ageDays: 0,
    tempC: 20,
    throttledRatio: 0,
    isOffline: false,
    isOnFire: false,
    hasLeak: false,
    ratedKw: cracSpec.coolingCapacityKw,
    currentLoadKw: cracSpec.ratedPowerKw,
    busAConnected: true,
    busBConnected: false,
    coolantConnected: false,
  };
  const crac2: HallTileEntity = {
    id: 'tile_crac_2',
    kind: 'crac',
    catalogId: cracSpec.id,
    x: 11,
    y: 2,
    width: cracSpec.width,
    height: cracSpec.height,
    rotation: 180,
    busGroup: 'A',
    health: 100,
    ageDays: 0,
    tempC: 20,
    throttledRatio: 0,
    isOffline: false,
    isOnFire: false,
    hasLeak: false,
    ratedKw: cracSpec.coolingCapacityKw,
    currentLoadKw: cracSpec.ratedPowerKw,
    busAConnected: true,
    busBConnected: false,
    coolantConnected: false,
  };

  // 1 PDU (Bus A)
  const pdu1: HallTileEntity = {
    id: 'tile_pdu_a1',
    kind: 'pdu',
    catalogId: pduSpec.id,
    x: 8,
    y: 4,
    width: 1,
    height: 1,
    rotation: 0,
    busGroup: 'A',
    health: 100,
    ageDays: 0,
    tempC: 22,
    throttledRatio: 0,
    isOffline: false,
    isOnFire: false,
    hasLeak: false,
    ratedKw: pduSpec.ratedKw,
    currentLoadKw: 30,
    busAConnected: true,
    busBConnected: false,
    coolantConnected: false,
  };
  hallA.tiles.push(crac1, crac2, pdu1);
  hallA.powerBusA[4 * hallA.width + 8] = 1;

  // Busway A column along x = 8, y = 5..12
  for (let y = 5; y <= 12; y++) {
    const idx = y * hallA.width + 8;
    hallA.buswayMask[idx] = 1;
    hallA.powerBusA[idx] = 1;
    hallA.tiles.push({
      id: `tile_busway_a_${y}`,
      kind: 'busway',
      catalogId: buswaySpec.id,
      x: 8,
      y,
      width: 1,
      height: 1,
      rotation: 0,
      busGroup: 'A',
      health: 100,
      ageDays: 0,
      tempC: 22,
      throttledRatio: 0,
      isOffline: false,
      isOnFire: false,
      hasLeak: false,
      ratedKw: buswaySpec.ratedKw,
      currentLoadKw: 0,
      busAConnected: true,
      busBConnected: false,
      coolantConnected: false,
    });
  }

  // 6 Standard 5kW Colocation Racks (30 kW total IT load) aligned along Busway A
  for (let i = 0; i < 6; i++) {
    const ry = 6 + i;
    const rackId = `tile_rack_starter_${i + 1}`;
    starterRackIds.push(rackId);
    hallA.tiles.push({
      id: rackId,
      kind: 'rack',
      catalogId: rackSpec.id,
      x: 8,
      y: ry,
      width: 1,
      height: 1,
      rotation: 0,
      busGroup: 'A',
      health: 100,
      ageDays: 0,
      tempC: 22,
      throttledRatio: 0,
      isOffline: false,
      isOnFire: false,
      hasLeak: false,
      contractId: starterContractId,
      ratedKw: rackSpec.itPowerKw,
      currentLoadKw: rackSpec.itPowerKw,
      busAConnected: true,
      busBConnected: false,
      coolantConnected: false,
    });
  }

  // Starter Active Colocation Contract (30 kW)
  const starterContract: DataContract = {
    id: starterContractId,
    clientName: 'Hanbit Web Systems',
    clientType: 'COLOCATION',
    requiredTier: 1,
    slaTarget: 0.99671,
    maxLatencyMs: null,
    contractedItKw: 30,
    requiredDensityKw: 5,
    drCurtailableRatio: 0,
    requiresRe100: false,
    monthlyRevenueUsd: 30 * 260,
    durationMonths: 24,
    remainingMonths: 24,
    downtimeSecondsThisMonth: 0,
    currentMonthUptime: 1.0,
    penaltyUsdThisMonth: 0,
    consecutiveBreachMonths: 0,
    assignedRackIds: starterRackIds,
    isActive: true,
  };

  // 2 Starter Staff (1 Rack Tech + 1 MEP Engineer)
  const rackTechSpec = STAFF_ROLE_CATALOG.rack_tech;
  const mepSpec = STAFF_ROLE_CATALOG.mep_engineer;
  const starterStaff: StaffMember[] = [
    {
      id: 'staff_starter_1',
      name: '김민수 (랙 테크니션)',
      role: 'rack_tech',
      skillLevel: 2,
      monthlySalaryUsd: rackTechSpec.monthlySalaryUsd,
      shift: 'day',
      onDuty: true,
      fatigue: 5,
      location: 'hall',
      hallId: 'hall-a',
      x: 4,
      y: 8,
      path: [],
      state: 'idle',
      assignedWorkOrderId: null,
    },
    {
      id: 'staff_starter_2',
      name: '이서연 (MEP 엔지니어)',
      role: 'mep_engineer',
      skillLevel: 2,
      monthlySalaryUsd: mepSpec.monthlySalaryUsd,
      shift: 'day',
      onDuty: true,
      fatigue: 5,
      location: 'campus',
      x: 5,
      y: 10,
      path: [],
      state: 'idle',
      assignedWorkOrderId: null,
    },
  ];

  const state: SimulationState = {
    schemaVersion: 1,
    rngSeed: seed >>> 0,
    siteId,
    site,

    totalSimSeconds: 0,
    fastTickCount: 0,
    mediumTickCount: 0,
    slowTickCount: 0,
    macroTickCount: 0,

    gameYear: 2002,
    gameMonth: 1,
    gameDay: 1,
    gameHour: 8,
    gameMinute: 0,
    totalElapsedDays: 0,

    speed: 1,
    paused: false,

    campusWidth: site.initialGridWidth,
    campusHeight: site.initialGridHeight,
    purchasedParcels: 0,

    buildings,
    halls: {
      'hall-a': hallA,
    },

    powerDag: {
      nodes: [],
      edges: [],
      topologyVersion: 0,
      busALoadKw: 0,
      busACapacityKw: 0,
      busAUtilization: 0,
      busBLoadKw: 0,
      busBCapacityKw: 0,
      busBUtilization: 0,
      is2NRedundant: false,
      effectiveCampusTier: 1,
      failoverActive: false,
      failedBus: null,
      totalItKw: 30,
      totalCoolingKw: 0,
      totalPowerLossKw: 0,
      totalLightingHvacKw: 0,
      campusPue: 1.8,
      powerBalanceErrorPct: 0,
    },
    powerMarket,
    contracts: [starterContract],
    contractOffers: [],
    staff: starterStaff,
    robots: [],
    workOrders: [],
    aiPolicies: createDefaultAiPolicies(),
    research: {
      unlockedTechIds: [...INITIAL_UNLOCKED_TECH_IDS],
      activeTechId: null,
      researchPoints: 0,
      researchPointsPerDay: 5,
      progressPoints: 0,
      currentEra: 1,
    },
    weather,
    regulation: {
      communityTrust: 65,
      noiseBoundaryDb: 45,
      noiseViolationDays: 0,
      expansionFrozenDays: 0,
      carbonTaxPerTon: 30,
      re100Mandated: false,
      incidentFreeDays: 0,
      smrLicenseStage: 0,
      smrLicensed: false,
      districtHeatingActive: false,
      cumulativeCarbonTons: 0,
      cumulativeWaterLiters: 0,
      waterQuotaRatio: 1.0,
    },
    finance,
    activeIncidents: [],
    eventCooldowns: {},
    alerts: [
      {
        id: 'alert_welcome_0',
        tick: 0,
        gameDateLabel: '2002-01-01 08:00',
        severity: 'info',
        category: 'autonomy',
        title: `SOVEREIGN GRID 가동 — ${site.nameKo}`,
        message:
          'Data Hall A (30kW 코로케이션) 가동을 시작했습니다. 신규 계약을 수주하고 전력·냉각 인프라를 확장하세요!',
        acknowledged: false,
      },
    ],
    certTracker: {
      consecutiveDays: 0,
      gridImportKwhWindow: 0,
      humanInterventionsWindow: 0,
      minSlaWindow: 1.0,
      avgPueWindow: 1.8,
      netCarbonTonsWindow: 0,
      activeItMw: 0.03,
      isCertified: false,
      lastResetReason: null,
      sandboxMode: false,
      dailyHistory: [],
    },

    totalItKw: 30,
    campusWue: 0,
    dcAutonomyPct: 0,
    powerAutonomyPct: 0,
    overallAutonomyPct: 0,
    reputation: 70,
    gpuPriceMultiplier: 1.0,
    aiContractPriceMultiplier: 1.0,

    gameOver: false,
    gameOverReason: null,
  };

  // Generate 4 fresh starter contract offers ready to bid
  state.contractOffers = generateContractOffers(state, rng, 4);

  // Run initial physics evaluations so every HUD metric is valid from frame 0
  state.powerDag = evaluatePowerDag(state, { forceRebuild: true });
  state.totalItKw = state.powerDag.totalItKw;
  const noiseRes = evaluateCampusNoise(state);
  state.regulation.noiseBoundaryDb = noiseRes.boundaryDb;
  evaluateNetwork(state);
  updateAutonomyMetrics(state);

  return state;
}
