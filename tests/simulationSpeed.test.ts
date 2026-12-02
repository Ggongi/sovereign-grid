import { describe, expect, it } from 'vitest';
import {
  advanceSimulation,
  createNewGame,
  createRng,
  deserializeSimulationState,
  dispatchAction,
  serializeSimulationState,
  stepAgentsFastTick,
  type SerializedSimulationState,
} from '@/core';

describe('Simulation Time-Unit Speeds, High-Speed Stability & Emergency Auto-Pause', () => {
  it('advances 1h/s at 1x, 4h/s at 4x, 12h/s at 12x, and 1d/s at 24x within fast wall-clock time', () => {
    // 1x = 1 game hour per real second (4 medium ticks, 3,600 sim seconds)
    const s1 = createNewGame('urban', 4001);
    dispatchAction(s1, { type: 'SET_SPEED', speed: 1 });
    advanceSimulation(s1, 1);
    expect(s1.totalSimSeconds).toBe(3600);
    expect(s1.mediumTickCount).toBe(4);
    expect(s1.gameHour).toBe(9);
    expect(s1.gameMinute).toBe(0);

    // 4x = 4 game hours per real second (16 medium ticks)
    const s4 = createNewGame('urban', 4002);
    dispatchAction(s4, { type: 'SET_SPEED', speed: 4 });
    advanceSimulation(s4, 1);
    expect(s4.totalSimSeconds).toBe(4 * 3600);
    expect(s4.mediumTickCount).toBe(16);
    expect(s4.gameHour).toBe(12);

    // 12x = 12 game hours per real second (48 medium ticks)
    const s12 = createNewGame('urban', 4003);
    dispatchAction(s12, { type: 'SET_SPEED', speed: 12 });
    advanceSimulation(s12, 1);
    expect(s12.totalSimSeconds).toBe(12 * 3600);
    expect(s12.mediumTickCount).toBe(48);
    expect(s12.gameHour).toBe(20);

    // 24x = 1 full game day per real second (96 medium ticks, 1 slow tick)
    const s24 = createNewGame('urban', 4004);
    dispatchAction(s24, { type: 'SET_SPEED', speed: 24 });
    const t0 = performance.now();
    advanceSimulation(s24, 1);
    const elapsedMs = performance.now() - t0;

    expect(s24.totalSimSeconds).toBe(86400);
    expect(s24.mediumTickCount).toBe(96);
    expect(s24.slowTickCount).toBe(1);
    expect(s24.totalElapsedDays).toBe(1);
    expect(s24.gameDay).toBe(2);
    expect(s24.gameHour).toBe(8);
    expect(elapsedMs).toBeLessThan(500);
  });

  it('auto-pauses on new dynamic incidents without re-pausing on the same unresolved incident', () => {
    const state = createNewGame('urban', 4010);
    dispatchAction(state, { type: 'SET_SPEED', speed: 24 });
    // Trigger deterministic NIMBY noise protest on first medium tick
    state.regulation.noiseViolationDays = 30;

    advanceSimulation(state, 1);

    expect(state.paused).toBe(true);
    expect(state.activeIncidents.some((inc) => inc.templateId === 'evt_nimby_noise_protest')).toBe(
      true,
    );
    // Stopped at the very first 15-minute medium tick instead of burning the full 24h day
    expect(state.mediumTickCount).toBe(1);
    expect(state.totalSimSeconds).toBe(900);

    // Resuming while the same incident remains unresolved should not immediately re-pause
    dispatchAction(state, { type: 'SET_PAUSED', paused: false });
    advanceSimulation(state, 0.25);
    expect(state.paused).toBe(false);
    expect(state.mediumTickCount).toBeGreaterThan(1);
  });

  it('auto-pauses immediately when a rack ignites in a fast tick', () => {
    const state = createNewGame('urban', 4020);
    dispatchAction(state, { type: 'SET_SPEED', speed: 4 });
    const hall = state.halls['hall-a'];
    hall.airTemp.fill(150);
    const rack = hall.tiles.find((t) => t.kind === 'rack')!;
    rack.health = 5;
    rack.ageDays = 730;
    rack.isOnFire = false;

    advanceSimulation(state, 1);

    expect(rack.isOnFire).toBe(true);
    expect(state.paused).toBe(true);
    expect(state.mediumTickCount).toBe(1);
  });

  it('normalizes legacy save speeds (2x -> 4h/s, 10x -> 1d/s) and keeps valid speeds', () => {
    const base = createNewGame('urban', 4030);

    const legacy2 = serializeSimulationState(base) as unknown as SerializedSimulationState & {
      speed: number;
    };
    legacy2.speed = 2;
    expect(deserializeSimulationState(legacy2 as SerializedSimulationState).speed).toBe(4);

    const legacy10 = serializeSimulationState(base) as unknown as SerializedSimulationState & {
      speed: number;
    };
    legacy10.speed = 10;
    expect(deserializeSimulationState(legacy10 as SerializedSimulationState).speed).toBe(24);

    for (const validSpeed of [0, 1, 4, 12, 24] as const) {
      base.speed = validSpeed;
      const snap = serializeSimulationState(base);
      expect(deserializeSimulationState(snap).speed).toBe(validSpeed);
    }
  });

  it('bounds staff fatigue and robot battery drain to active work time on large fast-tick dtSeconds', () => {
    const state = createNewGame('urban', 4040);
    state.gameHour = 10;
    const hall = state.halls['hall-a'];
    const rack = hall.tiles.find((t) => t.kind === 'rack')!;
    rack.isOffline = true;
    rack.health = 25;

    const tech = state.staff.find((s) => s.role === 'rack_tech')!;
    tech.shift = 'day';
    tech.fatigue = 0;

    state.robots.push({
      id: 'robot_test_1',
      type: 'rack_amr',
      dockId: 'dock_1',
      location: 'hall',
      hallId: 'hall-a',
      x: 2,
      y: 2,
      path: [],
      batteryPct: 100,
      health: 100,
      state: 'idle',
      assignedWorkOrderId: null,
      autonomyCoverageRadius: 12,
    });

    const rng = createRng(4040);
    // First 900s chunk assigns and completes the repair via robot; verify battery drain is tiny (< 5%)
    const res1 = stepAgentsFastTick(state, 900, rng);
    expect(res1.completedWorkOrders).toBe(1);
    expect(rack.isOffline).toBe(false);
    expect(state.robots[0].batteryPct).toBeGreaterThan(95);

    // Second test without robot so human rack_tech handles repair in one 900s chunk
    const stateHuman = createNewGame('urban', 4041);
    stateHuman.gameHour = 10;
    const rackH = stateHuman.halls['hall-a'].tiles.find((t) => t.kind === 'rack')!;
    rackH.isOffline = true;
    rackH.health = 25;
    const techH = stateHuman.staff.find((s) => s.role === 'rack_tech')!;
    techH.shift = 'day';
    techH.fatigue = 0;

    const res2 = stepAgentsFastTick(stateHuman, 900, createRng(4041));
    expect(res2.completedWorkOrders).toBe(1);
    expect(rackH.isOffline).toBe(false);
    expect(techH.fatigue).toBeGreaterThan(0);
    expect(techH.fatigue).toBeLessThan(10);
  });
});
