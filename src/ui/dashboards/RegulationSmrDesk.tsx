import {
  Atom,
  CheckCircle2,
  Droplets,
  Flame,
  HeartHandshake,
  Landmark,
  ShieldAlert,
  Volume2,
  X,
} from 'lucide-react';
import { TIER_LABELS, formatUsd } from '../format';
import { useGameStore } from '../store';

export function RegulationSmrDesk() {
  const state = useGameStore((s) => s.state);
  useGameStore((s) => s.revision);
  const activeModal = useGameStore((s) => s.activeModal);
  const setActiveModal = useGameStore((s) => s.setActiveModal);
  const dispatch = useGameStore((s) => s.dispatch);

  if (activeModal !== 'regulation') return null;

  const reg = state.regulation;
  const smrTechUnlocked = state.research.unlockedTechIds.includes('tech_p4_smr_microgrid');
  const isNight = state.weather.hourOfDay < 6 || state.weather.hourOfDay >= 22;
  const activeNoiseLimit = isNight ? state.site.noiseLimitNightDb : state.site.noiseLimitDayDb;
  const noiseExceed = reg.noiseBoundaryDb > activeNoiseLimit;

  const smrStages = [
    {
      stage: 1,
      title: '1단계: 지역사회 공청회 통과',
      reqText: `지역사회 신뢰도 80+ (현재 ${reg.communityTrust.toFixed(1)}) · SMR 기술 해금`,
      fee: '$2.0M',
      met: reg.communityTrust >= 80 && smrTechUnlocked,
      passed: reg.smrLicenseStage >= 1,
    },
    {
      stage: 2,
      title: '2단계: 원자력 안전 감사 (2년 무사고)',
      reqText: `연속 무사고 730일+ (현재 ${reg.incidentFreeDays}일)`,
      fee: '$5.0M',
      met: reg.smrLicenseStage >= 1 && reg.incidentFreeDays >= 730,
      passed: reg.smrLicenseStage >= 2,
    },
    {
      stage: 3,
      title: '3단계: Tier IV 캠퍼스 스트레스 테스트',
      reqText: `캠퍼스 2N 이중화 Tier IV 달성 (현재 ${TIER_LABELS[state.powerDag.effectiveCampusTier]})`,
      fee: '$8.0M',
      met: reg.smrLicenseStage >= 2 && state.powerDag.effectiveCampusTier >= 4,
      passed: reg.smrLicenseStage >= 3 || reg.smrLicensed,
    },
  ];

  const donations: {
    id: 'green_park' | 'sound_barrier_subsidy' | 'district_heating_grant';
    title: string;
    cost: number;
    effect: string;
  }[] = [
    {
      id: 'green_park',
      title: '지역 녹지 공원 조성 기부',
      cost: 350_000,
      effect: '지역사회 신뢰도 +8 즉시 상승',
    },
    {
      id: 'sound_barrier_subsidy',
      title: '인근 주거지 방음 지원금',
      cost: 500_000,
      effect: '신뢰도 +10 · 소음 민원 누적 -15일 감면',
    },
    {
      id: 'district_heating_grant',
      title: '지자체 폐열 지역난방 무상 협약',
      cost: 900_000,
      effect: '신뢰도 +14 · 지역난방 협약 활성화(일일 신뢰도 가산)',
    },
  ];

  return (
    <div className="pointer-events-auto fixed inset-0 z-40 flex items-center justify-center bg-slate-950/75 backdrop-blur-sm p-4">
      <div className="sg-panel flex max-h-[88vh] w-full max-w-5xl flex-col rounded-xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3">
          <div className="flex items-center gap-2.5">
            <Landmark className="h-5 w-5 text-emerald-400" />
            <div>
              <h2 className="text-base font-bold text-white">
                규제 · 지역사회 신뢰도 & SMR 3단계 인허가
              </h2>
              <p className="text-xs text-slate-400">
                소음·탄소세·용수 규제 모니터링, 지역 공헌 투자, SMR 소형모듈원자로 인허가 심사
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
          {/* Top Metrics: Trust, Noise, Carbon & Water */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {/* Community Trust */}
            <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-3.5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 font-semibold text-slate-200">
                  <HeartHandshake className="h-4 w-4 text-emerald-400" />
                  <span>지역사회 신뢰도</span>
                </span>
                <span
                  className={`font-mono text-base font-bold ${
                    reg.communityTrust >= 80
                      ? 'text-emerald-400'
                      : reg.communityTrust >= 50
                        ? 'text-amber-300'
                        : 'text-rose-400'
                  }`}
                >
                  {reg.communityTrust.toFixed(1)} / 100
                </span>
              </div>
              <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-800">
                <div
                  className={`h-full transition-all ${
                    reg.communityTrust >= 80
                      ? 'bg-emerald-400'
                      : reg.communityTrust >= 50
                        ? 'bg-amber-400'
                        : 'bg-rose-500'
                  }`}
                  style={{ width: `${Math.min(100, reg.communityTrust)}%` }}
                />
              </div>
              <div className="flex justify-between font-mono text-[10px] text-slate-400">
                <span>연속 무사고 {reg.incidentFreeDays}일</span>
                <span>SMR 공청회 기준: 80+</span>
              </div>
            </div>

            {/* Noise Compliance */}
            <div
              className={`rounded-xl border p-3.5 space-y-2 ${
                noiseExceed
                  ? 'border-rose-500/70 bg-rose-950/25'
                  : 'border-slate-800 bg-slate-900/80'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 font-semibold text-slate-200">
                  <Volume2 className={`h-4 w-4 ${noiseExceed ? 'text-rose-400' : 'text-cyan-400'}`} />
                  <span>캠퍼스 경계선 소음</span>
                </span>
                <span
                  className={`font-mono text-base font-bold ${
                    noiseExceed ? 'text-rose-400' : 'text-emerald-300'
                  }`}
                >
                  {reg.noiseBoundaryDb.toFixed(1)} dB
                </span>
              </div>
              <div className="font-mono text-[11px] text-slate-300">
                주간 상한 {state.site.noiseLimitDayDb}dB · 야간 상한 {state.site.noiseLimitNightDb}dB
              </div>
              <div className="flex justify-between font-mono text-[10px]">
                <span className={reg.noiseViolationDays > 0 ? 'text-amber-300' : 'text-slate-400'}>
                  소음 초과 누적: {reg.noiseViolationDays}일
                </span>
                {reg.expansionFrozenDays > 0 && (
                  <span className="text-rose-400 font-bold">
                    확장 동결 {reg.expansionFrozenDays}일
                  </span>
                )}
              </div>
            </div>

            {/* Carbon & Water */}
            <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-3.5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 font-semibold text-slate-200">
                  <Droplets className="h-4 w-4 text-sky-400" />
                  <span>탄소세 & 수자원 규제</span>
                </span>
                <span className="font-mono text-[11px] text-amber-300">
                  ${reg.carbonTaxPerTon}/tCO₂
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 font-mono text-[11px]">
                <div>
                  <span className="text-slate-500 block text-[10px]">누적 탄소 배출</span>
                  <span className="text-slate-100 font-semibold">
                    {reg.cumulativeCarbonTons.toFixed(1)} t
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block text-[10px]">용수 할당 비율</span>
                  <span
                    className={`font-semibold ${
                      reg.waterQuotaRatio < 1 ? 'text-amber-300' : 'text-sky-300'
                    }`}
                  >
                    {Math.round(reg.waterQuotaRatio * 100)}%
                  </span>
                </div>
              </div>
              <div className="flex items-center gap-2 text-[10px] font-mono">
                <span
                  className={`rounded px-1.5 py-0.2 ${
                    reg.re100Mandated
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : 'bg-slate-800 text-slate-400'
                  }`}
                >
                  RE100 의무화: {reg.re100Mandated ? '시행 중' : '미시행'}
                </span>
                {reg.districtHeatingActive && (
                  <span className="rounded bg-amber-500/20 px-1.5 py-0.2 text-amber-300">
                    지역난방 협약 ✓
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* SMR 3-Stage Licensing Gate */}
          <div className="rounded-xl border border-cyan-500/40 bg-slate-900/85 p-4 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Atom className="h-5 w-5 text-cyan-400" />
                <div>
                  <h3 className="text-sm font-bold text-white">
                    SMR 소형모듈원자로 3단계 안전 인허가 게이트
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    3단계 심사를 모두 통과하면 캠퍼스에 50MW 24/7 무탄소 SMR 원자로를 건설할 수 있습니다.
                  </p>
                </div>
              </div>

              {reg.smrLicensed ? (
                <span className="flex items-center gap-1.5 rounded-lg bg-emerald-500/20 border border-emerald-400 px-3 py-1.5 font-bold text-emerald-300">
                  <CheckCircle2 className="h-4 w-4" /> 최종 건설 인허가 승인됨
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() =>
                    dispatch(
                      { type: 'SUBMIT_SMR_STAGE' },
                      `SMR ${reg.smrLicenseStage + 1}단계 심사 통과!`,
                    )
                  }
                  className="rounded-lg bg-cyan-500 px-4 py-1.5 text-xs font-bold text-slate-950 hover:bg-cyan-400 transition-colors"
                >
                  SMR {reg.smrLicenseStage + 1}단계 심사 제출
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {smrStages.map((s) => (
                <div
                  key={s.stage}
                  className={`rounded-lg border p-3 space-y-1.5 ${
                    s.passed
                      ? 'border-emerald-500/60 bg-emerald-950/25'
                      : s.met
                        ? 'border-cyan-400/70 bg-cyan-950/25'
                        : 'border-slate-800 bg-slate-950/70'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-slate-100">{s.title}</span>
                    {s.passed ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
                    ) : s.met ? (
                      <Flame className="h-4 w-4 text-cyan-400 shrink-0" />
                    ) : (
                      <ShieldAlert className="h-4 w-4 text-slate-500 shrink-0" />
                    )}
                  </div>
                  <p className="text-[11px] text-slate-300">{s.reqText}</p>
                  <div className="font-mono text-[10px] text-amber-300">심사 수수료: {s.fee}</div>
                </div>
              ))}
            </div>
          </div>

          {/* Community Contribution Donations */}
          <div className="space-y-2.5">
            <h3 className="font-bold text-slate-200">지역사회 공헌 및 민원 해소 프로젝트</h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {donations.map((d) => (
                <div
                  key={d.id}
                  className="rounded-xl border border-slate-700/80 bg-slate-900/80 p-3.5 flex flex-col justify-between space-y-2.5"
                >
                  <div className="space-y-1">
                    <div className="font-bold text-white">{d.title}</div>
                    <p className="text-[11px] text-emerald-300">{d.effect}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      dispatch(
                        { type: 'DONATE_COMMUNITY_PROJECT', project: d.id },
                        `${d.title} 집행 완료`,
                      )
                    }
                    className="w-full rounded-lg border border-emerald-500/50 bg-emerald-500/15 py-1.5 font-mono text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25 transition-colors"
                  >
                    기부 집행 ({formatUsd(d.cost)})
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
