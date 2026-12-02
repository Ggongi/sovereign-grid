import type { SimulationState } from '../types';

function formatGameDate(state: SimulationState): string {
  const y = state.gameYear;
  const m = String(state.gameMonth).padStart(2, '0');
  const d = String(state.gameDay).padStart(2, '0');
  const h = String(state.gameHour).padStart(2, '0');
  const min = String(state.gameMinute).padStart(2, '0');
  return `${y}-${m}-${d} ${h}:${min}`;
}

/**
 * Evaluates all 5 「Sovereign Autonomous Campus」 certification conditions daily:
 * 1. dailyGridImportKwh <= 0.001 (Zero-Grid Autonomy)
 * 2. dailyHumanInterventions === 0 (100% Lights-Out, 0 human intervention)
 * 3. minSla >= 0.99995 (Tier IV SLA)
 * 4. campusPue <= 1.05 && dailyCarbonTons <= 0 (Ultra-efficient & Net-Zero)
 * 5. totalItKw >= 100_000 (100 MW+ active commercial IT)
 */
export function stepCertificationSlowTick(
  state: SimulationState,
  dailyGridImportKwh: number,
  dailyHumanInterventions: number,
  dailyCarbonTons: number,
): void {
  const tracker = state.certTracker;
  const activeContracts = state.contracts.filter((c) => c.isActive);
  const minSla =
    activeContracts.length > 0
      ? Math.min(...activeContracts.map((c) => c.currentMonthUptime))
      : 1.0;
  const campusPue = state.powerDag.campusPue;
  const totalItKw = state.totalItKw;

  tracker.activeItMw = totalItKw / 1000;

  const failReasons: string[] = [];
  if (dailyGridImportKwh > 0.001) {
    failReasons.push(`외부 수전 발생 (${dailyGridImportKwh.toFixed(1)} kWh)`);
  }
  if (dailyHumanInterventions > 0) {
    failReasons.push(`인력 개입 발생 (${dailyHumanInterventions}건)`);
  }
  if (minSla < 0.99995) {
    failReasons.push(`Tier IV SLA 미달 (${(minSla * 100).toFixed(4)}%)`);
  }
  if (campusPue > 1.05) {
    failReasons.push(`PUE 기준 초과 (${campusPue.toFixed(3)} > 1.05)`);
  }
  if (dailyCarbonTons > 0) {
    failReasons.push(`순탄소 배출 발생 (${dailyCarbonTons.toFixed(2)}t)`);
  }
  if (totalItKw < 100_000) {
    failReasons.push(`IT 부하 미달 (${(totalItKw / 1000).toFixed(1)} MW < 100 MW)`);
  }

  const passed = failReasons.length === 0;

  if (passed) {
    const prevDays = tracker.consecutiveDays;
    tracker.consecutiveDays += 1;
    tracker.gridImportKwhWindow = prevDays === 0 ? dailyGridImportKwh : tracker.gridImportKwhWindow + dailyGridImportKwh;
    tracker.humanInterventionsWindow =
      prevDays === 0 ? dailyHumanInterventions : tracker.humanInterventionsWindow + dailyHumanInterventions;
    tracker.minSlaWindow = prevDays === 0 ? minSla : Math.min(tracker.minSlaWindow, minSla);
    tracker.avgPueWindow =
      prevDays === 0 ? campusPue : (tracker.avgPueWindow * prevDays + campusPue) / (prevDays + 1);
    tracker.netCarbonTonsWindow =
      prevDays === 0 ? dailyCarbonTons : tracker.netCarbonTonsWindow + dailyCarbonTons;

    tracker.dailyHistory.push({
      day: state.totalElapsedDays,
      passed: true,
    });

    if (tracker.consecutiveDays >= 365 && !tracker.isCertified) {
      tracker.isCertified = true;
      state.alerts.unshift({
        id: `alert_cert_win_${state.totalElapsedDays}`,
        tick: state.mediumTickCount,
        gameDateLabel: formatGameDate(state),
        severity: 'success',
        category: 'autonomy',
        title: '🏆 SOVEREIGN AUTONOMOUS CAMPUS 인증 달성!',
        message:
          '365일 연속 외부 수전 0, 인력 개입 0, Tier IV SLA, PUE ≤ 1.05, Net-Zero, 100MW+를 달성했습니다!',
        acknowledged: false,
      });
      if (state.alerts.length > 60) state.alerts.length = 60;
    }
  } else {
    const reasonText = failReasons.join(' / ');
    if (tracker.consecutiveDays > 0) {
      tracker.lastResetReason = reasonText;
      state.alerts.unshift({
        id: `alert_cert_reset_${state.totalElapsedDays}`,
        tick: state.mediumTickCount,
        gameDateLabel: formatGameDate(state),
        severity: 'warning',
        category: 'autonomy',
        title: `인증 연속 달성 리셋 (${tracker.consecutiveDays}일 → 0일)`,
        message: `사유: ${reasonText}`,
        acknowledged: false,
      });
      if (state.alerts.length > 60) state.alerts.length = 60;
    }

    tracker.consecutiveDays = 0;
    tracker.gridImportKwhWindow = dailyGridImportKwh;
    tracker.humanInterventionsWindow = dailyHumanInterventions;
    tracker.minSlaWindow = minSla;
    tracker.avgPueWindow = campusPue;
    tracker.netCarbonTonsWindow = dailyCarbonTons;

    tracker.dailyHistory.push({
      day: state.totalElapsedDays,
      passed: false,
      failReason: reasonText,
    });
  }

  if (tracker.dailyHistory.length > 400) {
    tracker.dailyHistory.splice(0, tracker.dailyHistory.length - 400);
  }
}
