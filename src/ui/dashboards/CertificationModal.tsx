import {
  AlertTriangle,
  Award,
  CheckCircle2,
  Infinity as InfinityIcon,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import { TIER_LABELS, formatUptimePct } from '../format';
import { useGameStore } from '../store';

export function CertificationModal() {
  const state = useGameStore((s) => s.state);
  useGameStore((s) => s.revision);
  const activeModal = useGameStore((s) => s.activeModal);
  const setActiveModal = useGameStore((s) => s.setActiveModal);
  const dispatch = useGameStore((s) => s.dispatch);

  if (activeModal !== 'certification') return null;

  const cert = state.certTracker;
  const pct = Math.min(100, Math.round((cert.consecutiveDays / 365) * 100));

  const criteria = [
    {
      id: 'zero_grid',
      title: '1. 에너지 완전 독립 (Zero-Grid)',
      target: '외부 전력망 수전량 0 kWh',
      current: `${cert.gridImportKwhWindow.toFixed(1)} kWh (실시간 수전 ${Math.round(
        state.powerMarket.gridImportKw,
      )} kW)`,
      passed: cert.gridImportKwhWindow <= 0.01 && state.powerMarket.gridImportKw <= 1,
    },
    {
      id: 'zero_human',
      title: '2. 완전 무인화 (Lights-Out)',
      target: '현장 인력 개입 0회',
      current: `누적 개입 ${cert.humanInterventionsWindow}회 · 통합 자율화 ${Math.round(
        state.overallAutonomyPct,
      )}%`,
      passed: cert.humanInterventionsWindow === 0 && state.overallAutonomyPct >= 95,
    },
    {
      id: 'tier4_sla',
      title: '3. 무중단 신뢰성 (Tier IV SLA)',
      target: 'Tier IV 2N & 가동률 ≥ 99.995%',
      current: `${TIER_LABELS[state.powerDag.effectiveCampusTier]} · 최저 SLA ${formatUptimePct(
        cert.minSlaWindow,
      )}`,
      passed: state.powerDag.effectiveCampusTier >= 4 && cert.minSlaWindow >= 0.99995,
    },
    {
      id: 'pue_netzero',
      title: '4. 초고효율 & 탄소중립 (Net-Zero)',
      target: '평균 PUE ≤ 1.05 & 순탄소 ≤ 0t',
      current: `PUE ${state.powerDag.campusPue.toFixed(2)} · 순탄소 ${cert.netCarbonTonsWindow.toFixed(
        1,
      )}t`,
      passed: state.powerDag.campusPue <= 1.05 && cert.netCarbonTonsWindow <= 0.01,
    },
    {
      id: 'scale_100mw',
      title: '5. 하이퍼스케일 규모 (100 MW+)',
      target: '활성 IT 부하 100 MW 이상 유지',
      current: `${(state.totalItKw / 1000).toFixed(2)} MW`,
      passed: state.totalItKw / 1000 >= 100,
    },
  ];

  return (
    <div className="pointer-events-auto fixed inset-0 z-40 flex items-center justify-center bg-slate-950/75 backdrop-blur-sm p-4">
      <div className="sg-panel flex max-h-[88vh] w-full max-w-4xl flex-col rounded-xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3">
          <div className="flex items-center gap-2.5">
            <Award className="h-5 w-5 text-amber-400" />
            <div>
              <h2 className="text-base font-bold text-white">
                「Sovereign Autonomous Campus」 365일 최종 인증 트래커
              </h2>
              <p className="text-xs text-slate-400">
                아래 5대 공학·운영 기준을 365일 연속 동시 달성하여 완전 자율형 에너지 독립 캠퍼스를 인증받으세요.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setActiveModal(null)}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="overflow-y-auto p-5 space-y-5 text-xs">
          {/* Victory Certificate Banner */}
          {cert.isCertified && (
            <div className="rounded-xl border-2 border-amber-400 bg-gradient-to-r from-amber-950/70 via-emerald-950/60 to-cyan-950/70 p-4 text-center space-y-1.5 shadow-xl">
              <div className="inline-flex items-center gap-2 font-mono text-xs font-bold tracking-widest text-amber-300 uppercase">
                <ShieldCheck className="h-5 w-5" /> CERTIFICATION GRANTED
              </div>
              <h3 className="text-xl font-extrabold text-white">
                「Sovereign Autonomous Campus」 최종 인증 달성!
              </h3>
              <p className="text-xs text-slate-200">
                외부 전력망과 현장 인력 개입 없이 100MW+ AI 데이터센터를 365일간 무중단으로 가동했습니다.
              </p>
            </div>
          )}

          {/* 365-Day Streak Progress Bar */}
          <div className="rounded-xl border border-slate-800 bg-slate-900/85 p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="font-bold text-slate-100 text-sm">연속 인증 달성 일수</span>
              <span className="font-mono text-lg font-extrabold text-amber-300">
                {cert.consecutiveDays} / 365일 ({pct}%)
              </span>
            </div>
            <div className="h-3.5 w-full overflow-hidden rounded-full bg-slate-800 border border-slate-700">
              <div
                className="h-full bg-gradient-to-r from-amber-500 via-emerald-400 to-cyan-400 transition-all"
                style={{ width: `${pct}%` }}
              />
            </div>

            {cert.lastResetReason && (
              <div className="flex items-center gap-2 rounded-lg border border-rose-500/40 bg-rose-950/30 px-3 py-2 text-[11px] text-rose-200">
                <AlertTriangle className="h-4 w-4 text-rose-400 shrink-0" />
                <span>최근 카운터 리셋 사유: {cert.lastResetReason}</span>
              </div>
            )}

            {/* Recent Daily History Strip */}
            {cert.dailyHistory.length > 0 && (
              <div className="space-y-1 pt-1">
                <div className="text-[10px] text-slate-400">최근 일일 평가 이력</div>
                <div className="flex flex-wrap gap-1">
                  {cert.dailyHistory.slice(-60).map((d, i) => (
                    <span
                      key={i}
                      title={`Day ${d.day}: ${d.passed ? '통과' : d.failReason ?? '미달'}`}
                      className={`h-2.5 w-2.5 rounded-sm ${
                        d.passed ? 'bg-emerald-400' : 'bg-rose-500/70'
                      }`}
                    />
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* 5 Criteria Pass/Fail Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {criteria.map((c) => (
              <div
                key={c.id}
                className={`rounded-xl border p-3.5 space-y-1.5 ${
                  c.passed
                    ? 'border-emerald-500/60 bg-emerald-950/25'
                    : 'border-slate-700/80 bg-slate-900/80'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-100">{c.title}</span>
                  {c.passed ? (
                    <span className="flex items-center gap-1 font-mono text-[10px] font-bold text-emerald-400">
                      <CheckCircle2 className="h-4 w-4" /> PASS
                    </span>
                  ) : (
                    <span className="flex items-center gap-1 font-mono text-[10px] font-bold text-rose-400">
                      <XCircle className="h-4 w-4" /> 미달
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-slate-400">기준: {c.target}</div>
                <div className="font-mono text-[11px] text-cyan-300">현재: {c.current}</div>
              </div>
            ))}
          </div>

          {/* Infinite Sandbox Mode Toggle */}
          <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-3.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <InfinityIcon className="h-5 w-5 text-cyan-400" />
              <div>
                <div className="font-bold text-slate-100">무한 샌드박스 모드 (Infinite Sandbox)</div>
                <div className="text-[11px] text-slate-400">
                  파산·면허 취소 게임오버를 비활성화하고 인증 달성 이후에도 계속 메가 캠퍼스를 확장합니다.
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                dispatch(
                  { type: 'TOGGLE_SANDBOX_MODE', enabled: !cert.sandboxMode },
                  cert.sandboxMode ? '샌드박스 모드 해제' : '무한 샌드박스 모드 활성화',
                )
              }
              className={`rounded-lg border px-3.5 py-1.5 font-semibold transition-colors shrink-0 ${
                cert.sandboxMode
                  ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200'
                  : 'border-slate-700 bg-slate-950 text-slate-300 hover:border-cyan-400/60'
              }`}
            >
              {cert.sandboxMode ? '샌드박스 ON' : '샌드박스 OFF'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
