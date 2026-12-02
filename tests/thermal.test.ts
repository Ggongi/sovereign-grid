import { describe, expect, it } from 'vitest';
import {
  ContainmentBit,
  createDataHallGrid,
  stepHallThermal,
  type DataHallGrid,
  type HallTileEntity,
} from '@/core';

function makeRack(overrides: Partial<HallTileEntity> = {}): HallTileEntity {
  return {
    id: overrides.id ?? 'rack_1',
    kind: 'rack',
    catalogId: overrides.catalogId ?? 'rack_colo_5kw',
    x: overrides.x ?? 4,
    y: overrides.y ?? 4,
    width: overrides.width ?? 1,
    height: overrides.height ?? 1,
    rotation: overrides.rotation ?? 0,
    busGroup: overrides.busGroup ?? 'A',
    health: overrides.health ?? 100,
    ageDays: overrides.ageDays ?? 0,
    tempC: overrides.tempC ?? 24,
    throttledRatio: overrides.throttledRatio ?? 0,
    isOffline: overrides.isOffline ?? false,
    isOnFire: overrides.isOnFire ?? false,
    hasLeak: overrides.hasLeak ?? false,
    ratedKw: overrides.ratedKw ?? 50,
    currentLoadKw: overrides.currentLoadKw ?? 5,
    busAConnected: overrides.busAConnected ?? true,
    busBConnected: overrides.busBConnected ?? false,
    coolantConnected: overrides.coolantConnected ?? false,
  };
}

function makeCrac(overrides: Partial<HallTileEntity> = {}): HallTileEntity {
  return {
    id: overrides.id ?? 'crac_1',
    kind: 'crac',
    catalogId: overrides.catalogId ?? 'crac_40kw',
    x: overrides.x ?? 2,
    y: overrides.y ?? 4,
    width: overrides.width ?? 2,
    height: overrides.height ?? 1,
    rotation: overrides.rotation ?? 270, // blows East (+X)
    busGroup: overrides.busGroup ?? 'A',
    health: overrides.health ?? 100,
    ageDays: overrides.ageDays ?? 0,
    tempC: overrides.tempC ?? 24,
    throttledRatio: overrides.throttledRatio ?? 0,
    isOffline: overrides.isOffline ?? false,
    isOnFire: overrides.isOnFire ?? false,
    hasLeak: overrides.hasLeak ?? false,
    ratedKw: overrides.ratedKw ?? 40,
    currentLoadKw: overrides.currentLoadKw ?? 16,
    busAConnected: overrides.busAConnected ?? true,
    busBConnected: overrides.busBConnected ?? false,
    coolantConnected: overrides.coolantConnected ?? false,
  };
}

function assertAllFinite(hall: DataHallGrid): void {
  expect(Number.isFinite(hall.avgTemp)).toBe(true);
  expect(Number.isFinite(hall.maxTemp)).toBe(true);
  for (let i = 0; i < hall.airTemp.length; i++) {
    expect(Number.isFinite(hall.airTemp[i])).toBe(true);
  }
}

describe('Thermal Physics — Conservation, Containment, Thresholds & Lights-Out', () => {
  it('conserves thermal energy in an adiabatic hall when sum(Q_IT) === sum(Q_cool) over 250 ticks', () => {
    const hall = createDataHallGrid('hall-adiabatic', 'Adiabatic Test Hall', 'bldg_1', 1, 10, 10, 24);
    const initialTempC = 24.0;
    hall.airTemp.fill(initialTempC);

    // 40 kW CRAC coil (supply 18°C, full capacity whenever tile T >= 19°C)
    // matched with IT load whose 99% heat output equals exactly 40.0 kW.
    const matchedItKw = 40.0 / 0.99;
    const rack = makeRack({
      id: 'rack_matched',
      x: 5,
      y: 5,
      ratedKw: 60,
      currentLoadKw: matchedItKw,
    });
    const crac = makeCrac({
      id: 'crac_matched',
      x: 3,
      y: 5,
      rotation: 270,
    });
    hall.tiles.push(rack, crac);

    let lastRes = stepHallThermal(hall, 1.0, 24.0, 1.0, { adiabatic: true });
    for (let tick = 1; tick < 250; tick++) {
      // Keep rack heat matched in case of minor local elevation during initial redistribution
      rack.isOffline = false;
      rack.currentLoadKw = matchedItKw;
      lastRes = stepHallThermal(hall, 1.0, 24.0, 1.0, { adiabatic: true });
      assertAllFinite(hall);
    }

    expect(lastRes.totalItHeatKw).toBeCloseTo(40.0, 2);
    expect(lastRes.totalCoolingRemovedKw).toBeCloseTo(40.0, 1);

    // Average hall temperature must converge to equilibrium with < 0.1°C drift
    const driftC = Math.abs(hall.avgTemp - initialTempC);
    expect(driftC).toBeLessThan(0.1);
  });

  it('remains CFL-stable with zero NaN/Infinity even on large 15s fast-tick steps', () => {
    const hall = createDataHallGrid('hall-cfl', 'CFL Stability Hall', 'bldg_2', 2, 12, 12, 22);
    hall.tiles.push(
      makeRack({ id: 'rack_hot', x: 6, y: 6, ratedKw: 40, currentLoadKw: 35 }),
      makeCrac({ id: 'crac_cfl', x: 2, y: 6, rotation: 270 }),
    );

    for (let i = 0; i < 60; i++) {
      const res = stepHallThermal(hall, 15.0, 22.0, 1.0);
      expect(Number.isFinite(res.avgTemp)).toBe(true);
      expect(Number.isFinite(res.maxTemp)).toBe(true);
      assertAllFinite(hall);
    }
  });

  it('reduces cold-aisle intake temperature and hotspot bleed via 90% ContainmentBit barrier', () => {
    const buildLayout = (withContainment: boolean): DataHallGrid => {
      const hall = createDataHallGrid(
        withContainment ? 'hall-contained' : 'hall-open',
        withContainment ? 'Contained Hall' : 'Open Hall',
        'bldg_c',
        2,
        12,
        10,
        22,
      );
      hall.airTemp.fill(22.0);

      // Cold aisle along x = 4..5, Hot aisle along x = 6..7
      // CRAC cools cold aisle at (3, 5); hot rack dumps 25kW at (6, 5)
      hall.tiles.push(
        makeCrac({ id: 'crac_aisle', x: 2, y: 5, width: 2, height: 1, rotation: 270 }),
        makeRack({ id: 'rack_hot_1', x: 6, y: 4, ratedKw: 30, currentLoadKw: 25 }),
        makeRack({ id: 'rack_hot_2', x: 6, y: 5, ratedKw: 30, currentLoadKw: 25 }),
        makeRack({ id: 'rack_hot_3', x: 6, y: 6, ratedKw: 30, currentLoadKw: 25 }),
      );

      if (withContainment) {
        // Seal vertical partition between cold aisle (x=5) and hot aisle (x=6)
        for (let y = 0; y < hall.height; y++) {
          hall.containmentMask[y * hall.width + 5] |= ContainmentBit.EAST;
          hall.containmentMask[y * hall.width + 6] |= ContainmentBit.WEST;
        }
      }
      return hall;
    };

    const openHall = buildLayout(false);
    const containedHall = buildLayout(true);

    for (let t = 0; t < 80; t++) {
      // Keep racks running at constant load so we compare pure heat transport
      for (const h of [openHall, containedHall]) {
        for (const tile of h.tiles) {
          if (tile.kind === 'rack') {
            tile.isOffline = false;
            tile.currentLoadKw = 25;
          }
        }
      }
      stepHallThermal(openHall, 1.0, 22.0, 1.0, { adiabatic: true });
      stepHallThermal(containedHall, 1.0, 22.0, 1.0, { adiabatic: true });
    }

    const coldIntakeIdx = 5 * 12 + 5; // (5, 5) cold-aisle intake directly facing hot rack (6, 5)
    const hotTileIdx = 5 * 12 + 6; // (6, 5) hot-aisle rack tile

    const openColdTemp = openHall.airTemp[coldIntakeIdx];
    const containedColdTemp = containedHall.airTemp[coldIntakeIdx];

    const openDelta = openHall.airTemp[hotTileIdx] - openColdTemp;
    const containedDelta = containedHall.airTemp[hotTileIdx] - containedColdTemp;

    // Containment barrier dramatically suppresses heat recirculation into the cold aisle
    expect(containedColdTemp).toBeLessThan(openColdTemp - 2.0);
    // And maintains a much sharper hot/cold thermal separation gradient
    expect(containedDelta).toBeGreaterThan(openDelta * 1.5);
  });

  it('enforces <=27°C normal, 27-35°C fan overhead, 35-45°C throttling, and >45°C shutdown thresholds', () => {
    const hall = createDataHallGrid('hall-thresh', 'Thresholds Hall', 'bldg_t', 1, 6, 6, 22);
    const rack = makeRack({
      id: 'rack_thresh',
      x: 3,
      y: 3,
      ratedKw: 20,
      currentLoadKw: 10,
    });
    hall.tiles.push(rack);

    // 1. <= 27°C -> normal operation (0 throttling, 0 fan overhead, online)
    hall.airTemp.fill(24.0);
    let res = stepHallThermal(hall, 0, 24.0, 1.0, { adiabatic: true });
    expect(rack.throttledRatio).toBe(0);
    expect(rack.isOffline).toBe(false);
    expect(res.throttledRacks).toEqual([]);
    expect(res.shutdownRacks).toEqual([]);
    expect(res.fanOverheadKw).toBe(0);

    // 2. 27..35°C -> elevated fan power overhead, still no throttling
    hall.airTemp.fill(31.0);
    res = stepHallThermal(hall, 0, 31.0, 1.0, { adiabatic: true });
    expect(rack.throttledRatio).toBe(0);
    expect(rack.isOffline).toBe(false);
    expect(res.fanOverheadKw).toBeGreaterThan(0);

    // 3. 35..45°C -> thermal throttling (0.3..0.6)
    hall.airTemp.fill(40.0);
    res = stepHallThermal(hall, 0, 40.0, 1.0, { adiabatic: true });
    expect(rack.throttledRatio).toBeGreaterThanOrEqual(0.3);
    expect(rack.throttledRatio).toBeLessThanOrEqual(0.6);
    expect(rack.isOffline).toBe(false);
    expect(res.throttledRacks).toContain('rack_thresh');

    // 4. > 45°C -> emergency thermal shutdown
    hall.airTemp.fill(48.0);
    res = stepHallThermal(hall, 0, 48.0, 1.0, { adiabatic: true });
    expect(rack.throttledRatio).toBe(1);
    expect(rack.isOffline).toBe(true);
    expect(rack.currentLoadKw).toBe(0);
    expect(res.shutdownRacks).toContain('rack_thresh');
  });

  it('guarantees 0% fire risk in Sealed Lights-Out inert-gas halls even at extreme heat', () => {
    const hall = createDataHallGrid('hall-lightsout', 'Lights-Out N2 Hall', 'bldg_lo', 4, 8, 8, 25);
    hall.isSealedLightsOut = true;
    hall.inertGasActive = true;

    const rack = makeRack({
      id: 'rack_extreme',
      x: 4,
      y: 4,
      health: 5, // heavily degraded
      ageDays: 1800, // old hardware
      ratedKw: 20,
      currentLoadKw: 20,
      isOnFire: true, // even pre-existing fire must be suffocated immediately
    });
    hall.tiles.push(rack);

    for (let tick = 0; tick < 300; tick++) {
      hall.airTemp.fill(95.0); // extreme thermal stress far above 45°C
      const res = stepHallThermal(hall, 5.0, 95.0, 0, { adiabatic: true });
      expect(res.newFireTiles).toEqual([]);
      expect(hall.fireTiles).toEqual([]);
      expect(rack.isOnFire).toBe(false);
    }
  });
});
