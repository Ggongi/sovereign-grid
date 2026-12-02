import { describe, expect, it } from 'vitest';
import {
  computeLiveCashflowBreakdown,
  createNewGame,
  createRng,
  deserializeSimulationState,
  dispatchAction,
  evaluateAiPolicies,
  evaluatePowerDag,
  fastForwardDays,
  findPath,
  POWER_FACILITY_BY_ID,
  serializeSimulationState,
  stepAgentsFastTick,
  stepCertificationSlowTick,
  submitSmrLicenseStage,
  type CampusBuilding,
  type HallTileEntity,
  type RobotUnit,
  type SerializedSimulationState,
} from '@/core';

describe('Systems, Agents, AI Policy, SMR Licensing, Certification & Save/Load', () => {
  describe('A* Pathfinding & Robot-First Work Order Dispatch', () => {
    it('routes around obstacle walls with A* and reaches adjacent tile for blocked equipment', () => {
      const width = 10;
      const height = 10;
      const blocked = new Uint8Array(width * height);
      // Vertical obstacle wall at x = 4, y = 0..7 (leaving a gap at y = 8..9)
      for (let y = 0; y <= 7; y++) {
        blocked[y * width + 4] = 1;
      }
      // Target equipment tile itself is blocked at (7, 2)
      blocked[2 * width + 7] = 1;

      const path = findPath(width, height, blocked, { x: 1, y: 2 }, { x: 7, y: 2 });
      expect(path.length).toBeGreaterThan(5);

      // Must never walk through wall tiles at x=4, y<=7
      for (const pt of path) {
        if (pt.x === 4) {
          expect(pt.y).toBeGreaterThan(7);
        }
      }
      // Final step is adjacent to (or at) blocked target (7, 2)
      const end = path[path.length - 1];
      const manhattan = Math.abs(end.x - 7) + Math.abs(end.y - 2);
      expect(manhattan).toBeLessThanOrEqual(1);
    });

    it('dispatches robots ahead of humans with 0 human interventions, while humans accumulate fatigue', () => {
      // Case A: Robot available alongside on-duty human staff -> Robot takes priority (0 human interventions)
      const stateRobot = createNewGame('urban', 3001);
      stateRobot.gameHour = 10; // day shift active
      const hallR = stateRobot.halls['hall-a'];
      const brokenRackR = hallR.tiles.find((t) => t.kind === 'rack')!;
      brokenRackR.isOffline = true;
      brokenRackR.health = 25;

      const robot: RobotUnit = {
        id: 'robot_amr_1',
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
      };
      stateRobot.robots.push(robot);

      const rngR = createRng(3001);
      let totalHumanInterventions = 0;
      let totalCompleted = 0;
      let sawRobotAssigned = false;

      for (let i = 0; i < 40; i++) {
        const res = stepAgentsFastTick(stateRobot, 2, rngR);
        totalHumanInterventions += res.humanInterventionsDelta;
        totalCompleted += res.completedWorkOrders;
        if (robot.assignedWorkOrderId !== null) sawRobotAssigned = true;
        if (!brokenRackR.isOffline && brokenRackR.health === 100) break;
      }

      expect(sawRobotAssigned).toBe(true);
      expect(totalCompleted).toBeGreaterThanOrEqual(1);
      expect(totalHumanInterventions).toBe(0);
      expect(brokenRackR.isOffline).toBe(false);
      expect(brokenRackR.health).toBe(100);

      // Case B: No robot -> Human rack_tech repairs rack, records intervention & accumulates fatigue
      const stateHuman = createNewGame('urban', 3002);
      stateHuman.gameHour = 10; // day shift active
      const hallH = stateHuman.halls['hall-a'];
      const brokenRackH = hallH.tiles.find((t) => t.kind === 'rack')!;
      brokenRackH.isOffline = true;
      brokenRackH.health = 25;

      const tech = stateHuman.staff.find((s) => s.role === 'rack_tech')!;
      tech.shift = 'day';
      tech.fatigue = 0;

      const rngH = createRng(3002);
      let humanInterventions = 0;
      let peakFatigue = 0;

      for (let i = 0; i < 60; i++) {
        const res = stepAgentsFastTick(stateHuman, 2, rngH);
        humanInterventions += res.humanInterventionsDelta;
        if (tech.fatigue > peakFatigue) peakFatigue = tech.fatigue;
        if (!brokenRackH.isOffline && brokenRackH.health === 100) break;
      }

      expect(humanInterventions).toBeGreaterThan(0);
      expect(peakFatigue).toBeGreaterThan(0);
      expect(brokenRackH.isOffline).toBe(false);
      expect(brokenRackH.health).toBe(100);

      // Case C: Sealed Lights-Out hall strictly forbids human entry
      const stateSealed = createNewGame('urban', 3003);
      stateSealed.gameHour = 10;
      const hallS = stateSealed.halls['hall-a'];
      hallS.isSealedLightsOut = true;
      const brokenRackS = hallS.tiles.find((t) => t.kind === 'rack')!;
      brokenRackS.isOffline = true;
      brokenRackS.health = 20;

      const resSealed = stepAgentsFastTick(stateSealed, 2, createRng(3003));
      expect(resSealed.humanInterventionsDelta).toBe(0);
      expect(stateSealed.workOrders.every((w) => w.assignedAgentKind !== 'staff')).toBe(true);
    });
  });

  describe('IF-THEN AI Policy Engine', () => {
    it('stays dormant before tech_a3_ai_ops unlock, then triggers matching rules and custom rules', () => {
      const state = createNewGame('urban', 3010);
      state.powerMarket.currentSpotPricePerKwh = 0.55;
      state.powerMarket.bessCapacityMwh = 40;
      state.powerMarket.bessSocMwh = 30; // 75% SoC
      state.powerMarket.bessMode = 'auto';
      state.powerMarket.drCurtailmentRatio = 0;

      // Before tech_a3_ai_ops is unlocked -> nothing triggers
      evaluateAiPolicies(state);
      expect(state.powerMarket.bessMode).toBe('auto');
      expect(state.aiPolicies.every((p) => p.triggeredCount === 0)).toBe(true);

      // Unlock AI Ops -> peak arbitrage policy triggers (spot > 0.35 && bess_soc > 25)
      state.research.unlockedTechIds.push('tech_a3_ai_ops');
      evaluateAiPolicies(state);

      const peakPolicy = state.aiPolicies.find((p) => p.id === 'policy_peak_arbitrage')!;
      expect(peakPolicy.triggeredCount).toBe(1);
      expect(state.powerMarket.bessMode).toBe('discharge');
      expect(state.powerMarket.drCurtailmentRatio).toBe(0.5);

      // Switch to negative spot price -> negative charge policy triggers
      state.powerMarket.currentSpotPricePerKwh = -0.02;
      evaluateAiPolicies(state);
      const negPolicy = state.aiPolicies.find((p) => p.id === 'policy_negative_charge')!;
      expect(negPolicy.triggeredCount).toBe(1);
      expect(state.powerMarket.bessMode).toBe('charge');
      expect(state.powerMarket.drCurtailmentRatio).toBe(0);

      // Add custom policy via dispatchAction and verify preventive maintenance trigger
      const addRes = dispatchAction(state, {
        type: 'ADD_AI_POLICY',
        rule: {
          name: 'Custom High-Temp Backup',
          enabled: true,
          condition: { metric: 'max_hall_temp', op: '>=', value: 38 },
          actions: [{ type: 'activate_backup_gen' }],
        },
      });
      expect(addRes.ok).toBe(true);
      state.halls['hall-a'].maxTemp = 40;
      const diesel = state.buildings.find((b) => b.kind === 'diesel_gen')!;
      diesel.isOffline = true;

      evaluateAiPolicies(state);
      const customRule = state.aiPolicies.find((p) => p.name === 'Custom High-Temp Backup')!;
      expect(customRule.triggeredCount).toBe(1);
      expect(diesel.isOffline).toBe(false);
    });
  });

  describe('SMR 3-Stage Nuclear Licensing Gate', () => {
    it('rejects premature submissions and approves stages 1-3 once trust >= 80, incidentFreeDays >= 730, and Tier IV are met', () => {
      const state = createNewGame('urban', 3020);
      state.finance.cashUsd = 50_000_000;

      // Rejects before SMR tech unlock
      expect(submitSmrLicenseStage(state).ok).toBe(false);
      expect(state.regulation.smrLicenseStage).toBe(0);

      // Unlock SMR tech, but trust is still < 80 -> rejects Stage 1
      state.research.unlockedTechIds.push('tech_p4_smr_microgrid');
      state.regulation.communityTrust = 72;
      expect(submitSmrLicenseStage(state).ok).toBe(false);

      // Meet Stage 1 requirement: trust >= 80
      state.regulation.communityTrust = 85;
      const s1 = submitSmrLicenseStage(state);
      expect(s1.ok).toBe(true);
      expect(s1.stageReached).toBe(1);
      expect(state.regulation.smrLicenseStage).toBe(1);
      expect(state.regulation.smrLicensed).toBe(false);

      // Reject Stage 2 while incidentFreeDays < 730
      state.regulation.incidentFreeDays = 500;
      expect(submitSmrLicenseStage(state).ok).toBe(false);

      // Meet Stage 2 requirement: incidentFreeDays >= 730
      state.regulation.incidentFreeDays = 730;
      const s2 = submitSmrLicenseStage(state);
      expect(s2.ok).toBe(true);
      expect(s2.stageReached).toBe(2);
      expect(state.regulation.smrLicenseStage).toBe(2);
      expect(state.regulation.smrLicensed).toBe(false);

      // Reject Stage 3 while Campus Tier < 4
      expect(state.powerDag.effectiveCampusTier).toBeLessThan(4);
      expect(submitSmrLicenseStage(state).ok).toBe(false);

      // Upgrade campus to genuine Tier IV (2N Bus A + Bus B)
      const subSpec = POWER_FACILITY_BY_ID['substation_10mw'];
      const upsSpec = POWER_FACILITY_BY_ID['ups_lead_1mw'];
      const subB: CampusBuilding = {
        id: 'bldg_sub_b_smr',
        kind: 'grid_substation',
        catalogId: subSpec.id,
        name: 'Substation B',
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
        id: 'bldg_ups_b_smr',
        kind: 'ups_bank',
        catalogId: upsSpec.id,
        name: 'UPS B',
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
      const pduB: HallTileEntity = {
        id: 'pdu_b_smr',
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
      for (const tile of hall.tiles) {
        if (tile.kind === 'rack') {
          tile.busGroup = 'SHARED';
          tile.busAConnected = true;
          tile.busBConnected = true;
        }
      }
      evaluatePowerDag(state, { forceRebuild: true });
      expect(state.powerDag.effectiveCampusTier).toBe(4);

      const s3 = submitSmrLicenseStage(state);
      expect(s3.ok).toBe(true);
      expect(s3.stageReached).toBe(3);
      expect(state.regulation.smrLicenseStage).toBe(3);
      expect(state.regulation.smrLicensed).toBe(true);

      // Re-submitting after approval is rejected cleanly
      expect(submitSmrLicenseStage(state).ok).toBe(false);
    });
  });

  describe('365-Day Sovereign Autonomous Campus Certification Tracker', () => {
    it('increments on passing days, resets with clear lastResetReason on any violation, and certifies at 365 days', () => {
      const state = createNewGame('nordic', 3030);
      state.totalItKw = 105_000; // 105 MW (>= 100 MW)
      state.powerDag.campusPue = 1.03; // <= 1.05
      for (const c of state.contracts) {
        c.currentMonthUptime = 0.99999; // >= 0.99995
      }

      // 1. 10 passing days -> consecutiveDays === 10
      for (let d = 1; d <= 10; d++) {
        state.totalElapsedDays = d;
        stepCertificationSlowTick(state, 0, 0, 0);
      }
      expect(state.certTracker.consecutiveDays).toBe(10);
      expect(state.certTracker.isCertified).toBe(false);

      // 2. Single 1 kWh grid import -> resets streak with clear reason
      state.totalElapsedDays = 11;
      stepCertificationSlowTick(state, 1.0, 0, 0);
      expect(state.certTracker.consecutiveDays).toBe(0);
      expect(state.certTracker.lastResetReason).toBeTruthy();
      expect(state.certTracker.lastResetReason).toContain('외부 수전');

      // 3. Build 5-day streak, then trigger 1 human intervention -> resets streak with clear reason
      for (let d = 12; d <= 16; d++) {
        state.totalElapsedDays = d;
        stepCertificationSlowTick(state, 0, 0, 0);
      }
      expect(state.certTracker.consecutiveDays).toBe(5);

      state.totalElapsedDays = 17;
      stepCertificationSlowTick(state, 0, 1, 0);
      expect(state.certTracker.consecutiveDays).toBe(0);
      expect(state.certTracker.lastResetReason).toBeTruthy();
      expect(state.certTracker.lastResetReason).toContain('인력 개입');

      // 4. 365 consecutive passing days -> achieves Sovereign Autonomous Campus Certification!
      for (let d = 1; d <= 365; d++) {
        state.totalElapsedDays = 17 + d;
        stepCertificationSlowTick(state, 0, 0, 0);
      }
      expect(state.certTracker.consecutiveDays).toBe(365);
      expect(state.certTracker.isCertified).toBe(true);
      expect(state.certTracker.gridImportKwhWindow).toBe(0);
      expect(state.certTracker.humanInterventionsWindow).toBe(0);
      expect(state.certTracker.avgPueWindow).toBeLessThanOrEqual(1.05);
      expect(state.certTracker.activeItMw).toBeGreaterThanOrEqual(100);
    });
  });

  describe('Save / Load Serialization & Determinism', () => {
    it('round-trips JSON serialization preserving all 10 TypedArrays and exact simulation determinism', () => {
      const original = createNewGame('urban', 7777);
      // Add containment walls and advance 10 days to populate rich dynamic state
      dispatchAction(original, {
        type: 'TOGGLE_CONTAINMENT_EDGE',
        hallId: 'hall-a',
        x: 7,
        y: 8,
        edge: 'E',
      });
      fastForwardDays(original, 10);

      // JSON round-trip (exactly like localStorage / postMessage save/load)
      const serialized = serializeSimulationState(original);
      const rawJson = JSON.stringify(serialized);
      const parsed = JSON.parse(rawJson) as SerializedSimulationState;
      const restored = deserializeSimulationState(parsed);

      // Verify all 10 TypedArrays on DataHallGrid are restored as proper TypedArray instances with exact data
      const origHall = original.halls['hall-a'];
      const restHall = restored.halls['hall-a'];

      expect(restHall.airTemp).toBeInstanceOf(Float32Array);
      expect(restHall.airflowX).toBeInstanceOf(Float32Array);
      expect(restHall.airflowY).toBeInstanceOf(Float32Array);
      expect(restHall.containmentMask).toBeInstanceOf(Uint8Array);
      expect(restHall.coolantTemp).toBeInstanceOf(Float32Array);
      expect(restHall.coolantFlow).toBeInstanceOf(Float32Array);
      expect(restHall.pipeLeakMask).toBeInstanceOf(Uint8Array);
      expect(restHall.buswayMask).toBeInstanceOf(Uint8Array);
      expect(restHall.powerBusA).toBeInstanceOf(Uint8Array);
      expect(restHall.powerBusB).toBeInstanceOf(Uint8Array);

      expect(Array.from(restHall.airTemp)).toEqual(Array.from(origHall.airTemp));
      expect(Array.from(restHall.containmentMask)).toEqual(Array.from(origHall.containmentMask));
      expect(Array.from(restHall.buswayMask)).toEqual(Array.from(origHall.buswayMask));
      expect(Array.from(restHall.powerBusA)).toEqual(Array.from(origHall.powerBusA));
      expect(Array.from(restHall.powerBusB)).toEqual(Array.from(origHall.powerBusB));

      // Verify strict determinism: stepping both original and restored forward 5 days produces identical state
      fastForwardDays(original, 5);
      fastForwardDays(restored, 5);

      expect(restored.rngSeed).toBe(original.rngSeed);
      expect(restored.totalElapsedDays).toBe(original.totalElapsedDays);
      expect(restored.finance.cashUsd).toBeCloseTo(original.finance.cashUsd, 4);
      expect(restored.powerMarket.currentSpotPricePerKwh).toBe(
        original.powerMarket.currentSpotPricePerKwh,
      );
      expect(restored.powerDag.campusPue).toBeCloseTo(original.powerDag.campusPue, 6);
      expect(restored.totalItKw).toBeCloseTo(original.totalItKw, 6);
      expect(restored.halls['hall-a'].avgTemp).toBeCloseTo(original.halls['hall-a'].avgTemp, 5);
      expect(Array.from(restored.halls['hall-a'].airTemp)).toEqual(
        Array.from(original.halls['hall-a'].airTemp),
      );
    });

    it('records monthly cashflow history on macro ticks and computes live cashflow breakdown', () => {
      const state = createNewGame('urban', 5555);
      const liveBefore = computeLiveCashflowBreakdown(state);
      expect(Number.isFinite(liveBefore.totalInflowUsd)).toBe(true);
      expect(Number.isFinite(liveBefore.totalOutflowUsd)).toBe(true);
      expect(liveBefore.districtHeatingUsd).toBe(0);
      expect(liveBefore.netMonthlyCashflowUsd).toBeCloseTo(
        liveBefore.totalInflowUsd - liveBefore.totalOutflowUsd,
        4,
      );

      // Municipal district heating pact immediately generates waste-heat revenue in cashflow
      state.regulation.districtHeatingActive = true;
      const liveWithHeat = computeLiveCashflowBreakdown(state);
      expect(liveWithHeat.districtHeatingUsd).toBeGreaterThan(0);

      fastForwardDays(state, 32);
      const history = state.finance.monthlyHistory ?? [];
      expect(history.length).toBeGreaterThanOrEqual(1);
      expect(history[0].label).toMatch(/^\d{4}\.\d{2}$/);
      expect(Number.isFinite(history[0].netCashflowUsd)).toBe(true);

      const roundTripped = deserializeSimulationState(
        JSON.parse(JSON.stringify(serializeSimulationState(state))) as SerializedSimulationState,
      );
      expect(roundTripped.finance.monthlyHistory?.length).toBe(history.length);
    });
  });
});
