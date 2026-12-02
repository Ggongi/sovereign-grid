import { describe, expect, it } from 'vitest';
import {
  CAMPUS_SUPPORT_BY_ID,
  canStartResearch,
  createNewGame,
  dispatchAction,
  evaluatePowerDag,
  EXTERNAL_COOLING_BY_ID,
  fastForwardDays,
  POWER_FACILITY_BY_ID,
  RACK_CATALOG_BY_ID,
  TECH_TREE_CATALOG,
  type ClientType,
  type DataHallGrid,
  type SimulationState,
  type SiteId,
} from '@/core';

function findFreeCampusSpot(
  state: SimulationState,
  width: number,
  height: number,
  isNoisy = false,
): { x: number; y: number } | null {
  const cx = state.campusWidth / 2;
  const cy = state.campusHeight / 2;
  let best: { x: number; y: number; dist2: number } | null = null;
  const margin = isNoisy
    ? Math.min(6, Math.floor(Math.min(state.campusWidth, state.campusHeight) / 6))
    : 1;

  for (let y = margin; y <= state.campusHeight - height - margin; y += 1) {
    for (let x = margin; x <= state.campusWidth - width - margin; x += 1) {
      const overlaps = state.buildings.some(
        (b) =>
          x < b.x + b.width &&
          x + width > b.x &&
          y < b.y + b.height &&
          y + height > b.y,
      );
      if (overlaps) continue;
      const dx = x + width / 2 - cx;
      const dy = y + height / 2 - cy;
      const dist2 = dx * dx + dy * dy;
      if (!best || dist2 < best.dist2) {
        best = { x, y, dist2 };
      }
    }
  }
  return best ? { x: best.x, y: best.y } : null;
}

function tryPlaceCampusBuilding(
  state: SimulationState,
  catalogId: string,
  busGroup: 'A' | 'B' | 'SHARED' = 'A',
  minCashReserve = 1_200_000,
): boolean {
  const spec =
    POWER_FACILITY_BY_ID[catalogId] ??
    EXTERNAL_COOLING_BY_ID[catalogId] ??
    CAMPUS_SUPPORT_BY_ID[catalogId];
  if (!spec) return false;
  const cost = Math.round(spec.capexUsd * state.site.constructionCostMultiplier);
  if (state.finance.cashUsd - cost < minCashReserve) {
    return false;
  }
  const isNoisy = 'noiseDb' in spec && spec.noiseDb >= 55;
  const spot = findFreeCampusSpot(state, spec.width, spec.height, isNoisy);
  if (!spot) return false;
  const res = dispatchAction(state, {
    type: 'PLACE_CAMPUS_BUILDING',
    catalogId,
    x: spot.x,
    y: spot.y,
    busGroup,
  });
  return res.ok;
}

function findFreeHallTile(
  hall: DataHallGrid,
  width: number,
  height: number,
  minY = 4,
  maxY?: number,
): { x: number; y: number } | null {
  const yLimit = Math.min(hall.height - height - 1, maxY ?? hall.height - height - 1);
  const anchorX = Math.floor(hall.width / 2) - 1;
  const anchorY = Math.floor(hall.height / 2) - 1;
  let best: { x: number; y: number; dist2: number } | null = null;

  for (let y = minY; y <= yLimit; y++) {
    for (let x = 2; x <= hall.width - width - 2; x++) {
      const occupied = hall.tiles.some(
        (t) =>
          t.kind !== 'busway' &&
          t.kind !== 'coolant_pipe' &&
          t.kind !== 'sensor' &&
          t.kind !== 'fire_suppression' &&
          x < t.x + t.width &&
          x + width > t.x &&
          y < t.y + t.height &&
          y + height > t.y,
      );
      if (occupied) continue;
      const dx = x - anchorX;
      const dy = y - anchorY;
      const dist2 = dx * dx + dy * dy;
      if (!best || dist2 < best.dist2) {
        best = { x, y, dist2 };
      }
    }
  }
  return best ? { x: best.x, y: best.y } : null;
}

function ensureHallBasicInfra(state: SimulationState, hall: DataHallGrid, dualReady: boolean): void {
  // Ensure PDU A exists
  if (!hall.tiles.some((t) => t.kind === 'pdu' && t.busGroup === 'A')) {
    const pduX = Math.floor(hall.width / 2) - 2;
    dispatchAction(state, {
      type: 'PLACE_HALL_ENTITY',
      hallId: hall.hallId,
      kind: 'pdu',
      catalogId: 'hall_pdu_500kw',
      x: pduX,
      y: 4,
      busGroup: 'A',
    });
  }

  // Ensure PDU B exists next to PDU A once Bus B is active
  if (dualReady && !hall.tiles.some((t) => t.kind === 'pdu' && t.busGroup === 'B')) {
    const pduX = hall.hallId === 'hall-a' ? 9 : Math.floor(hall.width / 2);
    const res = dispatchAction(state, {
      type: 'PLACE_HALL_ENTITY',
      hallId: hall.hallId,
      kind: 'pdu',
      catalogId: 'hall_pdu_500kw',
      x: pduX,
      y: 4,
      busGroup: 'B',
    });
    if (!res.ok) {
      const spot = findFreeHallTile(hall, 1, 1, 3, 7);
      if (spot) {
        dispatchAction(state, {
          type: 'PLACE_HALL_ENTITY',
          hallId: hall.hallId,
          kind: 'pdu',
          catalogId: 'hall_pdu_500kw',
          x: spot.x,
          y: spot.y,
          busGroup: 'B',
        });
      }
    }
  }

  // Ensure cooling headroom matches installed rack power (place as many CRAH/CRAC units as needed!)
  const totalRackKw = hall.tiles
    .filter((t) => t.kind === 'rack')
    .reduce((sum, r) => sum + r.ratedKw, 0);
  let totalCoolKw = hall.tiles
    .filter((t) => t.kind === 'crac' || t.kind === 'crah')
    .reduce((sum, t) => sum + t.ratedKw, 0);

  let guard = 0;
  while (totalCoolKw < totalRackKw + 150 && state.finance.cashUsd > 350_000 && guard < 15) {
    guard += 1;
    const useCrah = state.research.unlockedTechIds.includes('tech_k2_crah_economizer');
    const coolSpot =
      findFreeHallTile(hall, 2, 1, 1, 3) ??
      findFreeHallTile(hall, 2, 1, hall.height - 3, hall.height - 2) ??
      findFreeHallTile(hall, 2, 1, 4, hall.height - 4);
    if (!coolSpot) break;
    const placed = dispatchAction(state, {
      type: 'PLACE_HALL_ENTITY',
      hallId: hall.hallId,
      kind: useCrah ? 'crah' : 'crac',
      catalogId: useCrah ? 'crah_100kw' : 'crac_40kw',
      x: coolSpot.x,
      y: coolSpot.y,
      rotation: coolSpot.y < hall.height / 2 ? 0 : 180,
      busGroup: 'A',
    });
    if (!placed.ok) break;
    totalCoolKw += useCrah ? 100 : 40;
  }
}

function tryPlaceRackInHall(
  state: SimulationState,
  hall: DataHallGrid,
  rackCatalogId: string,
  busGroup: 'A' | 'B' | 'SHARED',
): boolean {
  const spot = findFreeHallTile(hall, 1, 1, 5, hall.height - 4);
  if (!spot) return false;

  const hasBusway = hall.tiles.some(
    (t) => t.kind === 'busway' && t.x === spot.x && t.y === spot.y,
  );
  if (!hasBusway) {
    dispatchAction(state, {
      type: 'PLACE_HALL_ENTITY',
      hallId: hall.hallId,
      kind: 'busway',
      catalogId: 'hall_busway_tile',
      x: spot.x,
      y: spot.y,
      busGroup: 'SHARED',
    });
  }

  const res = dispatchAction(state, {
    type: 'PLACE_HALL_ENTITY',
    hallId: hall.hallId,
    kind: 'rack',
    catalogId: rackCatalogId,
    x: spot.x,
    y: spot.y,
    busGroup,
  });
  return res.ok;
}

function chooseRackForClient(state: SimulationState, clientType: ClientType): string | null {
  const unlocked = new Set(state.research.unlockedTechIds);
  if (clientType === 'HFT_FINANCE' && unlocked.has('tech_c2_containment_2n')) {
    return 'rack_hft_15kw';
  }
  if (clientType === 'CLOUD_IAAS' && unlocked.has('tech_c2_containment_2n')) {
    return 'rack_cloud_20kw';
  }
  if (clientType === 'COLOCATION') {
    return unlocked.has('tech_c2_containment_2n') ? 'rack_colo_15kw' : 'rack_colo_5kw';
  }
  return null;
}

function assertNoNaNOrInvariantViolations(state: SimulationState): void {
  expect(Number.isFinite(state.finance.cashUsd)).toBe(true);
  expect(Number.isFinite(state.finance.netWorthUsd)).toBe(true);
  expect(Number.isFinite(state.finance.monthlyRevenueUsd)).toBe(true);
  expect(Number.isFinite(state.powerDag.campusPue)).toBe(true);
  expect(state.powerDag.campusPue).toBeGreaterThanOrEqual(1.0);
  expect(Number.isFinite(state.campusWue)).toBe(true);
  expect(state.campusWue).toBeGreaterThanOrEqual(0);
  expect(Number.isFinite(state.totalItKw)).toBe(true);
  expect(state.totalItKw).toBeGreaterThanOrEqual(0);
  expect(Number.isFinite(state.regulation.communityTrust)).toBe(true);
  expect(state.regulation.communityTrust).toBeGreaterThanOrEqual(0);
  expect(state.regulation.communityTrust).toBeLessThanOrEqual(100);
  expect(Number.isFinite(state.powerDag.powerBalanceErrorPct)).toBe(true);
  expect(state.powerDag.powerBalanceErrorPct).toBeLessThan(0.01);

  for (const hall of Object.values(state.halls)) {
    expect(Number.isFinite(hall.avgTemp)).toBe(true);
    expect(Number.isFinite(hall.maxTemp)).toBe(true);
    for (let i = 0; i < hall.airTemp.length; i++) {
      expect(Number.isFinite(hall.airTemp[i])).toBe(true);
    }
  }
}

/**
 * Deterministic autonomous bot policy executed once per in-game month.
 */
function runBotMonthlyDecision(state: SimulationState): void {
  // 1. Resolve open incidents deterministically (prefer free $0 choice to conserve growth capital)
  for (const inc of state.activeIncidents) {
    if (inc.resolved || inc.choices.length === 0) continue;
    const freeOrCheapest = [...inc.choices].sort((a, b) => a.costUsd - b.costUsd)[0];
    dispatchAction(state, {
      type: 'RESOLVE_EVENT_CHOICE',
      incidentId: inc.id,
      choiceId: freeOrCheapest.id,
    });
  }

  // 2. Ensure 24/7 3-shift staff coverage once revenue exceeds $220k/mo (keeps Year-1 burn lean)
  if (state.finance.monthlyRevenueUsd > 220_000) {
    for (const shift of ['swing', 'night'] as const) {
      if (!state.staff.some((s) => s.role === 'rack_tech' && s.shift === shift)) {
        dispatchAction(state, { type: 'HIRE_STAFF', role: 'rack_tech', shift });
      }
      if (!state.staff.some((s) => s.role === 'mep_engineer' && s.shift === shift)) {
        dispatchAction(state, { type: 'HIRE_STAFF', role: 'mep_engineer', shift });
      }
    }
  }

  // Let 3-shift staff handle equipment maintenance for $0 instead of paying $15k/click emergency fees!

  // 3. Shield noise if boundary approaches night limit (prefer cheap $180k sound barriers; only buy $2.5M parcel if flush with cash)
  if (state.regulation.noiseBoundaryDb > state.site.noiseLimitNightDb - 0.5) {
    if (
      state.regulation.noiseViolationDays > 15 &&
      state.finance.cashUsd > state.site.parcelCostUsd + 5_000_000
    ) {
      dispatchAction(state, { type: 'BUY_LAND_PARCEL' });
    } else if (state.finance.cashUsd > 500_000) {
      const noisyList = [...state.buildings]
        .filter((b) => b.constructionRemainingDays <= 0 && b.noiseDb >= 55 && b.kind !== 'diesel_gen')
        .sort((a, b) => b.noiseDb - a.noiseDb);
      let placedShield = false;
      for (const src of noisyList) {
        const spots = [
          { id: 'sound_barrier', x: Math.max(1, src.x), y: Math.max(1, src.y - 2) },
          { id: 'sound_barrier', x: Math.max(1, src.x), y: Math.min(state.campusHeight - 2, src.y + src.height + 1) },
          { id: 'green_park', x: Math.max(1, src.x - 5), y: Math.max(1, src.y) },
          { id: 'green_park', x: Math.min(state.campusWidth - 5, src.x + src.width + 1), y: Math.max(1, src.y) },
        ];
        for (const s of spots) {
          if (
            dispatchAction(state, {
              type: 'PLACE_CAMPUS_BUILDING',
              catalogId: s.id,
              x: s.x,
              y: s.y,
              busGroup: 'SHARED',
            }).ok
          ) {
            placedShield = true;
            break;
          }
        }
        if (placedShield) break;
      }
      if (!placedShield) {
        tryPlaceCampusBuilding(state, 'sound_barrier', 'SHARED', 250_000);
      }
    }
    if (state.regulation.communityTrust < 45 && state.finance.cashUsd > 700_000) {
      dispatchAction(state, { type: 'DONATE_COMMUNITY_PROJECT', project: 'sound_barrier_subsidy' });
    }
  }

  // 4. Establish 2N Bus B redundancy (Substation B + UPS B) for Tier IV
  const hasSubB = state.buildings.some(
    (b) => (b.kind === 'grid_substation' || b.kind === 'hv_substation') && b.busGroup === 'B',
  );
  if (!hasSubB && state.finance.cashUsd > 4_000_000) {
    tryPlaceCampusBuilding(state, 'substation_10mw', 'B', 2_000_000);
  }
  const hasUpsB = state.buildings.some((b) => b.kind === 'ups_bank' && b.busGroup === 'B');
  if (hasSubB && !hasUpsB && state.finance.cashUsd > 2_500_000) {
    tryPlaceCampusBuilding(state, 'ups_lead_1mw', 'B', 1_500_000);
  }

  // Scale UPS A/B to 3MW Lithium only out of strong organic profits (Tier 3 Cloud scales without it!)
  if (
    state.research.unlockedTechIds.includes('tech_p2_ppa_renewables_bess') &&
    state.totalItKw > 700 &&
    state.finance.cashUsd > 7_500_000
  ) {
    if (!state.buildings.some((b) => b.catalogId === 'ups_lithium_3mw' && b.busGroup === 'A')) {
      tryPlaceCampusBuilding(state, 'ups_lithium_3mw', 'A', 4_500_000);
    }
    if (!state.buildings.some((b) => b.catalogId === 'ups_lithium_3mw' && b.busGroup === 'B')) {
      tryPlaceCampusBuilding(state, 'ups_lithium_3mw', 'B', 4_500_000);
    }
  }

  // 5. Build 1 R&D Center ONLY once Era-2 revenue covers its $22k/mo OPEX (base 5 RP/day unlocks Era 2 free!)
  if (
    state.buildings.filter((b) => b.kind === 'rd_center').length < 1 &&
    state.finance.monthlyRevenueUsd > 340_000 &&
    state.finance.cashUsd > 3_500_000
  ) {
    tryPlaceCampusBuilding(state, 'rd_center', 'SHARED', 2_000_000);
  }

  // 6. Queue next eligible research tech (prioritize Era 2 Compute & Cooling first!)
  if (!state.research.activeTechId) {
    const priorityOrder = [
      'tech_c2_containment_2n',
      'tech_k2_crah_economizer',
      'tech_p2_ppa_renewables_bess',
      'tech_a2_dcim_scada',
      'tech_k3_cdu_dry',
      'tech_c3_liquid_ai_hall',
      'tech_p3_vpp_dr_sofc',
      'tech_a3_ai_ops',
    ];
    const candidates = [...TECH_TREE_CATALOG]
      .filter((t) => !state.research.unlockedTechIds.includes(t.id))
      .sort((a, b) => {
        const ia = priorityOrder.indexOf(a.id);
        const ib = priorityOrder.indexOf(b.id);
        if (ia !== -1 || ib !== -1) {
          return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
        }
        return a.era - b.era || a.moneyCostUsd - b.moneyCostUsd;
      });

    for (const tech of candidates) {
      // Unlock Era 3-4 techs once campus reaches strong revenue & healthy cash
      if (tech.era >= 3 && (state.finance.monthlyRevenueUsd < 450_000 || state.finance.cashUsd < 3_500_000)) {
        continue;
      }
      const reserveNeeded = tech.era <= 2 ? 1_500_000 : 1_500_000;
      if (state.finance.cashUsd - tech.moneyCostUsd < reserveNeeded) continue;
      if (canStartResearch(state, tech.id).ok) {
        dispatchAction(state, { type: 'START_RESEARCH', techId: tech.id });
        break;
      }
    }
  }

  // 7. Build Gen-2 Data Halls (1000 Gbps each!) on low-latency sites (<=20ms) once tech_c2_containment_2n is unlocked
  // Backed by ONE single Grade-A 10-year $9M PF loan (~$102k/mo) — keeps debt service lean while funding anchor racks!
  const gen2Halls = Object.values(state.halls).filter((h) => h.era >= 2);
  const hasGen2Hall = gen2Halls.length > 0;
  if (
    state.site.networkLatencyMs <= 20 &&
    state.research.unlockedTechIds.includes('tech_c2_containment_2n') &&
    !hasGen2Hall
  ) {
    if (state.finance.loans.length === 0) {
      dispatchAction(state, { type: 'TAKE_LOAN', amountUsd: 9_000_000, termMonths: 120 });
    }
    tryPlaceCampusBuilding(state, 'data_hall_s2', 'SHARED', 3_000_000);
  }
  // Liquidity bridge if temporary contract renewal gap dips cash below $500k (at most 1 small $3M facility)
  if (
    state.finance.cashUsd < 500_000 &&
    hasGen2Hall &&
    state.finance.loans.length < 2
  ) {
    dispatchAction(state, { type: 'TAKE_LOAN', amountUsd: 3_000_000, termMonths: 120 });
  }
  // Build a second Gen-2 Data Hall ONLY out of strong operating profits once cash exceeds $14M
  if (
    state.site.networkLatencyMs <= 20 &&
    gen2Halls.length === 1 &&
    state.finance.monthlyRevenueUsd > 450_000 &&
    state.finance.cashUsd > 14_000_000
  ) {
    tryPlaceCampusBuilding(state, 'data_hall_s2', 'SHARED', 6_000_000);
  }
  // Prepay debt ONLY once operating profits fill treasury above $18M
  if (
    state.finance.monthlyRevenueUsd > 450_000 &&
    state.finance.cashUsd > 18_000_000 &&
    state.finance.loans.length > 0
  ) {
    const loan = state.finance.loans[0];
    const pay = Math.min(loan.remainingPrincipalUsd, 3_000_000);
    dispatchAction(state, { type: 'REPAY_LOAN', loanId: loan.id, amountUsd: pay });
  }

  // 8. Maintain PDU / Cooling / 2N wiring across all operational halls
  const activeSubB = state.buildings.some(
    (b) =>
      (b.kind === 'grid_substation' || b.kind === 'hv_substation') &&
      b.busGroup === 'B' &&
      b.constructionRemainingDays <= 0,
  );
  const activeUpsB = state.buildings.some(
    (b) => b.kind === 'ups_bank' && b.busGroup === 'B' && b.constructionRemainingDays <= 0,
  );
  const dualReady = activeSubB && activeUpsB;

  let dagNeedsRebuild = false;
  for (const hall of Object.values(state.halls)) {
    const parent = state.buildings.find((b) => b.linkedHallId === hall.hallId);
    if (parent && parent.constructionRemainingDays > 0) continue;

    ensureHallBasicInfra(state, hall, dualReady);
    if (dualReady) {
      for (const t of hall.tiles) {
        if ((t.kind === 'rack' || t.kind === 'busway') && t.busGroup !== 'SHARED') {
          t.busGroup = 'SHARED';
          dagNeedsRebuild = true;
        }
      }
    }
  }
  if (dagNeedsRebuild) {
    evaluatePowerDag(state, { forceRebuild: true });
  }

  // 9. Select target hall with best network bandwidth headroom (prefer Gen-2+ hall for high-margin workloads!)
  const readyHalls = Object.values(state.halls)
    .filter((h) => {
      const parent = state.buildings.find((b) => b.linkedHallId === h.hallId);
      return !parent || parent.constructionRemainingDays <= 0;
    })
    .sort((a, b) => b.era - a.era);

  const rackBus: 'A' | 'SHARED' = dualReady ? 'SHARED' : 'A';
  // Sort offers by CAPEX ROI (monthly revenue per CAPEX dollar — Cloud IaaS & HFT lead!)
  const sortedOffers = [...state.contractOffers].sort((a, b) => {
    const score = (o: typeof a) =>
      o.clientType === 'CLOUD_IAAS'
        ? 3
        : o.clientType === 'HFT_FINANCE'
          ? 2
          : o.clientType === 'AI_INFERENCE' || o.clientType === 'AI_TRAINING'
            ? 4
            : 1;
    return score(b) - score(a) || b.monthlyRevenueUsd - a.monthlyRevenueUsd;
  });

  for (const offer of sortedOffers) {
    if (offer.requiredTier > state.powerDag.effectiveCampusTier) continue;
    if (offer.maxLatencyMs !== null && state.site.networkLatencyMs > offer.maxLatencyMs) continue;

    // Try signing onto existing free racks first
    if (dispatchAction(state, { type: 'SIGN_CONTRACT', offerId: offer.id }).ok) continue;

    // On urban (high spot + carbon tax), only Cloud/HFT/AI deliver strong positive gross margin
    const isHighMargin = offer.clientType === 'HFT_FINANCE' || offer.clientType === 'CLOUD_IAAS';
    if (!isHighMargin && state.site.networkLatencyMs <= 20) {
      continue;
    }

    const rackId = chooseRackForClient(state, offer.clientType);
    if (!rackId) continue;
    const spec = RACK_CATALOG_BY_ID[rackId];
    if (!spec) continue;

    const existingFreeKw = Object.values(state.halls)
      .flatMap((h) => h.tiles)
      .filter((t) => {
        if (t.kind !== 'rack' || t.contractId) return false;
        const s = RACK_CATALOG_BY_ID[t.catalogId];
        return Boolean(s && s.supportedClients.includes(offer.clientType));
      })
      .reduce((sum, r) => sum + r.ratedKw, 0);

    const neededKw = Math.max(0, offer.contractedItKw - existingFreeKw);
    const racksNeeded = Math.ceil(neededKw / spec.itPowerKw);
    const estimatedCost = racksNeeded * (spec.capexUsd + 1_500);
    const minReserve =
      isHighMargin && existingFreeKw > 0
        ? 200_000
        : isHighMargin
          ? 250_000
          : 1_800_000;

    // On urban (1.6ms Spine-Leaf), HFT (<5ms) fits up to 96% fabric util; Cloud (<=20ms) tolerates up to 160%
    const gbpsPerKw =
      offer.clientType === 'HFT_FINANCE' ? 2.0 : offer.clientType === 'CLOUD_IAAS' ? 1.5 : 0.5;
    const bwCapFactor =
      offer.clientType === 'CLOUD_IAAS' && state.site.networkLatencyMs <= 10
        ? 1.65
        : state.site.networkLatencyMs <= 5
          ? 0.96
          : 0.85;
    const totalBwFree = readyHalls.reduce(
      (sum, h) => sum + Math.max(0, h.networkBandwidthGbps * bwCapFactor - h.networkUsedGbps),
      0,
    );
    if (offer.contractedItKw * gbpsPerKw > totalBwFree) continue;

    if (
      racksNeeded > 0 &&
      racksNeeded <= 100 &&
      state.finance.cashUsd - estimatedCost > minReserve
    ) {
      let placedCount = 0;
      for (const h of readyHalls) {
        while (placedCount < racksNeeded) {
          if (!tryPlaceRackInHall(state, h, rackId, rackBus)) break;
          placedCount += 1;
        }
        if (placedCount >= racksNeeded) break;
      }
      if (placedCount >= racksNeeded) {
        dispatchAction(state, { type: 'SIGN_CONTRACT', offerId: offer.id });
        // Immediately install matching CRAH/CRAC cooling for newly placed racks so zero racks overheat!
        for (const h of readyHalls) {
          ensureHallBasicInfra(state, h, dualReady);
        }
      }
    }
  }

  // 10. Keep external cooling capacity >= installed rack kW so CRAH units always deliver 100% cooling (no overheating!)
  const totalCampusRackKw = Object.values(state.halls)
    .flatMap((h) => h.tiles)
    .filter((t) => t.kind === 'rack')
    .reduce((sum, r) => sum + r.ratedKw, 0);
  const extCoolCapKw = state.buildings
    .filter(
      (b) =>
        b.kind === 'air_chiller' ||
        b.kind === 'centrifugal_tower' ||
        b.kind === 'economizer' ||
        b.kind === 'dry_cooler',
    )
    .reduce((s, b) => s + b.ratedKw, 0);
  if (extCoolCapKw < totalCampusRackKw * 1.15 && state.finance.cashUsd > 1_200_000) {
    if (state.research.unlockedTechIds.includes('tech_k3_cdu_dry')) {
      tryPlaceCampusBuilding(state, 'dry_cooler_4mw', 'SHARED', 1_000_000);
    } else if (state.research.unlockedTechIds.includes('tech_k2_crah_economizer')) {
      tryPlaceCampusBuilding(state, 'economizer_1500kw', 'SHARED', 800_000);
    } else {
      tryPlaceCampusBuilding(state, 'air_chiller_500kw', 'SHARED', 800_000);
    }
  }

  // 11. Add Solar & BESS once strongly cash-flow positive with organic cash reserve
  if (
    state.research.unlockedTechIds.includes('tech_p2_ppa_renewables_bess') &&
    state.finance.monthlyRevenueUsd > 500_000
  ) {
    if (
      state.buildings.filter((b) => b.kind === 'solar_array').length < 1 &&
      state.finance.cashUsd > 9_000_000
    ) {
      tryPlaceCampusBuilding(state, 'solar_array_2mw', 'A', 6_000_000);
    }
    if (
      state.buildings.filter((b) => b.kind === 'bess').length < 1 &&
      state.finance.cashUsd > 20_000_000
    ) {
      tryPlaceCampusBuilding(state, 'bess_10mw_40mwh', 'A', 6_000_000);
    }
  }
}

describe('Automated Multi-Year Bot Soak Test (Headless Balance & Stability)', () => {
  it('runs a deterministic 6-year (2160-day) progression soak on urban without NaN, bankruptcy, or money explosion', () => {
    const state = createNewGame('urban', 42);
    const initialCash = state.finance.cashUsd;
    const initialRevenue = state.contracts.reduce((s, c) => s + c.monthlyRevenueUsd, 0);

    const totalFortnights = 144; // 6 full in-game years (2,160 days)
    let peakMonthlyRevenue = initialRevenue;
    let peakItKw = state.totalItKw;

    for (let step = 0; step < totalFortnights; step++) {
      runBotMonthlyDecision(state);
      fastForwardDays(state, 15);
      assertNoNaNOrInvariantViolations(state);

      if (state.finance.monthlyRevenueUsd > peakMonthlyRevenue) {
        peakMonthlyRevenue = state.finance.monthlyRevenueUsd;
      }
      if (state.totalItKw > peakItKw) {
        peakItKw = state.totalItKw;
      }
      if (state.gameOver) {
        const f = state.finance;
        throw new Error(
          `Urban soak gameOver at day ${state.totalElapsedDays}: reason="${state.gameOverReason}", cash=${Math.round(f.cashUsd)}, rev=${Math.round(f.monthlyRevenueUsd)}, pwr=${Math.round(f.monthlyPowerCostUsd)}, opex=${Math.round(f.monthlyOpexUsd)}, staff=${Math.round(f.monthlyStaffCostUsd)}, pen=${Math.round(f.monthlyPenaltyUsd)}, carb=${Math.round(f.monthlyCarbonTaxUsd)}, int=${Math.round(f.monthlyInterestUsd)}, pue=${state.powerDag.campusPue.toFixed(2)}, itKw=${state.totalItKw.toFixed(1)}, tier=${state.powerDag.effectiveCampusTier}, era=${state.research.currentEra}, contracts=${state.contracts.filter((c) => c.isActive).length}, noise=${state.regulation.noiseBoundaryDb.toFixed(1)}`,
        );
      }
    }

    console.info(
      `[SoakBot 6y Urban] days=${state.totalElapsedDays} era=${state.research.currentEra} tier=${state.powerDag.effectiveCampusTier} techs=${state.research.unlockedTechIds.length} cash=$${Math.round(state.finance.cashUsd).toLocaleString()} netWorth=$${Math.round(state.finance.netWorthUsd).toLocaleString()} peakRev=$${Math.round(peakMonthlyRevenue).toLocaleString()}/mo peakIt=${peakItKw.toFixed(1)}kW pue=${state.powerDag.campusPue.toFixed(2)} wue=${state.campusWue.toFixed(2)} trust=${state.regulation.communityTrust.toFixed(1)} noise=${state.regulation.noiseBoundaryDb.toFixed(1)}dB`,
    );

    // Should survive 6 years cleanly on sane bot play
    expect(state.gameOver).toBe(false);
    expect(state.finance.isBankrupt).toBe(false);
    expect(state.totalElapsedDays).toBeGreaterThanOrEqual(2160);

    // Must advance beyond Era 1 and unlock multiple technologies
    expect(state.research.currentEra).toBeGreaterThanOrEqual(2);
    expect(state.research.unlockedTechIds.length).toBeGreaterThan(5);

    // Healthy economic progression: revenue grew massively, no infinite money explosion
    expect(peakMonthlyRevenue).toBeGreaterThan(initialRevenue * 10);
    expect(peakItKw).toBeGreaterThan(200);
    expect(state.finance.cashUsd).toBeGreaterThan(0);
    expect(state.finance.cashUsd).toBeLessThan(50_000_000_000);
    expect(state.finance.netWorthUsd).toBeGreaterThan(initialCash * 0.5);
  }, 180_000);

  it('runs all 4 starting sites cleanly for a full 365-day year across all 4 seasons', () => {
    const sites: SiteId[] = ['urban', 'nordic', 'desert', 'coastal'];

    for (const siteId of sites) {
      const state = createNewGame(siteId, 100 + sites.indexOf(siteId));
      const seasonsSeen = new Set<string>();

      let remaining = 365;
      let stepIdx = 0;
      while (remaining > 0) {
        const chunk = Math.min(15, remaining);
        if (stepIdx % 2 === 0) {
          runBotMonthlyDecision(state);
        }
        fastForwardDays(state, chunk);
        remaining -= chunk;
        stepIdx += 1;

        seasonsSeen.add(state.weather.season);
        assertNoNaNOrInvariantViolations(state);
        if (state.gameOver) {
          throw new Error(
            `Site ${siteId} gameOver at day ${state.totalElapsedDays}: reason="${state.gameOverReason}", cash=${Math.round(state.finance.cashUsd)}, trust=${state.regulation.communityTrust.toFixed(1)}, noiseDb=${state.regulation.noiseBoundaryDb.toFixed(1)}, noiseViolDays=${state.regulation.noiseViolationDays}`,
          );
        }
      }

      expect(state.gameOver).toBe(false);
      expect(state.totalElapsedDays).toBeGreaterThanOrEqual(365);
      expect(seasonsSeen.size).toBe(4);
      expect(seasonsSeen.has('spring')).toBe(true);
      expect(seasonsSeen.has('summer')).toBe(true);
      expect(seasonsSeen.has('autumn')).toBe(true);
      expect(seasonsSeen.has('winter')).toBe(true);
    }
  }, 60_000);
});
