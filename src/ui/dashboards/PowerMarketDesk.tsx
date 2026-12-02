import { useState } from 'react';
import {
  Activity,
  BatteryCharging,
  CheckCircle2,
  Flame,
  PlugZap,
  ShieldAlert,
  TrendingUp,
  X,
  Zap,
} from 'lucide-react';
import type { BessMode } from '@/core/types';
import { formatPowerKw, formatPowerMw, formatUsd } from '../format';
import { useGameStore } from '../store';

const BESS_MODES: { mode: BessMode; labelKo: string; desc: string }[] = [
  { mode: 'auto', labelKo: '자동 차익', desc: '저가 충전 · 고가 방전' },
  { mode: 'charge', labelKo: '강제 충전', desc: '최대 출력 충전' },
  { mode: 'discharge', labelKo: '강제 방전', desc: '최대 출력 방전' },
  { mode: 'peak_shave', labelKo: '피크 셰이빙', desc: '수전 피크 억제' },
  { mode: 'standby', labelKo: '대기', desc: '충방전 정지' },
];

export function PowerMarketDesk() {
  const state = useGameStore((s) => s.state);
  useGameStore((s) => s.revision);
  const activeModal = useGameStore((s) => s.activeModal);
  const setActiveModal = useGameStore((s) => s.setActiveModal);
  const dispatch = useGameStore((s) => s.dispatch);

  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  if (activeModal !== 'power') return null;

  const pm = state.powerMarket;
  const ppaUnlocked = state.research.unlockedTechIds.includes('tech_p2_ppa_renewables_bess');
  const drAutoUnlocked = state.research.unlockedTechIds.includes('tech_p3_vpp_dr_sofc');

  // Build 96-point timeline: 48 historical points + 48 forecast points
  const hist = pm.history48Ticks;
  const forecast = pm.forecastNext48Ticks;
  const histLen = Math.max(1, hist.length);
  const totalPoints = histLen + forecast.length;

  const spotValues: number[] = [
    ...hist.map((p) => p.spotPricePerKwh),
    ...forecast,
  ];
  const demandValues: (number | null)[] = [
    ...hist.map((p) => p.totalDemandMw),
    ...forecast.map(() => null),
  ];
  const selfGenValues: (number | null)[] = [
    ...hist.map((p) => p.selfGenMw),
    ...forecast.map(() => null),
  ];
  const socValues: (number | null)[] = [
    ...hist.map((p) => p.bessSocPct),
    ...forecast.map(() => null),
  ];

  const minSpot = Math.min(-0.05, ...spotValues);
  const maxSpot = Math.max(0.35, ...spotValues);
  const maxMw = Math.max(
    5,
    ...hist.map((p) => Math.max(p.totalDemandMw, p.selfGenMw)),
  );

  // SVG coordinate space
  const W = 760;
  const H = 190;
  const padL = 44;
  const padR = 44;
  const padT = 16;
  const padB = 24;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const xOf = (i: number) =>
    padL + (totalPoints <= 1 ? 0 : (i / (totalPoints - 1)) * plotW);
  const ySpot = (v: number) =>
    padT + plotH - ((v - minSpot) / Math.max(0.01, maxSpot - minSpot)) * plotH;
  const yMw = (v: number) => padT + plotH - (v / maxMw) * plotH;
  const yPct = (v: number) => padT + plotH - (Math.max(0, Math.min(100, v)) / 100) * plotH;

  const makePath = (vals: (number | null)[], yFn: (v: number) => number): string => {
    let d = '';
    vals.forEach((v, i) => {
      if (v === null || Number.isNaN(v)) return;
      d += `${d === '' ? 'M' : 'L'} ${xOf(i).toFixed(1)} ${yFn(v).toFixed(1)} `;
    });
    return d;
  };

  const histSpotPath = makePath(
    spotValues.map((v, i) => (i < histLen ? v : null)),
    ySpot,
  );
  const forecastSpotPath = makePath(
    spotValues.map((v, i) => (i >= histLen - 1 ? v : null)),
    ySpot,
  );
  const demandPath = makePath(demandValues, yMw);
  const selfGenPath = makePath(selfGenValues, yMw);
  const socPath = makePath(socValues, yPct);
  const nowX = xOf(histLen - 1);

  const bessPct = pm.bessCapacityMwh > 0 ? (pm.bessSocMwh / pm.bessCapacityMwh) * 100 : 0;

  return (
    <div className="pointer-events-auto fixed inset-0 z-40 flex items-center justify-center bg-slate-950/75 backdrop-blur-sm p-4">
      <div className="sg-panel flex max-h-[88vh] w-full max-w-5xl flex-col rounded-xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3">
          <div className="flex items-center gap-2.5">
            <Zap className="h-5 w-5 text-cyan-400" />
            <div>
              <h2 className="text-base font-bold text-white">
                전력시장 & 에너지 트레이딩 데스크 (Power Market · DR · BESS)
              </h2>
              <p className="text-xs text-slate-400">
                15분 단위 현물가 예측, BESS 차익거래, PPA 장기계약, DR 수요반응 제어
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

        {/* Scrollable Content */}
        <div className="overflow-y-auto p-5 space-y-4 text-xs">
          {/* Top KPI Strip */}
          <div className="grid grid-cols-2 md:grid-cols-5 gap-2.5 font-mono">
            <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-2.5">
              <div className="text-[10px] text-slate-400 font-sans">현재 현물가</div>
              <div
                className={`text-base font-bold ${
                  pm.currentSpotPricePerKwh < 0
                    ? 'text-emerald-400'
                    : pm.currentSpotPricePerKwh >= 0.25
                      ? 'text-rose-400'
                      : 'text-cyan-300'
                }`}
              >
                ${pm.currentSpotPricePerKwh.toFixed(3)}/kWh
              </div>
              <div className="text-[10px] text-slate-500">
                기준가 ${state.site.baseSpotPricePerKwh.toFixed(2)}
              </div>
            </div>

            <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-2.5">
              <div className="text-[10px] text-slate-400 font-sans">수전 / 자체발전</div>
              <div className="text-base font-bold text-slate-100">
                {formatPowerKw(pm.gridImportKw)} / {formatPowerKw(pm.selfGenKw)}
              </div>
              <div className="text-[10px] text-emerald-400">
                에너지 자급률 {Math.round(pm.selfSufficiencyPct)}%
              </div>
            </div>

            <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-2.5">
              <div className="text-[10px] text-slate-400 font-sans">수전 계약 용량</div>
              <div className="text-base font-bold text-amber-300">
                {formatPowerMw(pm.gridCapacityMw)}
              </div>
              <div className="text-[10px] text-slate-400">
                {pm.gridExpansionTargetMw
                  ? `증설 중 → ${pm.gridExpansionTargetMw}MW (${pm.gridExpansionRemainingDays}일)`
                  : `증설 대기 ${state.site.gridExpansionWaitMonths}개월`}
              </div>
            </div>

            <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-2.5">
              <div className="text-[10px] text-slate-400 font-sans">BESS 잔량 (SoC)</div>
              <div className="text-base font-bold text-violet-300">
                {pm.bessCapacityMwh > 0 ? `${Math.round(bessPct)}%` : '미보유'}
              </div>
              <div className="text-[10px] text-slate-400">
                {pm.bessSocMwh.toFixed(1)} / {pm.bessCapacityMwh.toFixed(1)} MWh
              </div>
            </div>

            <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-2.5">
              <div className="text-[10px] text-slate-400 font-sans">누적 VPP·DR 수익</div>
              <div className="text-base font-bold text-emerald-300">
                {formatUsd(pm.cumulativeGridExportRevenue + pm.cumulativeDrRevenue)}
              </div>
              <div className="text-[10px] text-slate-400">
                역송전 {formatPowerKw(pm.gridExportKw)}
              </div>
            </div>
          </div>

          {/* 24h Interactive 4-Curve SVG Chart */}
          <div className="rounded-xl border border-slate-800 bg-slate-950/90 p-3.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Activity className="h-4 w-4 text-cyan-400" />
                <span className="font-semibold text-slate-200">
                  24시간 실시간 전력시장 & 수급 곡선 (과거 12h + 예측 12h)
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-3 font-mono text-[10px]">
                <span className="flex items-center gap-1 text-cyan-300">
                  <span className="inline-block h-2 w-3 rounded-sm bg-cyan-400" /> 현물가($/kWh)
                </span>
                <span className="flex items-center gap-1 text-amber-300">
                  <span className="inline-block h-2 w-3 rounded-sm bg-amber-400" /> 총 소비(MW)
                </span>
                <span className="flex items-center gap-1 text-emerald-300">
                  <span className="inline-block h-2 w-3 rounded-sm bg-emerald-400" /> 자체발전(MW)
                </span>
                <span className="flex items-center gap-1 text-violet-300">
                  <span className="inline-block h-2 w-3 rounded-sm bg-violet-400" /> BESS SoC(%)
                </span>
              </div>
            </div>

            <div className="relative w-full overflow-x-auto">
              <svg
                viewBox={`0 0 ${W} ${H}`}
                className="w-full h-48 select-none"
                onMouseLeave={() => setHoverIdx(null)}
                onMouseMove={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  const relX = ((e.clientX - rect.left) / rect.width) * W;
                  const ratio = (relX - padL) / plotW;
                  const idx = Math.max(0, Math.min(totalPoints - 1, Math.round(ratio * (totalPoints - 1))));
                  setHoverIdx(idx);
                }}
              >
                {/* Horizontal Gridlines */}
                {[0, 0.25, 0.5, 0.75, 1].map((t) => {
                  const y = padT + plotH * t;
                  const priceTick = maxSpot - (maxSpot - minSpot) * t;
                  const mwTick = maxMw * (1 - t);
                  return (
                    <g key={t}>
                      <line
                        x1={padL}
                        x2={W - padR}
                        y1={y}
                        y2={y}
                        stroke="#1e293b"
                        strokeWidth={1}
                      />
                      <text x={padL - 5} y={y + 3} textAnchor="end" fill="#64748b" fontSize={9}>
                        ${priceTick.toFixed(2)}
                      </text>
                      <text x={W - padR + 5} y={y + 3} textAnchor="start" fill="#64748b" fontSize={9}>
                        {mwTick.toFixed(1)}MW
                      </text>
                    </g>
                  );
                })}

                {/* Forecast shaded zone */}
                <rect
                  x={nowX}
                  y={padT}
                  width={Math.max(0, W - padR - nowX)}
                  height={plotH}
                  fill="rgba(56, 189, 248, 0.04)"
                />
                <line
                  x1={nowX}
                  x2={nowX}
                  y1={padT}
                  y2={padT + plotH}
                  stroke="#38bdf8"
                  strokeDasharray="3 3"
                  strokeWidth={1}
                />
                <text x={nowX + 4} y={padT + 10} fill="#38bdf8" fontSize={9} fontWeight="bold">
                  NOW → 예측 12h
                </text>

                {/* Curves */}
                {socPath && (
                  <path d={socPath} fill="none" stroke="#a855f7" strokeWidth={1.6} opacity={0.85} />
                )}
                {demandPath && (
                  <path d={demandPath} fill="none" stroke="#f59e0b" strokeWidth={1.8} />
                )}
                {selfGenPath && (
                  <path d={selfGenPath} fill="none" stroke="#10b981" strokeWidth={1.8} />
                )}
                {histSpotPath && (
                  <path d={histSpotPath} fill="none" stroke="#22d3ee" strokeWidth={2.2} />
                )}
                {forecastSpotPath && (
                  <path
                    d={forecastSpotPath}
                    fill="none"
                    stroke="#22d3ee"
                    strokeWidth={2}
                    strokeDasharray="5 3"
                    opacity={0.75}
                  />
                )}

                {/* Hover Crosshair */}
                {hoverIdx !== null && (
                  <g>
                    <line
                      x1={xOf(hoverIdx)}
                      x2={xOf(hoverIdx)}
                      y1={padT}
                      y2={padT + plotH}
                      stroke="#94a3b8"
                      strokeWidth={1}
                    />
                    <circle
                      cx={xOf(hoverIdx)}
                      cy={ySpot(spotValues[hoverIdx] ?? 0)}
                      r={3.5}
                      fill="#22d3ee"
                    />
                  </g>
                )}

                {/* X axis labels */}
                <text x={padL} y={H - 5} fill="#64748b" fontSize={9}>
                  -12h
                </text>
                <text x={nowX} y={H - 5} textAnchor="middle" fill="#38bdf8" fontSize={9}>
                  현재
                </text>
                <text x={W - padR} y={H - 5} textAnchor="end" fill="#64748b" fontSize={9}>
                  +12h 예측
                </text>
              </svg>

              {/* Hover Readout Bar */}
              <div className="flex items-center justify-between border-t border-slate-800/80 pt-1.5 font-mono text-[11px] text-slate-300">
                {hoverIdx !== null ? (
                  <div className="flex flex-wrap items-center gap-4">
                    <span className="text-slate-400">
                      {hoverIdx < histLen
                        ? `기록 ${hist[hoverIdx]?.hourLabel ?? ''}`
                        : `예측 +${((hoverIdx - histLen + 1) * 0.25).toFixed(2)}h`}
                    </span>
                    <span className="text-cyan-300">
                      현물가 ${(spotValues[hoverIdx] ?? 0).toFixed(3)}/kWh
                    </span>
                    {demandValues[hoverIdx] !== null && (
                      <span className="text-amber-300">
                        소비 {demandValues[hoverIdx]!.toFixed(2)} MW
                      </span>
                    )}
                    {selfGenValues[hoverIdx] !== null && (
                      <span className="text-emerald-300">
                        자체발전 {selfGenValues[hoverIdx]!.toFixed(2)} MW
                      </span>
                    )}
                    {socValues[hoverIdx] !== null && (
                      <span className="text-violet-300">
                        BESS {socValues[hoverIdx]!.toFixed(0)}%
                      </span>
                    )}
                  </div>
                ) : (
                  <span className="text-slate-500">
                    차트에 마우스를 올리면 15분 구간별 현물가·수요·발전·BESS 수치를 확인할 수 있습니다.
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Middle Grid: BESS & Grid Expansion + DR Emergency Control */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* BESS & Grid Expansion */}
            <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3.5 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 font-semibold text-slate-100">
                  <BatteryCharging className="h-4 w-4 text-violet-400" />
                  <span>BESS 에너지 저장장치 제어</span>
                </div>
                <span className="font-mono text-[11px] text-violet-300">
                  최대 출력 {formatPowerMw(pm.bessMaxPowerMw)}
                </span>
              </div>

              <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-800">
                <div
                  className="h-full bg-gradient-to-r from-violet-500 to-cyan-400 transition-all"
                  style={{ width: `${Math.max(0, Math.min(100, bessPct))}%` }}
                />
              </div>

              <div className="grid grid-cols-5 gap-1">
                {BESS_MODES.map((m) => {
                  const active = pm.bessMode === m.mode;
                  return (
                    <button
                      key={m.mode}
                      type="button"
                      onClick={() =>
                        dispatch(
                          { type: 'SET_BESS_MODE', mode: m.mode },
                          `BESS 운전 모드: ${m.labelKo}`,
                        )
                      }
                      className={`rounded border px-1.5 py-1.5 text-center text-[11px] font-medium transition-colors ${
                        active
                          ? 'border-violet-400 bg-violet-500/25 text-violet-100'
                          : 'border-slate-700/70 bg-slate-950/70 text-slate-300 hover:bg-slate-800'
                      }`}
                      title={m.desc}
                    >
                      {m.labelKo}
                    </button>
                  );
                })}
              </div>

              {/* Grid Expansion Request */}
              <div className="border-t border-slate-800 pt-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 font-semibold text-slate-200">
                    <PlugZap className="h-4 w-4 text-amber-400" />
                    <span>외부 전력망 수전 용량 증설</span>
                  </span>
                  <span className="font-mono text-[10px] text-slate-400">$150k / MW</span>
                </div>
                {pm.gridExpansionTargetMw ? (
                  <div className="rounded border border-amber-500/40 bg-amber-950/30 p-2 font-mono text-[11px] text-amber-200">
                    증설 공사 진행 중: 목표 {pm.gridExpansionTargetMw} MW · 잔여{' '}
                    {pm.gridExpansionRemainingDays}일
                  </div>
                ) : (
                  <div className="grid grid-cols-3 gap-1.5">
                    {[10, 25, 50].map((mw) => (
                      <button
                        key={mw}
                        type="button"
                        onClick={() =>
                          dispatch(
                            { type: 'REQUEST_GRID_EXPANSION', additionalMw: mw },
                            `+${mw} MW 수전 증설 신청 완료`,
                          )
                        }
                        className="rounded border border-amber-500/40 bg-amber-500/10 px-2 py-1.5 font-mono text-[11px] text-amber-200 hover:bg-amber-500/20 transition-colors"
                      >
                        +{mw} MW ({formatUsd(mw * 150_000)})
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* DR Emergency Control Panel */}
            <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3.5 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 font-semibold text-slate-100">
                  <Flame className="h-4 w-4 text-amber-400" />
                  <span>DR (수요반응) 긴급 제어반</span>
                </div>
                <label className="flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={pm.drAutoBidEnabled}
                    disabled={!drAutoUnlocked}
                    onChange={(e) =>
                      dispatch({
                        type: 'SET_DR_CURTAILMENT',
                        ratio: pm.drCurtailmentRatio,
                        autoBid: e.target.checked,
                      })
                    }
                    className="accent-cyan-400"
                  />
                  <span>AI 자동 입찰 {!drAutoUnlocked && '(3시대)'}</span>
                </label>
              </div>

              {pm.activeDREvent?.active ? (
                <div className="rounded-lg border border-amber-400/70 bg-amber-950/40 p-2.5 space-y-1.5">
                  <div className="flex items-center justify-between text-amber-200 font-semibold">
                    <span className="flex items-center gap-1">
                      <ShieldAlert className="h-4 w-4 animate-pulse" /> DR 긴급 감축 발령 중!
                    </span>
                    <span className="font-mono text-amber-300">
                      보상 {pm.activeDREvent.rewardMultiplier.toFixed(1)}x
                    </span>
                  </div>
                  <div className="flex justify-between font-mono text-[11px] text-slate-200">
                    <span>
                      감축 실적: {pm.activeDREvent.achievedReductionMw.toFixed(2)} /{' '}
                      {pm.activeDREvent.targetReductionMw.toFixed(2)} MW
                    </span>
                    <span className="text-emerald-300">
                      예상 정산 {formatUsd(pm.activeDREvent.estimatedPayoutUsd)}
                    </span>
                  </div>
                </div>
              ) : (
                <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-2.5 text-[11px] text-slate-400">
                  현재 발령된 DR 이벤트가 없습니다. 폭염·전력 피크 시 DR 발령과 함께 고배율 정산 보상이 제공됩니다.
                </div>
              )}

              {/* Curtailment Slider (0..80%) */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-slate-300">AI 학습 부하 감축률 (DR Curtailment)</span>
                  <span className="font-mono font-bold text-amber-300">
                    {Math.round(pm.drCurtailmentRatio * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={80}
                  step={5}
                  value={Math.round(pm.drCurtailmentRatio * 100)}
                  onChange={(e) =>
                    dispatch({
                      type: 'SET_DR_CURTAILMENT',
                      ratio: Number(e.target.value) / 100,
                    })
                  }
                  className="w-full accent-amber-400"
                />
                <div className="flex justify-between font-mono text-[10px] text-slate-500">
                  <span>0% (정상 가동)</span>
                  <span>40%</span>
                  <span>80% (최대 감축)</span>
                </div>
              </div>
            </div>
          </div>

          {/* Bottom Grid: Active & Available PPA Contracts */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Active PPAs */}
            <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 font-semibold text-slate-100">
                  <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                  <span>체결 중인 PPA 장기계약 ({pm.activePPAs.length})</span>
                </span>
              </div>
              {pm.activePPAs.length === 0 ? (
                <div className="py-6 text-center text-slate-500">체결된 PPA 계약이 없습니다.</div>
              ) : (
                <div className="space-y-2">
                  {pm.activePPAs.map((ppa) => {
                    const diff = pm.currentSpotPricePerKwh - ppa.fixedPricePerKwh;
                    return (
                      <div
                        key={ppa.id}
                        className="rounded-lg border border-slate-700/80 bg-slate-950/70 p-2.5 flex items-center justify-between gap-2"
                      >
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-1.5 font-semibold text-slate-100">
                            <span>{ppa.providerName}</span>
                            {ppa.isRe100 && (
                              <span className="rounded bg-emerald-500/20 px-1.5 py-0.2 font-mono text-[9px] text-emerald-300">
                                RE100
                              </span>
                            )}
                          </div>
                          <div className="font-mono text-[10px] text-slate-400">
                            {ppa.contractedMw} MW · 고정 ${ppa.fixedPricePerKwh.toFixed(3)}/kWh · 잔여{' '}
                            {ppa.remainingMonths}개월
                          </div>
                          <div className="font-mono text-[10px]">
                            <span className={diff >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                              현물 대비 {diff >= 0 ? `-$${diff.toFixed(3)} 절감` : `+$${Math.abs(diff).toFixed(3)} 손실`}
                            </span>
                            <span className="ml-2 text-slate-500">
                              누적 {formatUsd(ppa.cumulativeSavingsUsd)}
                            </span>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            dispatch({ type: 'CANCEL_PPA', ppaId: ppa.id }, `${ppa.providerName} 해지 완료`)
                          }
                          className="rounded border border-rose-500/50 bg-rose-500/15 px-2.5 py-1 text-[11px] text-rose-200 hover:bg-rose-500/25 shrink-0"
                        >
                          해지
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Available PPAs */}
            <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 font-semibold text-slate-100">
                  <TrendingUp className="h-4 w-4 text-cyan-400" />
                  <span>신규 PPA 시장 제안 ({pm.availablePPAs.length})</span>
                </span>
                {!ppaUnlocked && (
                  <span className="rounded bg-amber-500/20 px-2 py-0.5 text-[10px] text-amber-300">
                    2시대 전력거래 기술 필요
                  </span>
                )}
              </div>
              <div className="space-y-2">
                {pm.availablePPAs.map((ppa) => (
                  <div
                    key={ppa.id}
                    className="rounded-lg border border-slate-700/80 bg-slate-950/70 p-2.5 flex items-center justify-between gap-2"
                  >
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-1.5 font-semibold text-slate-100">
                        <span>{ppa.providerName}</span>
                        {ppa.isRe100 && (
                          <span className="rounded bg-emerald-500/20 px-1.5 py-0.2 font-mono text-[9px] text-emerald-300">
                            RE100
                          </span>
                        )}
                      </div>
                      <div className="font-mono text-[10px] text-slate-400">
                        {ppa.contractedMw} MW · 고정{' '}
                        <span className="text-cyan-300">${ppa.fixedPricePerKwh.toFixed(3)}/kWh</span> ·{' '}
                        {ppa.durationMonths}개월 · Take-or-Pay {Math.round(ppa.takeOrPayMinRatio * 100)}%
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={!ppaUnlocked}
                      onClick={() =>
                        dispatch({ type: 'SIGN_PPA', ppaId: ppa.id }, `${ppa.providerName} PPA 체결 완료!`)
                      }
                      className="rounded border border-cyan-500/60 bg-cyan-500/20 px-3 py-1 text-[11px] font-semibold text-cyan-200 hover:bg-cyan-500/30 disabled:opacity-40 shrink-0"
                    >
                      체결
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
