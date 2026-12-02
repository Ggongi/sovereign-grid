import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  DollarSign,
  FileText,
  Landmark,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import { RACK_CATALOG, RACK_CATALOG_BY_ID, TECH_TREE_BY_ID } from '@/core/catalog';
import { evaluateNetwork } from '@/core/physics';
import type { SimulationState, TierLevel } from '@/core/types';
import {
  CLIENT_TYPE_LABELS,
  TIER_LABELS,
  formatPowerKw,
  formatUptimePct,
  formatUsd,
} from '../format';
import { useGameStore } from '../store';

type ContractsTab = 'market' | 'active' | 'finance';

function getTierMissingReasons(state: SimulationState, requiredTier: TierLevel): string[] {
  const reasons: string[] = [];
  const hasBusA = state.powerDag.busACapacityKw > 0;
  const hasBusB = state.powerDag.busBCapacityKw > 0;
  const hasUpsA = state.buildings.some(
    (b) => b.kind === 'ups_bank' && b.constructionRemainingDays <= 0 && !b.isOffline && (b.busGroup === 'A' || b.busGroup === 'SHARED'),
  );
  const hasUpsB = state.buildings.some(
    (b) => b.kind === 'ups_bank' && b.constructionRemainingDays <= 0 && !b.isOffline && (b.busGroup === 'B' || b.busGroup === 'SHARED'),
  );

  if (requiredTier >= 2 && !hasUpsA && !hasUpsB) {
    reasons.push('캠퍼스에 UPS 뱅크 1대 이상 건설 필요');
  }
  if (requiredTier >= 3) {
    if (!hasBusA) reasons.push('Bus A 계통 변전소/발전 설비 필요');
    if (!hasBusB) reasons.push('Bus B 계통 변전소/발전 설비 추가 필요 (2N 이중 수전)');
  }
  if (requiredTier >= 4) {
    if (!hasUpsA) reasons.push('Bus A 계통 UPS 뱅크 필요');
    if (!hasUpsB) reasons.push('Bus B 계통 UPS 뱅크 추가 필요');
    if (!state.powerDag.is2NRedundant) {
      if (state.powerDag.busAUtilization > 0.5 || state.powerDag.busBUtilization > 0.5) {
        reasons.push('Bus A/B 각 계통 부하율을 50% 이하로 유지해야 함');
      } else {
        reasons.push('데이터홀 내 Bus A·B 이중 PDU/버스웨이 배선 필요');
      }
    }
  }
  return reasons.length > 0 ? reasons : [`Tier ${requiredTier} 전력 이중화 요건 보강 필요`];
}

function HoverTooltip({
  children,
  title,
  lines,
  align = 'left',
}: {
  children: React.ReactNode;
  title: string;
  lines: string[];
  align?: 'left' | 'right';
}) {
  return (
    <div className="group/tip relative inline-flex">
      {children}
      <div
        className={`pointer-events-none invisible opacity-0 group-hover/tip:visible group-hover/tip:opacity-100 transition-opacity duration-150 absolute bottom-full mb-2 z-50 w-64 rounded-xl border border-cyan-500/50 bg-slate-950/98 p-2.5 text-[11px] font-sans shadow-2xl ${
          align === 'right' ? 'right-0' : 'left-0'
        }`}
      >
        <div className="font-bold text-cyan-200 mb-1">{title}</div>
        <ul className="space-y-1 text-slate-200 leading-snug">
          {lines.map((line, i) => (
            <li key={i} className="flex items-start gap-1.5">
              <span className="text-cyan-400 mt-0.5">•</span>
              <span>{line}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export function ContractsDesk() {
  const state = useGameStore((s) => s.state);
  useGameStore((s) => s.revision);
  const activeModal = useGameStore((s) => s.activeModal);
  const setActiveModal = useGameStore((s) => s.setActiveModal);
  const dispatch = useGameStore((s) => s.dispatch);

  const [tab, setTab] = useState<ContractsTab>('market');
  const [loanTerm, setLoanTerm] = useState<number>(36);

  if (activeModal !== 'contracts') return null;

  const net = evaluateNetwork(state);
  const campusTier = state.powerDag.effectiveCampusTier;
  const re100Met =
    state.powerMarket.selfSufficiencyPct >= 50 ||
    state.powerMarket.activePPAs.some((p) => p.isRe100);

  // Gather free racks across all halls for live compatibility check
  const freeRacks = Object.values(state.halls).flatMap((h) =>
    h.tiles.filter((t) => t.kind === 'rack' && !t.contractId),
  );
  const totalFreeKw = freeRacks.reduce((s, r) => s + r.ratedKw, 0);

  const fin = state.finance;
  const totalMonthlyExpense =
    fin.monthlyPowerCostUsd +
    fin.monthlyOpexUsd +
    fin.monthlyStaffCostUsd +
    fin.monthlyCarbonTaxUsd +
    fin.monthlyWaterCostUsd +
    fin.monthlyInterestUsd +
    fin.monthlyPenaltyUsd;
  const totalMonthlyIncome = fin.monthlyRevenueUsd + fin.monthlyDrAndExportUsd;
  const netMonthly = totalMonthlyIncome - totalMonthlyExpense;

  return (
    <div className="pointer-events-auto fixed inset-0 z-40 flex items-center justify-center bg-slate-950/75 backdrop-blur-sm p-4">
      <div className="sg-panel flex max-h-[88vh] w-full max-w-5xl flex-col rounded-xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3">
          <div className="flex items-center gap-2.5">
            <FileText className="h-5 w-5 text-cyan-400" />
            <div>
              <h2 className="text-base font-bold text-white">
                데이터 계약 · SLA 파이프라인 & 프로젝트 금융
              </h2>
              <p className="text-xs text-slate-400">
                고객사 입찰 마켓, 실시간 SLA 가동률 모니터링, 월간 손익(P&L) 및 설비 대출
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

        {/* Sub-tabs */}
        <div className="flex items-center justify-between border-b border-slate-800 bg-slate-900/60 px-5 py-2 text-xs">
          <div className="flex items-center gap-1.5">
            {(
              [
                { id: 'market', label: `입찰 마켓 (${state.contractOffers.length})` },
                { id: 'active', label: `가동 중인 계약 (${state.contracts.length})` },
                { id: 'finance', label: `재무 · 대출 (${fin.creditRating})` },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`rounded-lg border px-3 py-1 font-semibold transition-colors ${
                  tab === t.id
                    ? 'border-cyan-400/70 bg-cyan-500/20 text-cyan-100'
                    : 'border-slate-700/60 bg-slate-900 text-slate-300 hover:bg-slate-800'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {/* Campus Capabilities Pill */}
          <div className="hidden md:flex items-center gap-3 font-mono text-[11px] text-slate-300">
            <span>
              유휴 랙 <strong className="text-emerald-300">{formatPowerKw(totalFreeKw)}</strong>
            </span>
            <span>
              등급 <strong className="text-cyan-300">{TIER_LABELS[campusTier]}</strong>
            </span>
            <span>
              지연 <strong className="text-amber-300">{net.effectiveLatencyMs.toFixed(1)}ms</strong>
            </span>
            <span>
              RE100{' '}
              <strong className={re100Met ? 'text-emerald-400' : 'text-slate-500'}>
                {re100Met ? '충족' : '미충족'}
              </strong>
            </span>
          </div>
        </div>

        {/* Body */}
        <div className="overflow-y-auto p-5 text-xs">
          {tab === 'market' && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {state.contractOffers.length === 0 ? (
                <div className="col-span-2 py-12 text-center text-slate-500">
                  현재 신규 입찰 제안이 없습니다. 다음 일자에 새 고객사 제안이 도착합니다.
                </div>
              ) : (
                state.contractOffers.map((offer) => {
                  const typeMeta = CLIENT_TYPE_LABELS[offer.clientType];
                  const tierOk = campusTier >= offer.requiredTier;
                  const latencyOk =
                    offer.maxLatencyMs === null || net.effectiveLatencyMs <= offer.maxLatencyMs;
                  const compatFreeKw = freeRacks
                    .filter((r) => RACK_CATALOG_BY_ID[r.catalogId]?.supportedClients.includes(offer.clientType))
                    .reduce((s, r) => s + r.ratedKw, 0);
                  const rackOk = compatFreeKw >= offer.contractedItKw;
                  const re100Ok = !offer.requiresRe100 || re100Met;
                  const canSign = tierOk && latencyOk && rackOk;

                  // Build detailed hover guidance for each requirement
                  const deficitKw = Math.max(0, offer.contractedItKw - compatFreeKw);
                  const compatibleCatalogRacks = RACK_CATALOG.filter((rc) =>
                    rc.supportedClients.includes(offer.clientType),
                  );
                  const rackTooltipLines: string[] = rackOk
                    ? [
                        `현재 유휴 호환 랙 ${formatPowerKw(compatFreeKw)} 보유 (충족)`,
                        '계약 체결 시 유휴 랙에 자동 배정됩니다.',
                      ]
                    : [
                        `부족 용량: ${formatPowerKw(deficitKw)} 추가 필요`,
                        ...compatibleCatalogRacks.map((rc) => {
                          const unlocked =
                            !rc.requiresTechId ||
                            state.research.unlockedTechIds.includes(rc.requiresTechId);
                          const neededCount = Math.ceil(deficitKw / rc.itPowerKw);
                          if (unlocked) {
                            return `${rc.nameKo}: 약 ${neededCount}대 추가 건설 (데이터홀 → 건설)`;
                          }
                          const techName = rc.requiresTechId
                            ? TECH_TREE_BY_ID[rc.requiresTechId]?.nameKo ?? rc.requiresTechId
                            : '';
                          return `${rc.nameKo}: R&D [${techName}] 해금 필요`;
                        }),
                      ];

                  const tierTooltipLines: string[] = tierOk
                    ? [`현재 캠퍼스 ${TIER_LABELS[campusTier]}로 요구 등급을 충족합니다.`]
                    : [
                        `현재 캠퍼스: ${TIER_LABELS[campusTier]} / 요구: ${TIER_LABELS[offer.requiredTier]}`,
                        ...getTierMissingReasons(state, offer.requiredTier),
                      ];

                  const latencyTooltipLines: string[] =
                    offer.maxLatencyMs === null
                      ? ['이 계약은 네트워크 지연시간 제한이 없습니다.']
                      : latencyOk
                        ? [
                            `현재 지연 ${net.effectiveLatencyMs.toFixed(1)}ms ≤ 제한 ${offer.maxLatencyMs}ms (충족)`,
                          ]
                        : [
                            `현재 지연 ${net.effectiveLatencyMs.toFixed(1)}ms > 제한 ${offer.maxLatencyMs}ms`,
                            '해결 1: 캠퍼스 → [건설] → [캠퍼스 지원]에서 [광통신 IXP 직결 허브] 건설 (동당 지연 -30%, 최대 4동 + 대역폭 +400G)',
                            '해결 2: R&D [고밀도 컨테인먼트 & 2N 이중화] 연구 시 추가 지연 -20% 및 광패브릭 2.5배 확장',
                          ];

                  const re100TooltipLines: string[] = re100Ok
                    ? [
                        `현재 전력 자급률 ${Math.round(state.powerMarket.selfSufficiencyPct)}% (RE100 요건 충족)`,
                      ]
                    : [
                        `현재 전력 자급률 ${Math.round(state.powerMarket.selfSufficiencyPct)}% (목표 50% 이상 또는 RE100 PPA)`,
                        '태양광·풍력·SMR 증설 또는 [전력시장·DR]에서 RE100 PPA 계약을 체결하세요.',
                        '(미충족 상태에서도 체결 가능하나 RE100 미달 페널티가 발생할 수 있습니다.)',
                      ];

                  const buttonMissingLines: string[] = [];
                  if (!rackOk) {
                    const firstUnlocked = compatibleCatalogRacks.find(
                      (rc) =>
                        !rc.requiresTechId ||
                        state.research.unlockedTechIds.includes(rc.requiresTechId),
                    );
                    buttonMissingLines.push(
                      firstUnlocked
                        ? `호환 랙 ${formatPowerKw(deficitKw)} 부족 (${firstUnlocked.nameKo} 약 ${Math.ceil(deficitKw / firstUnlocked.itPowerKw)}대 필요)`
                        : `호환 랙 미해금 (${compatibleCatalogRacks[0]?.nameKo ?? typeMeta.nameKo} R&D 연구 필요)`,
                    );
                  }
                  if (!tierOk) {
                    buttonMissingLines.push(
                      `캠퍼스 등급 부족 (현재 ${TIER_LABELS[campusTier]} → ${TIER_LABELS[offer.requiredTier]} 필요)`,
                    );
                  }
                  if (!latencyOk && offer.maxLatencyMs !== null) {
                    buttonMissingLines.push(
                      `네트워크 지연 초과 (${net.effectiveLatencyMs.toFixed(1)}ms > ${offer.maxLatencyMs}ms)`,
                    );
                  }

                  return (
                    <div
                      key={offer.id}
                      className="rounded-xl border border-slate-700/80 bg-slate-900/80 p-3.5 flex flex-col justify-between space-y-3"
                    >
                      <div className="space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`rounded border px-1.5 py-0.2 text-[10px] font-semibold ${typeMeta.badgeClass}`}
                              >
                                {typeMeta.nameKo}
                              </span>
                              <span className="rounded bg-slate-800 px-1.5 py-0.2 font-mono text-[10px] text-cyan-300">
                                {TIER_LABELS[offer.requiredTier]}
                              </span>
                              {offer.requiresRe100 && (
                                <span
                                  className={`rounded px-1.5 py-0.2 font-mono text-[10px] ${
                                    re100Ok
                                      ? 'bg-emerald-500/20 text-emerald-300'
                                      : 'bg-amber-500/20 text-amber-300'
                                  }`}
                                >
                                  RE100 필수
                                </span>
                              )}
                            </div>
                            <h3 className="mt-1 text-sm font-bold text-white">{offer.clientName}</h3>
                          </div>
                          <div className="text-right font-mono">
                            <div className="text-sm font-bold text-emerald-300">
                              {formatUsd(offer.monthlyRevenueUsd)}/월
                            </div>
                            <div className="text-[10px] text-slate-400">
                              ${offer.pricePerKwUsd}/kW · {offer.durationMonths}개월
                            </div>
                          </div>
                        </div>

                        <div className="grid grid-cols-4 gap-1.5 font-mono text-[10px] rounded bg-slate-950/70 border border-slate-800 p-2">
                          <div>
                            <span className="text-slate-500 block">요구 부하</span>
                            <span className="text-slate-100 font-semibold">
                              {formatPowerKw(offer.contractedItKw)}
                            </span>
                          </div>
                          <div>
                            <span className="text-slate-500 block">SLA 목표</span>
                            <span className="text-cyan-300 font-semibold">
                              {formatUptimePct(offer.slaTarget)}
                            </span>
                          </div>
                          <div>
                            <span className="text-slate-500 block">지연 제한</span>
                            <span className="text-slate-200 font-semibold">
                              {offer.maxLatencyMs !== null ? `<${offer.maxLatencyMs}ms` : '무관'}
                            </span>
                          </div>
                          <div>
                            <span className="text-slate-500 block">DR 감축</span>
                            <span className="text-amber-300 font-semibold">
                              {Math.round(offer.drCurtailableRatio * 100)}%
                            </span>
                          </div>
                        </div>

                        {/* Eligibility Checklist with Instant Hover Tooltips */}
                        <div className="flex flex-wrap gap-1.5 text-[10px] font-mono">
                          <HoverTooltip
                            title={rackOk ? '호환 랙 용량 충족' : '호환 랙 용량 부족 — 해결 방법'}
                            lines={rackTooltipLines}
                          >
                            <span
                              className={`flex items-center gap-1 rounded px-1.5 py-0.5 cursor-help border ${
                                rackOk
                                  ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-300'
                                  : 'border-rose-500/40 bg-rose-500/15 text-rose-300 hover:bg-rose-500/25'
                              }`}
                            >
                              {rackOk ? <CheckCircle2 className="h-3 w-3" /> : <XCircle className="h-3 w-3" />}
                              호환 랙 {formatPowerKw(compatFreeKw)}/{formatPowerKw(offer.contractedItKw)}
                            </span>
                          </HoverTooltip>

                          <HoverTooltip
                            title={tierOk ? '캠퍼스 Tier 충족' : `Tier ${offer.requiredTier} 달성 조건`}
                            lines={tierTooltipLines}
                          >
                            <span
                              className={`flex items-center gap-1 rounded px-1.5 py-0.5 cursor-help border ${
                                tierOk
                                  ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-300'
                                  : 'border-rose-500/40 bg-rose-500/15 text-rose-300 hover:bg-rose-500/25'
                              }`}
                            >
                              {tierOk ? <CheckCircle2 className="h-3 w-3" /> : <XCircle className="h-3 w-3" />}
                              Tier {offer.requiredTier}+
                            </span>
                          </HoverTooltip>

                          {offer.maxLatencyMs !== null && (
                            <HoverTooltip
                              title={latencyOk ? '지연시간 조건 충족' : '지연시간 초과 원인'}
                              lines={latencyTooltipLines}
                            >
                              <span
                                className={`flex items-center gap-1 rounded px-1.5 py-0.5 cursor-help border ${
                                  latencyOk
                                    ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-300'
                                    : 'border-rose-500/40 bg-rose-500/15 text-rose-300 hover:bg-rose-500/25'
                                }`}
                              >
                                {latencyOk ? <CheckCircle2 className="h-3 w-3" /> : <XCircle className="h-3 w-3" />}
                                지연 {net.effectiveLatencyMs.toFixed(1)}ms
                              </span>
                            </HoverTooltip>
                          )}

                          {offer.requiresRe100 && (
                            <HoverTooltip
                              title={re100Ok ? 'RE100 친환경 요건 충족' : 'RE100 충족 방법'}
                              lines={re100TooltipLines}
                            >
                              <span
                                className={`flex items-center gap-1 rounded px-1.5 py-0.5 cursor-help border ${
                                  re100Ok
                                    ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-300'
                                    : 'border-amber-500/40 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25'
                                }`}
                              >
                                {re100Ok ? <CheckCircle2 className="h-3 w-3" /> : <AlertTriangle className="h-3 w-3" />}
                                RE100 {re100Ok ? '충족' : '권장'}
                              </span>
                            </HoverTooltip>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center justify-between pt-2 border-t border-slate-800">
                        <span className="font-mono text-[10px] text-slate-500">
                          마감 D+{Math.max(0, offer.expiresAtDay - state.totalElapsedDays)}일
                        </span>
                        {canSign ? (
                          <button
                            type="button"
                            onClick={() =>
                              dispatch(
                                { type: 'SIGN_CONTRACT', offerId: offer.id },
                                `${offer.clientName} 계약 체결 완료!`,
                              )
                            }
                            className="rounded-lg bg-cyan-500 px-3.5 py-1.5 text-xs font-bold text-slate-950 hover:bg-cyan-400 transition-colors"
                          >
                            계약 체결
                          </button>
                        ) : (
                          <HoverTooltip
                            title="계약 체결 불가 — 부족한 조건"
                            lines={buttonMissingLines}
                            align="right"
                          >
                            <button
                              type="button"
                              disabled
                              className="rounded-lg bg-slate-800 border border-rose-500/40 px-3.5 py-1.5 text-xs font-bold text-slate-400 cursor-not-allowed"
                            >
                              조건 미달
                            </button>
                          </HoverTooltip>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}

          {tab === 'active' && (
            <div className="space-y-2.5">
              {state.contracts.length === 0 ? (
                <div className="py-12 text-center text-slate-500">
                  가동 중인 데이터 계약이 없습니다. 입찰 마켓에서 신규 계약을 수주하세요.
                </div>
              ) : (
                state.contracts.map((c) => {
                  const typeMeta = CLIENT_TYPE_LABELS[c.clientType];
                  const breaching = c.currentMonthUptime < c.slaTarget;
                  return (
                    <div
                      key={c.id}
                      className={`rounded-xl border p-3.5 space-y-2.5 ${
                        breaching
                          ? 'border-rose-500/70 bg-rose-950/20'
                          : 'border-slate-700/80 bg-slate-900/80'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <ShieldCheck
                            className={`h-4 w-4 ${breaching ? 'text-rose-400' : 'text-emerald-400'}`}
                          />
                          <h3 className="text-sm font-bold text-white">{c.clientName}</h3>
                          <span
                            className={`rounded border px-1.5 py-0.2 text-[10px] ${typeMeta.badgeClass}`}
                          >
                            {typeMeta.nameKo}
                          </span>
                          <span className="font-mono text-[10px] text-slate-400">
                            할당 랙 {c.assignedRackIds.length}대 · {formatPowerKw(c.contractedItKw)}
                          </span>
                        </div>
                        <div className="flex items-center gap-3 font-mono">
                          <span className="text-emerald-300 font-bold">
                            {formatUsd(c.monthlyRevenueUsd)}/월
                          </span>
                          <span className="text-slate-400">잔여 {c.remainingMonths}개월</span>
                          <button
                            type="button"
                            onClick={() =>
                              dispatch(
                                { type: 'CANCEL_CONTRACT', contractId: c.id },
                                `${c.clientName} 계약 해지 완료`,
                              )
                            }
                            className="rounded border border-rose-500/50 bg-rose-500/15 px-2.5 py-1 text-[11px] text-rose-200 hover:bg-rose-500/25"
                          >
                            중도 해지
                          </button>
                        </div>
                      </div>

                      {/* SLA Uptime Gauge */}
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-2 font-mono text-[11px]">
                        <div className="rounded bg-slate-950/70 border border-slate-800 p-2">
                          <div className="text-[10px] text-slate-400">실시간 가동률 / SLA 기준</div>
                          <div className={`font-bold ${breaching ? 'text-rose-400' : 'text-emerald-300'}`}>
                            {formatUptimePct(c.currentMonthUptime)} / {formatUptimePct(c.slaTarget)}
                          </div>
                        </div>
                        <div className="rounded bg-slate-950/70 border border-slate-800 p-2">
                          <div className="text-[10px] text-slate-400">이번 달 누적 다운타임</div>
                          <div className="font-bold text-slate-200">
                            {Math.round(c.downtimeSecondsThisMonth)}초
                          </div>
                        </div>
                        <div className="rounded bg-slate-950/70 border border-slate-800 p-2">
                          <div className="text-[10px] text-slate-400">예상 SLA 위약금</div>
                          <div
                            className={`font-bold ${
                              c.penaltyUsdThisMonth > 0 ? 'text-rose-400' : 'text-slate-400'
                            }`}
                          >
                            {c.penaltyUsdThisMonth > 0
                              ? `-${formatUsd(c.penaltyUsdThisMonth)}`
                              : '$0 (정상)'}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}

          {tab === 'finance' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Monthly P&L Breakdown */}
              <div className="rounded-xl border border-slate-800 bg-slate-900/75 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 font-semibold text-white">
                    <DollarSign className="h-4 w-4 text-emerald-400" />
                    <span>월간 손익계산서 (Monthly P&L)</span>
                  </span>
                  <span className="rounded bg-cyan-500/20 border border-cyan-500/40 px-2 py-0.5 font-mono text-[11px] font-bold text-cyan-300">
                    신용등급 {fin.creditRating}
                  </span>
                </div>

                {fin.cashUsd < 0 && (
                  <div className="flex items-center gap-2 rounded border border-rose-500 bg-rose-950/50 p-2 text-rose-200">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    <span>
                      현금 적자 상태! 파산 유예 경과: {fin.bankruptcyGraceDays} / 30일 (긴급 대출 필요)
                    </span>
                  </div>
                )}

                <div className="space-y-1.5 font-mono text-[11px]">
                  <div className="flex justify-between text-emerald-300">
                    <span>+ 데이터 계약 매출</span>
                    <span>+{formatUsd(fin.monthlyRevenueUsd)}</span>
                  </div>
                  <div className="flex justify-between text-emerald-300">
                    <span>+ DR · VPP 역송전 수익</span>
                    <span>+{formatUsd(fin.monthlyDrAndExportUsd)}</span>
                  </div>
                  <div className="border-t border-slate-800 my-1" />
                  <div className="flex justify-between text-rose-300">
                    <span>- 전력 구입 및 연료비</span>
                    <span>-{formatUsd(fin.monthlyPowerCostUsd)}</span>
                  </div>
                  <div className="flex justify-between text-rose-300">
                    <span>- 설비 유지비 (OPEX)</span>
                    <span>-{formatUsd(fin.monthlyOpexUsd)}</span>
                  </div>
                  <div className="flex justify-between text-rose-300">
                    <span>- 인건비 (급여)</span>
                    <span>-{formatUsd(fin.monthlyStaffCostUsd)}</span>
                  </div>
                  <div className="flex justify-between text-rose-300">
                    <span>- 탄소세 · 용수비</span>
                    <span>-{formatUsd(fin.monthlyCarbonTaxUsd + fin.monthlyWaterCostUsd)}</span>
                  </div>
                  <div className="flex justify-between text-rose-300">
                    <span>- 대출 이자 · SLA 위약금</span>
                    <span>-{formatUsd(fin.monthlyInterestUsd + fin.monthlyPenaltyUsd)}</span>
                  </div>
                  <div className="border-t border-slate-700 pt-2 flex justify-between text-xs font-bold">
                    <span className="text-slate-200">월간 순이익 (추정)</span>
                    <span className={netMonthly >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                      {netMonthly >= 0 ? '+' : ''}
                      {formatUsd(netMonthly)}
                    </span>
                  </div>
                  <div className="flex justify-between text-[11px] text-slate-400">
                    <span>총 순자산 (Net Worth)</span>
                    <span className="text-slate-200">{formatUsd(fin.netWorthUsd)}</span>
                  </div>
                </div>
              </div>

              {/* Project Finance Loans */}
              <div className="rounded-xl border border-slate-800 bg-slate-900/75 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 font-semibold text-white">
                    <Landmark className="h-4 w-4 text-amber-400" />
                    <span>프로젝트 파이낸싱 (PF) 대출</span>
                  </span>
                  <div className="flex items-center gap-1 font-mono text-[10px]">
                    {[12, 36, 60].map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setLoanTerm(m)}
                        className={`rounded border px-2 py-0.5 ${
                          loanTerm === m
                            ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200'
                            : 'border-slate-700 bg-slate-950 text-slate-400'
                        }`}
                      >
                        {m}개월
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  {[5_000_000, 20_000_000, 50_000_000, 100_000_000].map((amt) => (
                    <button
                      key={amt}
                      type="button"
                      onClick={() =>
                        dispatch(
                          { type: 'TAKE_LOAN', amountUsd: amt, termMonths: loanTerm },
                          `${formatUsd(amt)} PF 대출 실행 완료`,
                        )
                      }
                      className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 font-mono text-xs font-semibold text-amber-200 hover:bg-amber-500/20 transition-colors"
                    >
                      +{formatUsd(amt)} 대출 ({loanTerm}개월)
                    </button>
                  ))}
                </div>

                <div className="border-t border-slate-800 pt-2.5 space-y-2">
                  <div className="text-[11px] font-semibold text-slate-300">
                    보유 대출 계좌 ({fin.loans.length})
                  </div>
                  {fin.loans.length === 0 ? (
                    <div className="py-4 text-center text-slate-500">무차입 경영 중입니다.</div>
                  ) : (
                    fin.loans.map((loan) => (
                      <div
                        key={loan.id}
                        className="rounded-lg border border-slate-700/80 bg-slate-950/70 p-2.5 flex items-center justify-between gap-2 font-mono text-[11px]"
                      >
                        <div>
                          <div className="text-slate-100 font-semibold">
                            잔액 {formatUsd(loan.remainingPrincipalUsd)}
                          </div>
                          <div className="text-[10px] text-slate-400">
                            연 {(loan.annualInterestRate * 100).toFixed(1)}% · 월{' '}
                            {formatUsd(loan.monthlyPaymentUsd)} · 잔여 {loan.remainingMonths}개월
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            dispatch(
                              {
                                type: 'REPAY_LOAN',
                                loanId: loan.id,
                                amountUsd: loan.remainingPrincipalUsd,
                              },
                              '대출 전액 상환 완료',
                            )
                          }
                          className="rounded border border-emerald-500/50 bg-emerald-500/15 px-2.5 py-1 text-emerald-200 hover:bg-emerald-500/25 shrink-0"
                        >
                          전액 상환
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
