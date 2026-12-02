import { CAMPUS_SUPPORT_BY_ID, EXTERNAL_COOLING_BY_ID } from '../catalog';
import type { SimulationState } from '../types';

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function formatGameDate(state: SimulationState): string {
  const y = state.gameYear;
  const m = String(state.gameMonth).padStart(2, '0');
  const d = String(state.gameDay).padStart(2, '0');
  const h = String(state.gameHour).padStart(2, '0');
  const min = String(state.gameMinute).padStart(2, '0');
  return `${y}-${m}-${d} ${h}:${min}`;
}

function pushRegAlert(
  state: SimulationState,
  severity: 'info' | 'warning' | 'critical' | 'success',
  title: string,
  message: string,
): void {
  state.alerts.unshift({
    id: `alert_reg_${state.totalElapsedDays}_${state.alerts.length}`,
    tick: state.mediumTickCount,
    gameDateLabel: formatGameDate(state),
    severity,
    category: 'regulation',
    title,
    message,
    acknowledged: false,
  });
  if (state.alerts.length > 60) {
    state.alerts.length = 60;
  }
}

/**
 * Daily regulation, NIMBY noise tracking, Community Trust (0..100),
 * incident-free streak, and era carbon tax escalation.
 */
export function stepRegulationSlowTick(state: SimulationState, noiseViolating: boolean): void {
  const reg = state.regulation;

  // 1. Noise violation & expansion freeze tracking
  if (noiseViolating) {
    reg.noiseViolationDays += 1;
  } else if (reg.noiseViolationDays > 0) {
    reg.noiseViolationDays = Math.max(0, reg.noiseViolationDays - 1);
  }

  if (reg.expansionFrozenDays > 0) {
    reg.expansionFrozenDays = Math.max(0, reg.expansionFrozenDays - 1);
  }

  // 2. Check active fires or major incidents today
  let anyFire = false;
  for (const hall of Object.values(state.halls)) {
    if (hall.fireTiles.length > 0 || hall.tiles.some((t) => t.isOnFire)) {
      anyFire = true;
      break;
    }
  }
  if (!anyFire) {
    anyFire = state.buildings.some((b) => b.isOnFire);
  }

  if (anyFire) {
    reg.incidentFreeDays = 0;
  } else {
    reg.incidentFreeDays += 1;
  }

  // 3. Community Trust (0..100) daily delta
  let trustDelta = 0;

  // Positive contributors: district heating, green parks, clean energy, incident-free streak
  let dieselActiveCount = 0;
  let cleanGenCount = 0;
  for (const b of state.buildings) {
    if (b.constructionRemainingDays > 0 || b.isOffline) continue;

    if (b.kind === 'district_heating') {
      const spec = EXTERNAL_COOLING_BY_ID[b.catalogId];
      trustDelta += (spec?.trustBonusPerMonth ?? 2) / 30;
    } else if (b.kind === 'green_park') {
      const spec = CAMPUS_SUPPORT_BY_ID[b.catalogId];
      trustDelta += (spec?.trustBonusPerMonth ?? 1.5) / 30;
    } else if (b.kind === 'diesel_gen' && b.currentLoadKw > 0) {
      dieselActiveCount += 1;
    } else if (
      b.kind === 'solar_array' ||
      b.kind === 'wind_turbine' ||
      b.kind === 'geothermal' ||
      b.kind === 'smr'
    ) {
      cleanGenCount += 1;
    }
  }

  if (reg.districtHeatingActive) {
    trustDelta += 0.04;
  }
  if (cleanGenCount > 0 && state.powerMarket.selfSufficiencyPct >= 40) {
    trustDelta += 0.04;
  }
  if (!anyFire && !noiseViolating) {
    trustDelta += 0.02;
  }

  // Negative contributors: noise violation, diesel smoke, active fires
  if (noiseViolating) {
    trustDelta -= 0.4;
  }
  if (dieselActiveCount > 0) {
    trustDelta -= 0.25 * dieselActiveCount;
  }
  if (anyFire) {
    trustDelta -= 1.5;
  }

  // Drought water abuse penalty (evaporative cooling towers running during drought)
  if (state.weather.droughtActive && reg.waterQuotaRatio <= 0.6) {
    const activeTowers = state.buildings.filter(
      (b) => b.kind === 'centrifugal_tower' && b.constructionRemainingDays <= 0 && !b.isOffline,
    ).length;
    if (activeTowers > 0) {
      trustDelta -= 0.1 * activeTowers;
    }
  }

  reg.communityTrust = clamp(reg.communityTrust + trustDelta, 0, 100);

  // 4. Carbon tax era escalation floor
  const eraCarbonFloor: Record<number, number> = {
    1: 30,
    2: 50,
    3: 100,
    4: 150,
  };
  const floor = eraCarbonFloor[state.research.currentEra] ?? 30;
  if (reg.carbonTaxPerTon < floor) {
    reg.carbonTaxPerTon = floor;
  }

  if (state.research.currentEra >= 3 && !reg.re100Mandated) {
    reg.re100Mandated = true;
  }
}

/**
 * 3-Stage SMR Nuclear Licensing Gate:
 * - Stage 1 (Public Hearing): communityTrust >= 80, SMR tech unlocked, $2M fee
 * - Stage 2 (Safety Audit): Stage 1 + incidentFreeDays >= 730 (2 years), $5M fee
 * - Stage 3 (Stress Test): Stage 2 + Tier IV campus (effectiveCampusTier >= 4), $8M fee -> smrLicensed = true
 */
export function submitSmrLicenseStage(
  state: SimulationState,
): { ok: boolean; error?: string; stageReached?: number } {
  const reg = state.regulation;

  if (reg.smrLicensed || reg.smrLicenseStage >= 3) {
    return { ok: false, error: 'SMR 인허가가 이미 최종 승인되었습니다.' };
  }

  const smrTechUnlocked =
    state.research.unlockedTechIds.includes('tech_p4_smr_microgrid') ||
    state.research.unlockedTechIds.includes('power_smr');

  if (!smrTechUnlocked) {
    return { ok: false, error: 'SMR 소형모듈원자로 기술 연구를 먼저 완료해야 합니다.' };
  }

  if (reg.smrLicenseStage === 0) {
    const fee = 2_000_000;
    if (reg.communityTrust < 80) {
      return {
        ok: false,
        error: `1단계 공청회 통과에는 지역사회 신뢰도 80 이상이 필요합니다. (현재: ${reg.communityTrust.toFixed(1)})`,
      };
    }
    if (state.finance.cashUsd < fee) {
      return { ok: false, error: `1단계 심사 수수료($2,000,000)가 부족합니다.` };
    }
    state.finance.cashUsd -= fee;
    reg.smrLicenseStage = 1;
    pushRegAlert(
      state,
      'success',
      'SMR 1단계 공청회 통과',
      '지역사회 공청회를 통과했습니다! 다음 단계: 2년(730일) 무사고 안전 감사.',
    );
    return { ok: true, stageReached: 1 };
  }

  if (reg.smrLicenseStage === 1) {
    const fee = 5_000_000;
    if (reg.incidentFreeDays < 730) {
      return {
        ok: false,
        error: `2단계 안전 감사에는 730일(2년) 연속 무사고 기록이 필요합니다. (현재: ${reg.incidentFreeDays}일)`,
      };
    }
    if (state.finance.cashUsd < fee) {
      return { ok: false, error: `2단계 심사 수수료($5,000,000)가 부족합니다.` };
    }
    state.finance.cashUsd -= fee;
    reg.smrLicenseStage = 2;
    pushRegAlert(
      state,
      'success',
      'SMR 2단계 무사고 안전 감사 통과',
      '원자력 안전 감사를 통과했습니다! 최종 단계: Tier IV 캠퍼스 스트레스 테스트.',
    );
    return { ok: true, stageReached: 2 };
  }

  // Stage 2 -> Stage 3
  const fee = 8_000_000;
  if (state.powerDag.effectiveCampusTier < 4) {
    return {
      ok: false,
      error: `3단계 스트레스 테스트에는 캠퍼스 Tier IV(2N 이중화) 등급이 필요합니다. (현재: Tier ${state.powerDag.effectiveCampusTier})`,
    };
  }
  if (state.finance.cashUsd < fee) {
    return { ok: false, error: `3단계 심사 수수료($8,000,000)가 부족합니다.` };
  }
  state.finance.cashUsd -= fee;
  reg.smrLicenseStage = 3;
  reg.smrLicensed = true;
  pushRegAlert(
    state,
    'success',
    'SMR 최종 건설 인허가 승인!',
    '모든 3단계 원자력 안전 심사를 통과했습니다. 이제 캠퍼스에 50MW SMR 원자로를 착공할 수 있습니다!',
  );
  return { ok: true, stageReached: 3 };
}
