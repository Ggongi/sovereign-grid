import { useState } from 'react';
import {
  AlertTriangle,
  Bot,
  Check,
  CheckCheck,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Crosshair,
  DollarSign,
  Droplets,
  FileText,
  Flame,
  Info,
  Landmark,
  Shield,
  Thermometer,
  Zap,
} from 'lucide-react';
import type { AlertCategory, AlertSeverity } from '@/core/types';
import { SECRETARY, type SecretaryMood } from './secretary';
import { useGameStore } from './store';

const SEVERITY_STYLE: Record<
  AlertSeverity,
  { border: string; bar: string; iconColor: string; bg: string; badge: string }
> = {
  critical: {
    border: 'border-rose-500/60',
    bar: 'bg-rose-500',
    iconColor: 'text-rose-400',
    bg: 'bg-rose-950/45',
    badge: 'bg-rose-500/20 text-rose-300',
  },
  warning: {
    border: 'border-amber-500/50',
    bar: 'bg-amber-400',
    iconColor: 'text-amber-400',
    bg: 'bg-amber-950/30',
    badge: 'bg-amber-500/20 text-amber-300',
  },
  success: {
    border: 'border-emerald-500/45',
    bar: 'bg-emerald-400',
    iconColor: 'text-emerald-400',
    bg: 'bg-emerald-950/25',
    badge: 'bg-emerald-500/20 text-emerald-300',
  },
  info: {
    border: 'border-slate-700/70',
    bar: 'bg-cyan-400',
    iconColor: 'text-cyan-400',
    bg: 'bg-slate-900/75',
    badge: 'bg-cyan-500/15 text-cyan-300',
  },
};

const CATEGORY_ICON: Record<AlertCategory, { icon: typeof Zap; labelKo: string }> = {
  power: { icon: Zap, labelKo: '전력' },
  thermal: { icon: Thermometer, labelKo: '열관리' },
  water: { icon: Droplets, labelKo: '냉각수' },
  contract: { icon: FileText, labelKo: '계약' },
  market: { icon: DollarSign, labelKo: '전력시장' },
  regulation: { icon: Landmark, labelKo: '규제' },
  autonomy: { icon: Bot, labelKo: '자율화' },
  event: { icon: Shield, labelKo: '이벤트' },
};

export function AlertFeed() {
  const state = useGameStore((s) => s.state);
  useGameStore((s) => s.revision);
  const dispatch = useGameStore((s) => s.dispatch);
  const requestFocus = useGameStore((s) => s.requestFocus);

  const [collapsed, setCollapsed] = useState(false);

  const visibleAlerts = state.alerts.filter((a) => !a.acknowledged).slice(0, 10);
  const unreadCount = visibleAlerts.length;
  const criticalCount = visibleAlerts.filter((a) => a.severity === 'critical').length;
  const warningCount = visibleAlerts.filter((a) => a.severity === 'warning').length;
  const latestAlert = visibleAlerts[0] ?? null;

  // Dynamic Secretary mood & 1-line executive status briefing
  let mood: SecretaryMood = 'normal';
  let statusSpeech = '대표님, 현재 캠퍼스 모든 계통이 안정적으로 가동 중입니다.';
  if (
    criticalCount > 0 ||
    state.powerMarket.gridBlackoutRemainingTicks > 0 ||
    state.finance.cashUsd < 0
  ) {
    mood = 'urgent';
    statusSpeech =
      state.finance.cashUsd < 0
        ? '대표님! 현금 잔고가 적자 상태입니다. 캐시플로우를 확인해 주세요!'
        : `대표님! 긴급 경보 ${Math.max(1, criticalCount)}건이 발생했습니다. 즉시 확인이 필요합니다!`;
  } else if (warningCount > 0) {
    mood = 'normal';
    statusSpeech = `대표님, 주의가 필요한 알림이 ${warningCount}건 들어와 있습니다.`;
  } else if (latestAlert?.severity === 'success' || state.finance.netProfitPerHourUsd > 0) {
    mood = 'happy';
    statusSpeech = latestAlert?.severity === 'success'
      ? `대표님, 반가운 소식입니다! "${latestAlert.title}"`
      : '대표님, 흑자 운영 중이며 모든 계통이 쾌적합니다!';
  }

  const handleAckAll = () => {
    for (const a of visibleAlerts) {
      dispatch({ type: 'ACKNOWLEDGE_ALERT', alertId: a.id });
    }
  };

  return (
    <aside className="pointer-events-auto fixed top-[76px] right-3 z-20 flex flex-col gap-2 w-[312px] max-w-[calc(100vw-24px)]">
      <div className="sg-panel rounded-xl overflow-hidden border-slate-700/80 shadow-2xl">
        {/* Secretary Visual Briefing Header */}
        <div
          className={`flex items-center gap-2.5 p-2.5 border-b border-slate-800/90 ${
            mood === 'urgent'
              ? 'bg-gradient-to-r from-rose-950/80 via-slate-900/95 to-slate-950'
              : mood === 'happy'
                ? 'bg-gradient-to-r from-emerald-950/50 via-slate-900/95 to-slate-950'
                : 'bg-gradient-to-r from-cyan-950/50 via-slate-900/95 to-slate-950'
          }`}
        >
          <div className="relative shrink-0">
            <img
              src={SECRETARY.portraits[mood]}
              alt={SECRETARY.nameKo}
              className={`h-12 w-12 rounded-xl object-cover object-top border-2 shadow-md ${
                mood === 'urgent'
                  ? 'border-rose-400'
                  : mood === 'happy'
                    ? 'border-emerald-400'
                    : 'border-cyan-400/80'
              }`}
            />
            {unreadCount > 0 && (
              <span
                className={`absolute -top-1.5 -right-1.5 flex h-5 min-w-5 items-center justify-center rounded-full px-1 font-mono text-[10px] font-extrabold text-white shadow ${
                  criticalCount > 0 ? 'bg-rose-500 animate-bounce' : 'bg-cyan-500'
                }`}
              >
                {unreadCount}
              </span>
            )}
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-1">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-extrabold text-white">{SECRETARY.nameKo}</span>
                <span className="rounded bg-cyan-500/15 px-1.5 py-0.2 text-[9px] font-semibold text-cyan-300">
                  수석 비서
                </span>
              </div>
              <div className="flex items-center gap-1">
                {unreadCount > 0 && !collapsed && (
                  <button
                    type="button"
                    onClick={handleAckAll}
                    className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-emerald-300 transition-colors"
                    title="모든 알림 읽음 처리"
                  >
                    <CheckCheck className="h-3.5 w-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setCollapsed((c) => !c)}
                  className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white transition-colors"
                  title={collapsed ? '브리핑 피드 펼치기' : '브리핑 피드 접기'}
                >
                  {collapsed ? (
                    <ChevronDown className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronUp className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            </div>
            <p className="mt-0.5 text-[11px] text-slate-200 leading-snug line-clamp-2">
              “{statusSpeech}”
            </p>
          </div>
        </div>

        {/* Visual Compact Alert Cards */}
        {!collapsed && (
          <div className="max-h-60 overflow-y-auto p-2 space-y-1.5 bg-slate-950/70">
            {visibleAlerts.length === 0 ? (
              <div className="flex items-center justify-center gap-2 py-4 text-[11px] text-slate-400">
                <CheckCircle2 className="h-4 w-4 text-emerald-400/80" />
                <span>미확인 보고 없음 · 전 계통 정상</span>
              </div>
            ) : (
              visibleAlerts.map((alert) => {
                const st = SEVERITY_STYLE[alert.severity];
                const cat = CATEGORY_ICON[alert.category] ?? { icon: Info, labelKo: '보고' };
                const CatIcon = cat.icon;

                return (
                  <div
                    key={alert.id}
                    className={`relative overflow-hidden rounded-lg border pl-2.5 pr-2 py-1.5 transition-all hover:brightness-110 ${st.border} ${st.bg}`}
                  >
                    {/* Left severity color accent bar */}
                    <div className={`absolute left-0 top-0 bottom-0 w-1 ${st.bar}`} />

                    <div className="flex items-start justify-between gap-1.5">
                      <div className="flex items-start gap-2 min-w-0">
                        <div
                          className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md ${st.badge}`}
                        >
                          {alert.severity === 'critical' ? (
                            <Flame className="h-3.5 w-3.5" />
                          ) : alert.severity === 'warning' ? (
                            <AlertTriangle className="h-3.5 w-3.5" />
                          ) : (
                            <CatIcon className="h-3.5 w-3.5" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className={`rounded px-1 py-0.2 text-[9px] font-bold ${st.badge}`}>
                              {cat.labelKo}
                            </span>
                            <span className="font-mono text-[9px] text-slate-400">
                              {alert.gameDateLabel}
                            </span>
                          </div>
                          <div className="mt-0.5 text-[11px] font-bold text-slate-100 leading-tight truncate">
                            {alert.title}
                          </div>
                          <p className="mt-0.5 text-[10px] text-slate-300/90 leading-snug line-clamp-2">
                            {alert.message}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-col items-center gap-1 shrink-0">
                        {alert.location && (
                          <button
                            type="button"
                            onClick={() =>
                              requestFocus({
                                scale: alert.location!.scale,
                                hallId: alert.location!.hallId,
                                x: alert.location!.x ?? 0,
                                y: alert.location!.y ?? 0,
                              })
                            }
                            className="rounded p-1 text-cyan-300 bg-cyan-500/10 hover:bg-cyan-500/25"
                            title="발생 위치로 카메라 이동"
                          >
                            <Crosshair className="h-3 w-3" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            dispatch({ type: 'ACKNOWLEDGE_ALERT', alertId: alert.id })
                          }
                          className="rounded p-1 text-slate-400 hover:bg-slate-700 hover:text-white"
                          title="확인 완료"
                        >
                          <Check className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
