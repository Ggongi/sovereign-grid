import { useState } from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Banknote,
  Building2,
  CreditCard,
  Landmark,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
  Wallet,
  X,
} from 'lucide-react';
import { computeLiveCashflowBreakdown } from '@/core/economy';
import type { CreditRating } from '@/core/types';
import { formatUsd, formatUsdSigned } from '../format';
import { useGameStore } from '../store';

const CREDIT_RATES: Record<CreditRating, number> = {
  AAA: 0.045,
  AA: 0.055,
  A: 0.065,
  BBB: 0.08,
  BB: 0.1,
  B: 0.13,
  CCC: 0.18,
};

const CREDIT_BADGE_CLASS: Record<CreditRating, string> = {
  AAA: 'border-emerald-400/70 bg-emerald-500/20 text-emerald-300',
  AA: 'border-emerald-500/60 bg-emerald-500/15 text-emerald-300',
  A: 'border-cyan-400/60 bg-cyan-500/15 text-cyan-300',
  BBB: 'border-sky-400/60 bg-sky-500/15 text-sky-300',
  BB: 'border-amber-400/60 bg-amber-500/15 text-amber-300',
  B: 'border-orange-500/60 bg-orange-500/15 text-orange-300',
  CCC: 'border-rose-500/70 bg-rose-500/20 text-rose-300',
};

const LOAN_AMOUNT_PRESETS = [
  { label: '$1M', value: 1_000_000 },
  { label: '$5M', value: 5_000_000 },
  { label: '$10M', value: 10_000_000 },
  { label: '$25M', value: 25_000_000 },
];

const LOAN_TERM_PRESETS = [12, 24, 36, 60];

interface FlowLineItem {
  label: string;
  sublabel?: string;
  amountUsd: number;
  barColor: string;
}

export function CashflowDesk() {
  const state = useGameStore((s) => s.state);
  useGameStore((s) => s.revision);
  const activeModal = useGameStore((s) => s.activeModal);
  const setActiveModal = useGameStore((s) => s.setActiveModal);
  const dispatch = useGameStore((s) => s.dispatch);

  const [statementTab, setStatementTab] = useState<'live' | 'settled'>('live');
  const [loanAmount, setLoanAmount] = useState<number>(5_000_000);
  const [loanTerm, setLoanTerm] = useState<number>(36);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  if (activeModal !== 'cashflow') return null;

  const { finance } = state;
  const live = computeLiveCashflowBreakdown(state);
  const history = finance.monthlyHistory ?? [];
  const lastSettled = history.length > 0 ? history[history.length - 1] : null;
  const useSettled = statementTab === 'settled' && lastSettled !== null;

  const activeContractsCount = state.contracts.filter((c) => c.isActive).length;

  const inflows: FlowLineItem[] = useSettled
    ? [
        {
          label: '데이터 계약 매출',
          sublabel: `${lastSettled.label} 결산`,
          amountUsd: lastSettled.revenueUsd,
          barColor: 'bg-emerald-400',
        },
        {
          label: '지역난방 폐열 판매',
          sublabel: '열병합·지역난방 공급',
          amountUsd: lastSettled.districtHeatingUsd,
          barColor: 'bg-teal-400',
        },
        {
          label: 'DR 수요반응 & 잉여전력 역송전',
          sublabel: '전력시장 실시간 정산',
          amountUsd: lastSettled.drAndExportUsd,
          barColor: 'bg-cyan-400',
        },
      ]
    : [
        {
          label: '데이터 계약 매출',
          sublabel: `활성 계약 ${activeContractsCount}건 기준`,
          amountUsd: live.contractRevenueUsd,
          barColor: 'bg-emerald-400',
        },
        {
          label: '지역난방 폐열 판매',
          sublabel: state.regulation.districtHeatingActive
            ? '지자체 폐열 협약 체결됨 · IT 폐열 회수 판매'
            : '폐열 회수 스테이션 / 지자체 협약 미체결',
          amountUsd: live.districtHeatingUsd,
          barColor: 'bg-teal-400',
        },
        {
          label: 'DR 수요반응 & 잉여전력 역송전',
          sublabel: '월간 환산 추정',
          amountUsd: live.drAndExportUsd,
          barColor: 'bg-cyan-400',
        },
      ];

  const outflows: FlowLineItem[] = useSettled
    ? [
        {
          label: '전력비 · PPA · 발전 연료비',
          sublabel: '15분 단위 실시간 정산 합계',
          amountUsd: lastSettled.powerCostUsd,
          barColor: 'bg-amber-400',
        },
        {
          label: '설비 유지보수 OPEX',
          sublabel: '캠퍼스·랙·냉각·로봇 고정비',
          amountUsd: lastSettled.opexUsd,
          barColor: 'bg-rose-400',
        },
        {
          label: '인건비 (Staff Payroll)',
          sublabel: `직원 ${state.staff.length}명 · 인건비 배수 ×${state.site.laborCostMultiplier.toFixed(2)}`,
          amountUsd: lastSettled.staffCostUsd,
          barColor: 'bg-violet-400',
        },
        {
          label: '냉각수 요금',
          sublabel: `WUE ${state.campusWue.toFixed(2)}`,
          amountUsd: lastSettled.waterCostUsd,
          barColor: 'bg-sky-400',
        },
        {
          label: '탄소세 (Carbon Tax)',
          sublabel: `$${state.regulation.carbonTaxPerTon}/t`,
          amountUsd: lastSettled.carbonTaxUsd,
          barColor: 'bg-orange-400',
        },
        {
          label: '대출 원리금 상환',
          sublabel: `이자 ${formatUsd(lastSettled.interestUsd)} + 원금 ${formatUsd(lastSettled.principalPaidUsd)}`,
          amountUsd: lastSettled.interestUsd + lastSettled.principalPaidUsd,
          barColor: 'bg-pink-400',
        },
        {
          label: 'SLA 미달 위약금',
          sublabel: '가동률·지연시간 위반',
          amountUsd: lastSettled.penaltyUsd,
          barColor: 'bg-red-500',
        },
      ]
    : [
        {
          label: '전력비 · PPA · 발전 연료비',
          sublabel: '현재 수전·현물가 기준 월간 환산',
          amountUsd: live.powerCostUsd,
          barColor: 'bg-amber-400',
        },
        {
          label: '설비 유지보수 OPEX',
          sublabel: `건물 ${state.buildings.length}동 · 로봇 ${state.robots.length}대`,
          amountUsd: live.opexUsd,
          barColor: 'bg-rose-400',
        },
        {
          label: '인건비 (Staff Payroll)',
          sublabel: `직원 ${state.staff.length}명 · 인건비 배수 ×${state.site.laborCostMultiplier.toFixed(2)}`,
          amountUsd: live.staffCostUsd,
          barColor: 'bg-violet-400',
        },
        {
          label: '냉각수 요금',
          sublabel: `WUE ${state.campusWue.toFixed(2)}`,
          amountUsd: live.waterCostUsd,
          barColor: 'bg-sky-400',
        },
        {
          label: '탄소세 (Carbon Tax)',
          sublabel: `$${state.regulation.carbonTaxPerTon}/t`,
          amountUsd: live.carbonTaxUsd,
          barColor: 'bg-orange-400',
        },
        {
          label: '대출 원리금 상환',
          sublabel: `이자 ${formatUsd(live.interestUsd)} + 원금 ${formatUsd(live.principalPaidUsd)}`,
          amountUsd: live.interestUsd + live.principalPaidUsd,
          barColor: 'bg-pink-400',
        },
        {
          label: 'SLA 미달 위약금 (직전 기준)',
          sublabel: '가동률·지연시간 위반',
          amountUsd: live.penaltyUsd,
          barColor: 'bg-red-500',
        },
      ];

  const totalInflow = inflows.reduce((acc, item) => acc + item.amountUsd, 0);
  const totalOutflow = outflows.reduce((acc, item) => acc + item.amountUsd, 0);
  const netFlow = totalInflow - totalOutflow;
  const operatingMarginPct = totalInflow > 0 ? (netFlow / totalInflow) * 100 : 0;

  // Runway calculation if burning cash
  const runwayMonths =
    live.netMonthlyCashflowUsd < -1 && finance.cashUsd > 0
      ? finance.cashUsd / Math.abs(live.netMonthlyCashflowUsd)
      : null;

  // Build chart series: up to last 11 settled months + current month live projection
  const chartPoints = [
    ...history.slice(-11).map((h) => ({
      label: h.label,
      inflow: h.revenueUsd + h.districtHeatingUsd + h.drAndExportUsd,
      outflow:
        h.powerCostUsd +
        h.opexUsd +
        h.staffCostUsd +
        h.waterCostUsd +
        h.carbonTaxUsd +
        h.interestUsd +
        h.principalPaidUsd +
        h.penaltyUsd,
      net: h.netCashflowUsd,
      endingCash: h.endingCashUsd,
      isProjected: false,
    })),
    {
      label: `${state.gameYear}.${String(state.gameMonth).padStart(2, '0')}*`,
      inflow: live.totalInflowUsd,
      outflow: live.totalOutflowUsd,
      net: live.netMonthlyCashflowUsd,
      endingCash: finance.cashUsd + live.netMonthlyCashflowUsd,
      isProjected: true,
    },
  ];

  const maxBarValue = Math.max(
    100_000,
    ...chartPoints.map((p) => Math.max(p.inflow, p.outflow)),
  );
  const W = 760;
  const H = 175;
  const padL = 54;
  const padR = 20;
  const padT = 16;
  const padB = 26;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const slotW = plotW / Math.max(1, chartPoints.length);
  const barW = Math.min(22, Math.max(8, slotW * 0.3));

  const yVal = (v: number) => padT + plotH - (Math.max(0, v) / maxBarValue) * plotH;

  // Loan calculator preview
  const annualRate = CREDIT_RATES[finance.creditRating] ?? 0.08;
  const monthlyRate = annualRate / 12;
  const estMonthlyLoanPayment =
    (loanAmount * (monthlyRate * Math.pow(1 + monthlyRate, loanTerm))) /
    (Math.pow(1 + monthlyRate, loanTerm) - 1);

  const handleTakeLoan = () => {
    dispatch(
      { type: 'TAKE_LOAN', amountUsd: loanAmount, termMonths: loanTerm },
      `${formatUsd(loanAmount)} 운전자금 대출이 실행되었습니다. (연 ${(annualRate * 100).toFixed(1)}%)`,
    );
  };

  const handleRepayLoan = (loanId: string, amountUsd: number, isFull: boolean) => {
    dispatch(
      { type: 'REPAY_LOAN', loanId, amountUsd },
      isFull ? '대출을 전액 상환했습니다.' : `${formatUsd(amountUsd)} 대출 원금을 조기 상환했습니다.`,
    );
  };

  const hoveredPoint = hoverIdx !== null ? chartPoints[hoverIdx] : null;

  return (
    <div className="pointer-events-auto fixed inset-0 z-40 flex items-center justify-center bg-slate-950/75 backdrop-blur-sm p-4">
      <div className="sg-panel flex max-h-[88vh] w-full max-w-5xl flex-col rounded-xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3">
          <div className="flex items-center gap-2.5">
            <Wallet className="h-5 w-5 text-emerald-400" />
            <div>
              <h2 className="text-base font-bold text-white">
                재무 & 캐시플로우 데스크 (Finance · Cashflow · Loans)
              </h2>
              <p className="text-xs text-slate-400">
                실시간 월간 현금흐름 손익계산서, 월별 추이 차트, 신용등급 및 운전자금 대출 관리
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
          {/* Bankruptcy Warning Banner */}
          {finance.cashUsd < 0 && (
            <div className="flex items-center justify-between gap-3 rounded-lg border border-rose-500/80 bg-rose-950/60 px-4 py-2.5 text-rose-100">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-rose-400 shrink-0" />
                <span>
                  <strong>현금 적자 경보!</strong> 적자 상태가 30일을 초과하면 파산합니다. (현재{' '}
                  <strong className="font-mono">{finance.bankruptcyGraceDays}/30일</strong> 경과) — 아래에서 운전자금 대출을 실행하거나 비용을 절감하세요.
                </span>
              </div>
            </div>
          )}

          {/* Top KPI Strip */}
          <div className="grid grid-cols-2 md:grid-cols-5 gap-2.5 font-mono">
            <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-2.5">
              <div className="text-[10px] text-slate-400 font-sans">현금 잔고 (Cash)</div>
              <div
                className={`text-base font-bold tabular-nums ${
                  finance.cashUsd < 0 ? 'text-rose-400' : 'text-emerald-300'
                }`}
              >
                {formatUsd(finance.cashUsd)}
              </div>
              <div className="text-[10px] text-slate-500 font-sans">
                {runwayMonths !== null
                  ? `예상 런웨이 약 ${runwayMonths.toFixed(1)}개월`
                  : live.netMonthlyCashflowUsd >= 0
                    ? '현금 흐름 흑자 유지'
                    : '적자 상태'}
              </div>
            </div>

            <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-2.5">
              <div className="text-[10px] text-slate-400 font-sans">월간 순현금흐름 (추정)</div>
              <div
                className={`flex items-center gap-1 text-base font-bold tabular-nums ${
                  live.netMonthlyCashflowUsd >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {live.netMonthlyCashflowUsd >= 0 ? (
                  <TrendingUp className="h-4 w-4 shrink-0" />
                ) : (
                  <TrendingDown className="h-4 w-4 shrink-0" />
                )}
                <span>{formatUsdSigned(live.netMonthlyCashflowUsd)}</span>
              </div>
              <div className="text-[10px] text-slate-500 tabular-nums">
                시간당 {formatUsdSigned(live.netHourlyCashflowUsd)}/h
              </div>
            </div>

            <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-2.5">
              <div className="text-[10px] text-slate-400 font-sans">순자산 (Net Worth)</div>
              <div className="text-base font-bold text-slate-100 tabular-nums">
                {formatUsd(finance.netWorthUsd)}
              </div>
              <div className="text-[10px] text-slate-500 font-sans">
                설비·부지 {formatUsd(live.depreciatedAssetsUsd)}
              </div>
            </div>

            <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-2.5">
              <div className="text-[10px] text-slate-400 font-sans">신용등급 (Credit)</div>
              <div className="flex items-center gap-2 mt-0.5">
                <span
                  className={`rounded border px-2 py-0.5 text-sm font-extrabold ${
                    CREDIT_BADGE_CLASS[finance.creditRating]
                  }`}
                >
                  {finance.creditRating}
                </span>
                <span className="text-[11px] text-slate-300">
                  연 {(annualRate * 100).toFixed(1)}%
                </span>
              </div>
              <div className="text-[10px] text-slate-500 font-sans mt-0.5">
                신규 대출 적용 금리
              </div>
            </div>

            <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-2.5">
              <div className="text-[10px] text-slate-400 font-sans">총 부채 / 월 상환</div>
              <div className="text-base font-bold text-amber-300 tabular-nums">
                {formatUsd(live.totalDebtUsd)}
              </div>
              <div className="text-[10px] text-slate-500 tabular-nums font-sans">
                월 원리금 {formatUsd(live.monthlyDebtServiceUsd)} ({finance.loans.length}건)
              </div>
            </div>
          </div>

          {/* Monthly Cashflow Statement (Inflows vs Outflows) */}
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Banknote className="h-4 w-4 text-emerald-400" />
                <h3 className="text-sm font-bold text-white">월간 캐시플로우 내역 (Cashflow Statement)</h3>
              </div>

              <div className="flex items-center gap-1 rounded-lg border border-slate-700/80 bg-slate-950/80 p-0.5">
                <button
                  type="button"
                  onClick={() => setStatementTab('live')}
                  className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                    statementTab === 'live'
                      ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-500/40'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  실시간 월간 추정
                </button>
                <button
                  type="button"
                  disabled={!lastSettled}
                  onClick={() => setStatementTab('settled')}
                  className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
                    statementTab === 'settled'
                      ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-500/40'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  직전 결산 {lastSettled ? `(${lastSettled.label})` : '(없음)'}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Inflows */}
              <div className="rounded-lg border border-emerald-500/25 bg-slate-950/60 p-3 space-y-2.5">
                <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                  <span className="flex items-center gap-1.5 font-bold text-emerald-300">
                    <ArrowUpRight className="h-4 w-4" />
                    현금 유입 (Inflows)
                  </span>
                  <span className="font-mono text-sm font-bold text-emerald-400 tabular-nums">
                    +{formatUsd(totalInflow, false)}
                  </span>
                </div>

                <div className="space-y-2">
                  {inflows.map((item) => {
                    const pct = totalInflow > 0 ? (item.amountUsd / totalInflow) * 100 : 0;
                    return (
                      <div key={item.label} className="space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <div className="text-slate-200 font-medium">{item.label}</div>
                            {item.sublabel && (
                              <div className="text-[10px] text-slate-500">{item.sublabel}</div>
                            )}
                          </div>
                          <div className="text-right font-mono tabular-nums">
                            <div className="font-semibold text-emerald-300">
                              +{formatUsd(item.amountUsd)}
                            </div>
                            <div className="text-[10px] text-slate-500">{pct.toFixed(1)}%</div>
                          </div>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                          <div
                            className={`h-full rounded-full ${item.barColor}`}
                            style={{ width: `${Math.min(100, pct)}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Outflows */}
              <div className="rounded-lg border border-rose-500/25 bg-slate-950/60 p-3 space-y-2.5">
                <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                  <span className="flex items-center gap-1.5 font-bold text-rose-300">
                    <ArrowDownRight className="h-4 w-4" />
                    현금 유출 (Outflows)
                  </span>
                  <span className="font-mono text-sm font-bold text-rose-400 tabular-nums">
                    -{formatUsd(totalOutflow, false)}
                  </span>
                </div>

                <div className="space-y-2">
                  {outflows.map((item) => {
                    const pct = totalOutflow > 0 ? (item.amountUsd / totalOutflow) * 100 : 0;
                    return (
                      <div key={item.label} className="space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <div className="text-slate-200 font-medium">{item.label}</div>
                            {item.sublabel && (
                              <div className="text-[10px] text-slate-500">{item.sublabel}</div>
                            )}
                          </div>
                          <div className="text-right font-mono tabular-nums">
                            <div className="font-semibold text-rose-300">
                              -{formatUsd(item.amountUsd)}
                            </div>
                            <div className="text-[10px] text-slate-500">{pct.toFixed(1)}%</div>
                          </div>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                          <div
                            className={`h-full rounded-full ${item.barColor}`}
                            style={{ width: `${Math.min(100, pct)}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Net Summary Footer Bar */}
            <div
              className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3.5 py-2.5 ${
                netFlow >= 0
                  ? 'border-emerald-500/40 bg-emerald-950/30'
                  : 'border-rose-500/40 bg-rose-950/30'
              }`}
            >
              <div className="flex items-center gap-2">
                <ShieldCheck
                  className={`h-4 w-4 ${netFlow >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}
                />
                <span className="font-bold text-slate-100">
                  순 현금흐름 (Net Monthly Cashflow)
                </span>
                <span className="rounded bg-slate-900/80 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                  현금 마진율 {operatingMarginPct.toFixed(1)}%
                </span>
              </div>
              <div
                className={`font-mono text-base font-extrabold tabular-nums ${
                  netFlow >= 0 ? 'text-emerald-300' : 'text-rose-300'
                }`}
              >
                {formatUsdSigned(netFlow, false)} / 월
              </div>
            </div>
          </div>

          {/* Monthly Cashflow History Chart */}
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-white">월별 캐시플로우 추이</h3>
                <p className="text-[11px] text-slate-400">
                  매월 말(30일 주기) 결산 내역이 누적됩니다. 우측 끝(*) 막대는 현재 월 실시간 추정치입니다.
                </p>
              </div>
              <div className="flex items-center gap-3 text-[11px]">
                <span className="flex items-center gap-1.5 text-emerald-300">
                  <span className="h-2.5 w-2.5 rounded-sm bg-emerald-400" />
                  유입
                </span>
                <span className="flex items-center gap-1.5 text-rose-300">
                  <span className="h-2.5 w-2.5 rounded-sm bg-rose-400" />
                  유출
                </span>
              </div>
            </div>

            <div className="relative overflow-x-auto">
              <svg
                viewBox={`0 0 ${W} ${H}`}
                className="w-full min-w-[520px] h-44 select-none"
                onMouseLeave={() => setHoverIdx(null)}
              >
                {/* Horizontal gridlines */}
                {[0, 0.25, 0.5, 0.75, 1].map((t) => {
                  const val = maxBarValue * t;
                  const y = yVal(val);
                  return (
                    <g key={t}>
                      <line
                        x1={padL}
                        y1={y}
                        x2={W - padR}
                        y2={y}
                        stroke="#1e293b"
                        strokeDasharray={t === 0 ? undefined : '3 3'}
                      />
                      <text
                        x={padL - 6}
                        y={y + 3}
                        textAnchor="end"
                        fill="#64748b"
                        fontSize="9"
                        fontFamily="monospace"
                      >
                        {formatUsd(val)}
                      </text>
                    </g>
                  );
                })}

                {/* Grouped Bars */}
                {chartPoints.map((pt, idx) => {
                  const cx = padL + idx * slotW + slotW / 2;
                  const inY = yVal(pt.inflow);
                  const outY = yVal(pt.outflow);
                  const baseY = yVal(0);
                  const isHovered = hoverIdx === idx;

                  return (
                    <g
                      key={pt.label}
                      onMouseEnter={() => setHoverIdx(idx)}
                      className="cursor-pointer"
                    >
                      {isHovered && (
                        <rect
                          x={padL + idx * slotW + 2}
                          y={padT}
                          width={Math.max(4, slotW - 4)}
                          height={plotH}
                          fill="rgba(34,211,238,0.08)"
                          rx="4"
                        />
                      )}
                      {/* Inflow bar */}
                      <rect
                        x={cx - barW - 1.5}
                        y={inY}
                        width={barW}
                        height={Math.max(1, baseY - inY)}
                        fill={pt.isProjected ? 'rgba(52,211,153,0.45)' : '#34d399'}
                        stroke={pt.isProjected ? '#34d399' : undefined}
                        strokeDasharray={pt.isProjected ? '3 2' : undefined}
                        rx="2"
                      />
                      {/* Outflow bar */}
                      <rect
                        x={cx + 1.5}
                        y={outY}
                        width={barW}
                        height={Math.max(1, baseY - outY)}
                        fill={pt.isProjected ? 'rgba(251,113,133,0.45)' : '#fb7185'}
                        stroke={pt.isProjected ? '#fb7185' : undefined}
                        strokeDasharray={pt.isProjected ? '3 2' : undefined}
                        rx="2"
                      />
                      {/* Month label */}
                      <text
                        x={cx}
                        y={H - 8}
                        textAnchor="middle"
                        fill={pt.isProjected ? '#38bdf8' : '#94a3b8'}
                        fontSize="9"
                        fontFamily="monospace"
                      >
                        {pt.label}
                      </text>
                    </g>
                  );
                })}
              </svg>

              {/* Hover readout strip */}
              <div className="mt-1 flex flex-wrap items-center justify-between rounded-lg border border-slate-800 bg-slate-950/70 px-3 py-1.5 font-mono text-[11px]">
                {hoveredPoint ? (
                  <>
                    <span className="text-cyan-300 font-semibold">
                      {hoveredPoint.label} {hoveredPoint.isProjected ? '(진행 중 추정)' : '(결산 완료)'}
                    </span>
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="text-emerald-300">유입 {formatUsd(hoveredPoint.inflow)}</span>
                      <span className="text-rose-300">유출 {formatUsd(hoveredPoint.outflow)}</span>
                      <span
                        className={`font-bold ${
                          hoveredPoint.net >= 0 ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        순흐름 {formatUsdSigned(hoveredPoint.net)}
                      </span>
                      <span className="text-slate-300">
                        기말현금 {formatUsd(hoveredPoint.endingCash)}
                      </span>
                    </div>
                  </>
                ) : (
                  <span className="text-slate-500 font-sans">
                    차트 막대에 마우스를 올리면 해당 월의 상세 현금 유입·유출·기말현금을 확인할 수 있습니다.
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Financing & Loans Section */}
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Landmark className="h-4 w-4 text-amber-400" />
                <h3 className="text-sm font-bold text-white">운전자금 대출 & 부채 관리</h3>
              </div>
              <span className="text-[11px] text-slate-400">
                현재 신용등급 <strong className="text-cyan-300">{finance.creditRating}</strong> · 적용 금리{' '}
                <strong className="text-amber-300">연 {(annualRate * 100).toFixed(1)}%</strong>
              </span>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* New Loan Form */}
              <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 space-y-3">
                <div className="flex items-center gap-1.5 font-semibold text-slate-200">
                  <CreditCard className="h-3.5 w-3.5 text-cyan-400" />
                  <span>신규 대출 실행</span>
                </div>

                <div className="space-y-1.5">
                  <div className="text-[10px] text-slate-400">대출 금액</div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {LOAN_AMOUNT_PRESETS.map((p) => (
                      <button
                        key={p.value}
                        type="button"
                        onClick={() => setLoanAmount(p.value)}
                        className={`rounded-md border px-2 py-1.5 font-mono text-xs font-semibold transition-colors ${
                          loanAmount === p.value
                            ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200'
                            : 'border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-500'
                        }`}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="text-[10px] text-slate-400">상환 기간 (원리금 균등)</div>
                  <div className="grid grid-cols-4 gap-1.5">
                    {LOAN_TERM_PRESETS.map((term) => (
                      <button
                        key={term}
                        type="button"
                        onClick={() => setLoanTerm(term)}
                        className={`rounded-md border px-2 py-1.5 font-mono text-xs font-semibold transition-colors ${
                          loanTerm === term
                            ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200'
                            : 'border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-500'
                        }`}
                      >
                        {term}개월
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-900/80 px-3 py-2 font-mono">
                  <span className="text-[11px] text-slate-400 font-sans">예상 월 원리금 상환액</span>
                  <span className="text-sm font-bold text-amber-300">
                    {formatUsd(estMonthlyLoanPayment, false)} / 월
                  </span>
                </div>

                <button
                  type="button"
                  onClick={handleTakeLoan}
                  className="w-full rounded-lg bg-cyan-500 px-3 py-2 text-xs font-bold text-slate-950 hover:bg-cyan-400 transition-colors"
                >
                  {formatUsd(loanAmount)} 대출 실행하기
                </button>
              </div>

              {/* Active Loans List */}
              <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 font-semibold text-slate-200">
                    <Building2 className="h-3.5 w-3.5 text-amber-400" />
                    <span>보유 대출 계좌 ({finance.loans.length}건)</span>
                  </span>
                </div>

                {finance.loans.length === 0 ? (
                  <div className="flex h-36 items-center justify-center rounded-lg border border-dashed border-slate-800 text-center text-slate-500 px-4">
                    현재 보유 중인 대출이 없습니다. 무차입 경영으로 신용등급 유지에 유리합니다.
                  </div>
                ) : (
                  <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                    {finance.loans.map((loan) => {
                      const canRepayFull = finance.cashUsd >= loan.remainingPrincipalUsd;
                      const partialAmt = Math.min(500_000, loan.remainingPrincipalUsd);
                      const canRepayPartial = finance.cashUsd >= partialAmt && partialAmt > 0;
                      return (
                        <div
                          key={loan.id}
                          className="rounded-lg border border-slate-800 bg-slate-900/80 p-2.5 space-y-2"
                        >
                          <div className="flex items-center justify-between font-mono">
                            <span className="font-bold text-slate-100">
                              잔액 {formatUsd(loan.remainingPrincipalUsd, false)}
                            </span>
                            <span className="text-[11px] text-amber-300">
                              연 {(loan.annualInterestRate * 100).toFixed(1)}% · 잔여 {loan.remainingMonths}개월
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
                            <span>월 상환 {formatUsd(loan.monthlyPaymentUsd)}</span>
                            <div className="flex items-center gap-1.5">
                              {loan.remainingPrincipalUsd > 500_000 && (
                                <button
                                  type="button"
                                  disabled={!canRepayPartial}
                                  onClick={() => handleRepayLoan(loan.id, partialAmt, false)}
                                  className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-[10px] font-semibold text-slate-200 hover:border-cyan-400 disabled:opacity-40"
                                >
                                  $500k 상환
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={!canRepayFull}
                                onClick={() =>
                                  handleRepayLoan(loan.id, loan.remainingPrincipalUsd, true)
                                }
                                className="rounded border border-emerald-500/50 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-40"
                              >
                                전액 상환
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
