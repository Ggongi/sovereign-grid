import { describe, expect, it } from 'vitest';
import {
  createNewGame,
  evaluatePowerDag,
  POWER_FACILITY_BY_ID,
  simulateBusFault,
  stepCoolingAndWater,
  stepHallThermal,
  type CampusBuilding,
  type HallTileEntity,
  type SimulationState,
} from '@/core';

/**
 * Builds a clean Tier IV 2N redundant campus:
 * - Bus A: 10MW Substation A + 3MW Lithium UPS A + Hall PDU A + Busway A
 * - Bus B: 10MW Substation B + 3MW Lithium UPS B + Hall PDU B + Busway B
 * - Dual-connected SHARED racks carrying <= 50% of per-bus UPS capacity
 */
function buildTier4Campus(): SimulationState {
  const state = createNewGame('urban', 1001);
  const subSpec = POWER_FACILITY_BY_ID['substation_10mw'];
  const upsSpec = POWER_FACILITY_BY_ID['ups_lithium_3mw'];

  // Upgrade Bus A UPS to 3MW and add identical independent Bus B Substation + 3MW UPS
  const upsA = state.buildings.find((b) => b.id === 'bldg_ups_a')!;
  upsA.catalogId = upsSpec.id;
  upsA.ratedKw = upsSpec.ratedKw;
  upsA.storageMwh = upsSpec.storageMwh;
  upsA.currentSocMwh = upsSpec.storageMwh;

  const subB: CampusBuilding = {
    id: 'bldg_sub_b',
    kind: 'grid_substation',
    catalogId: subSpec.id,
    name: '수전 변전소 B (10MW)',
    x: 2,
    y: 2,
    width: subSpec.width,
    height: subSpec.height,
    ratedKw: subSpec.ratedKw,
    currentLoadKw: 0,
    health: 100,
    ageDays: 0,
    autonomyLevel: 1,
    busGroup: 'B',
    isTripped: false,
    isOffline: false,
    isOnFire: false,
    fuelStock: 0,
    fuelCapacity: 0,
    constructionRemainingDays: 0,
    noiseDb: subSpec.noiseDb,
    waterUseLPerKwh: 0,
    dustPenalty: 0,
  };

  const upsB: CampusBuilding = {
    id: 'bldg_ups_b',
    kind: 'ups_bank',
    catalogId: upsSpec.id,
    name: 'UPS 뱅크 B (3MW)',
    x: 8,
    y: 2,
    width: upsSpec.width,
    height: upsSpec.height,
    ratedKw: upsSpec.ratedKw,
    currentLoadKw: 0,
    health: 100,
    ageDays: 0,
    autonomyLevel: 1,
    busGroup: 'B',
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
  };

  state.buildings.push(subB, upsB);

  const hall = state.halls['hall-a'];
  // Add Bus B PDU and Bus B Busway parallel to Bus A along x = 9
  const pduB: HallTileEntity = {
    id: 'tile_pdu_b1',
    kind: 'pdu',
    catalogId: 'hall_pdu_500kw',
    x: 9,
    y: 4,
    width: 1,
    height: 1,
    rotation: 0,
    busGroup: 'B',
    health: 100,
    ageDays: 0,
    tempC: 22,
    throttledRatio: 0,
    isOffline: false,
    isOnFire: false,
    hasLeak: false,
    ratedKw: 500,
    currentLoadKw: 0,
    busAConnected: false,
    busBConnected: true,
    coolantConnected: false,
  };
  hall.tiles.push(pduB);

  for (let y = 5; y <= 12; y++) {
    hall.tiles.push({
      id: `tile_busway_b_${y}`,
      kind: 'busway',
      catalogId: 'hall_busway_tile',
      x: 9,
      y,
      width: 1,
      height: 1,
      rotation: 0,
      busGroup: 'B',
      health: 100,
      ageDays: 0,
      tempC: 22,
      throttledRatio: 0,
      isOffline: false,
      isOnFire: false,
      hasLeak: false,
      ratedKw: 250,
      currentLoadKw: 0,
      busAConnected: false,
      busBConnected: true,
      coolantConnected: false,
    });
  }

  // Dual-connect all racks (busGroup = 'SHARED') with total load well under 50% of 3MW per bus
  for (const tile of hall.tiles) {
    if (tile.kind === 'rack') {
      tile.busGroup = 'SHARED';
      tile.busAConnected = true;
      tile.busBConnected = true;
      tile.currentLoadKw = 15; // 6 * 15 = 90 kW total IT load
      tile.ratedKw = 15;
    }
  }

  evaluatePowerDag(state, { forceRebuild: true });
  return state;
}

describe('Power DAG — 2N Tier IV Failover & PUE Invariants', () => {
  it('survives catastrophic Bus A fault with 0s downtime on a Tier IV 2N campus', () => {
    const state = buildTier4Campus();

    // Verify pre-fault 2N Tier IV posture
    expect(state.powerDag.is2NRedundant).toBe(true);
    expect(state.powerDag.effectiveCampusTier).toBe(4);
    expect(state.powerDag.busAUtilization).toBeLessThanOrEqual(0.5);
    expect(state.powerDag.busBUtilization).toBeLessThanOrEqual(0.5);
    expect(state.powerDag.failoverActive).toBe(false);

    const hall = state.halls['hall-a'];
    const racksBefore = hall.tiles.filter((t) => t.kind === 'rack');
    expect(racksBefore.length).toBeGreaterThan(0);

    // Force Bus A substation + UPS fault
    const fault = simulateBusFault(state, 'A');

    expect(fault.downtimeSeconds).toBe(0);
    expect(fault.survivedFailover).toBe(true);
    expect(fault.affectedRacks).toEqual([]);
    expect(state.powerDag.failoverActive).toBe(true);
    expect(state.powerDag.failedBus).toBe('A');
    expect(state.powerDag.busACapacityKw).toBe(0);
    expect(state.powerDag.busBLoadKw).toBeGreaterThan(0);
    expect(state.powerDag.busBUtilization).toBeLessThanOrEqual(1.0);

    // Every rack remains online and energized via Bus B
    for (const r of racksBefore) {
      expect(r.isOffline).toBe(false);
      expect(r.busBConnected).toBe(true);
    }
  });

  it('survives symmetrical Bus B fault with 0s downtime on a Tier IV 2N campus', () => {
    const state = buildTier4Campus();
    const fault = simulateBusFault(state, 'B');

    expect(fault.downtimeSeconds).toBe(0);
    expect(fault.survivedFailover).toBe(true);
    expect(fault.affectedRacks).toEqual([]);
    expect(state.powerDag.failoverActive).toBe(true);
    expect(state.powerDag.failedBus).toBe('B');
    expect(state.powerDag.busALoadKw).toBeGreaterThan(0);
  });

  it('drops racks offline on a non-redundant (Tier I, Bus A only) hall under Bus A fault', () => {
    const state = createNewGame('urban', 1002);
    // Remove UPS & diesel so it's strictly a Tier I Bus-A-only site
    state.buildings = state.buildings.filter(
      (b) => b.kind !== 'ups_bank' && b.kind !== 'diesel_gen',
    );
    evaluatePowerDag(state, { forceRebuild: true });

    expect(state.powerDag.effectiveCampusTier).toBe(1);
    expect(state.powerDag.is2NRedundant).toBe(false);

    const fault = simulateBusFault(state, 'A');

    expect(fault.survivedFailover).toBe(false);
    expect(fault.affectedRacks.length).toBeGreaterThan(0);
    expect(fault.downtimeSeconds).toBeGreaterThan(0);

    const hall = state.halls['hall-a'];
    const offlineRacks = hall.tiles.filter((t) => t.kind === 'rack' && t.isOffline);
    expect(offlineRacks.length).toBe(fault.affectedRacks.length);
  });

  it('enforces campusPue >= 1.0 across idle, Era 1 air-cooled, and Era 4 Lights-Out halls (0 lighting/HVAC)', () => {
    // 1. Era 1 Air-Cooled starter campus
    const era1 = createNewGame('urban', 1003);
    stepCoolingAndWater(era1, 1);
    stepHallThermal(era1.halls['hall-a'], 1, era1.weather.dryBulbC, 1.0);
    const dagEra1 = evaluatePowerDag(era1, { forceRebuild: true });

    expect(dagEra1.totalItKw).toBeGreaterThan(0);
    expect(dagEra1.campusPue).toBeGreaterThanOrEqual(1.0);
    expect(dagEra1.totalLightingHvacKw).toBeGreaterThan(0);

    // 2. Idle campus (0 IT load) -> PUE strictly >= 1.0 (no division-by-zero NaN)
    for (const tile of era1.halls['hall-a'].tiles) {
      if (tile.kind === 'rack') tile.currentLoadKw = 0;
    }
    const dagIdle = evaluatePowerDag(era1, { forceRebuild: true });
    expect(dagIdle.totalItKw).toBe(0);
    expect(Number.isFinite(dagIdle.campusPue)).toBe(true);
    expect(dagIdle.campusPue).toBeGreaterThanOrEqual(1.0);

    // 3. Era 4 Sealed Lights-Out Immersion Hall -> totalLightingHvacKw === 0 and ultra-low PUE >= 1.0
    const era4 = createNewGame('nordic', 1004);
    era4.research.currentEra = 4;
    const hall4 = era4.halls['hall-a'];
    hall4.era = 4;
    hall4.isSealedLightsOut = true;
    hall4.inertGasActive = true;

    // Replace with high-efficiency immersion cooling + 200kW immersion rack + dry cooler
    era4.buildings = era4.buildings.map((b) =>
      b.kind === 'air_chiller'
        ? {
            ...b,
            kind: 'dry_cooler',
            catalogId: 'dry_cooler_4mw',
            ratedKw: 4000,
          }
        : b.kind === 'ups_bank'
          ? {
              ...b,
              catalogId: 'ups_lithium_3mw',
              ratedKw: 3000,
            }
          : b,
    );

    hall4.tiles = hall4.tiles.filter((t) => t.kind !== 'crac' && t.kind !== 'rack');
    hall4.tiles.push(
      {
        id: 'imm_hx_1',
        kind: 'immersion_hx',
        catalogId: 'immersion_hx_1200kw',
        x: 5,
        y: 6,
        width: 2,
        height: 2,
        rotation: 0,
        busGroup: 'A',
        health: 100,
        ageDays: 0,
        tempC: 42,
        throttledRatio: 0,
        isOffline: false,
        isOnFire: false,
        hasLeak: false,
        ratedKw: 1200,
        currentLoadKw: 10,
        busAConnected: true,
        busBConnected: false,
        coolantConnected: true,
      },
      {
        id: 'pipe_1',
        kind: 'coolant_pipe',
        catalogId: 'hall_coolant_pipe',
        x: 7,
        y: 6,
        width: 1,
        height: 1,
        rotation: 0,
        busGroup: 'SHARED',
        health: 100,
        ageDays: 0,
        tempC: 42,
        throttledRatio: 0,
        isOffline: false,
        isOnFire: false,
        hasLeak: false,
        ratedKw: 0,
        currentLoadKw: 0,
        busAConnected: false,
        busBConnected: false,
        coolantConnected: true,
      },
      {
        id: 'imm_rack_1',
        kind: 'rack',
        catalogId: 'rack_immersion_200kw',
        x: 8,
        y: 6,
        width: 1,
        height: 1,
        rotation: 0,
        busGroup: 'A',
        health: 100,
        ageDays: 0,
        tempC: 45,
        throttledRatio: 0,
        isOffline: false,
        isOnFire: false,
        hasLeak: false,
        ratedKw: 200,
        currentLoadKw: 200,
        busAConnected: true,
        busBConnected: false,
        coolantConnected: true,
      },
    );

    stepCoolingAndWater(era4, 1);
    stepHallThermal(hall4, 1, era4.weather.dryBulbC, 1.0);
    const dagEra4 = evaluatePowerDag(era4, { forceRebuild: true });

    expect(dagEra4.totalLightingHvacKw).toBe(0);
    expect(dagEra4.campusPue).toBeGreaterThanOrEqual(1.0);
    expect(dagEra4.campusPue).toBeLessThan(dagEra1.campusPue);
  });
});
