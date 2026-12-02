import { useState } from 'react';
import {
  AlertTriangle,
  Clock,
  DollarSign,
  Eye,
  HeartHandshake,
  ShieldAlert,
  Siren,
  Sparkles,
} from 'lucide-react';
import type { EventCategory } from '@/core/types';
import { formatUsd } from './format';
import { SECRETARY } from './secretary';
import { useGameStore } from './store';

const CATEGORY_META: Record<
  EventCategory,
  { labelKo: string; badgeClass: string; greeting: string; mood: 'urgent' | 'normal' }
> = {
  climate_grid: {
    labelKo: '기상·전력망 특보',
    badgeClass: 'border-amber-400/60 bg-amber-500/20 text-amber-200',
    greeting: '대표님, 기상·전력망 긴급 경보가 발령되었습니다! 즉시 대응 방침을 결정해 주세요.',
    mood: 'urgent',
  },
  incident: {
    labelKo: '긴급 사고·장애',
    badgeClass: 'border-rose-400/70 bg-rose-500/20 text-rose-200',
    greeting: '대표님! 캠퍼스 핵심 계통에 긴급 상황이 보고되었습니다. 빠른 결재가 필요합니다!',
    mood: 'urgent',
  },
  market_policy: {
    labelKo: '시장·정책·규제',
    badgeClass: 'border-cyan-400/60 bg-cyan-500/20 text-cyan-200',
    greeting: '대표님, 전력시장 및 대외 정책 관련 중요 안건이 도착했습니다. 어떻게 대응할까요?',
    mood: 'normal',
  },
};

const CHOICE_LETTERS = ['A', 'B', 'C', 'D'];

export function DecisionModal() {
  const state = useGameStore((s) => s.state);
  useGameStore((s) => s.revision);
  const dispatch = useGameStore((s) => s.dispatch);

  // Allow temporarily peeking at the map while an incident is pending
  const [minimizedIncidentId, setMinimizedIncidentId] = useState<string | null>(null);

  const unresolved = state.activeIncidents.filter((inc) => !inc.resolved);
  if (unresolved.length === 0) return null;

  const inc = unresolved[0];
  const isMinimized = minimizedIncidentId === inc.id;
  const meta = CATEGORY_META[inc.category] ?? CATEGORY_META.incident;
  const remainingHours = Math.ceil((inc.remainingTicks * 15) / 60);

  if (isMinimized) {
    return (
      <div className="pointer-events-auto fixed top-[76px] left-1/2 z-50 -translate-x-1/2">
        <button
          type="button"
          onClick={() => setMinimizedIncidentId(null)}
          className="flex items-center gap-2.5 rounded-full border-2 border-rose-400 bg-slate-950/95 pl-1.5 pr-4 py-1 text-xs font-bold text-rose-100 shadow-[0_0_24px_rgba(244,63,94,0.45)] hover:bg-rose-950/90 transition-all animate-pulse"
        >
          <img
            src={SECRETARY.portraits[meta.mood]}
            alt={SECRETARY.nameKo}
            className="h-7 w-7 rounded-full object-cover object-top border border-rose-400"
          />
          <Siren className="h-4 w-4 text-rose-400 shrink-0" />
          <span>
            대표님, 긴급 결재 대기 중 ({unresolved.length}건): {inc.titleKo}
          </span>
          <span className="rounded-full bg-rose-500 px-2 py-0.5 text-[10px] text-white">
            선택창 열기
          </span>
        </button>
      </div>
    );
  }

  return (
    <div className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-md p-4">
      <div className="relative w-full max-w-3xl overflow-hidden rounded-2xl border-2 border-rose-500/70 bg-slate-950/95 shadow-[0_0_60px_rgba(244,63,94,0.28)]">
        {/* Top Dramatic Accent Bar */}
        <div className="flex items-center justify-between border-b border-rose-500/35 bg-gradient-to-r from-rose-950/90 via-slate-900/95 to-slate-950 px-5 py-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-rose-500/20 text-rose-400 border border-rose-400/50">
              <ShieldAlert className="h-4 w-4 animate-pulse" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-extrabold tracking-wider text-rose-300 uppercase">
                  EXECUTIVE DECISION REQUIRED
                </span>
                <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${meta.badgeClass}`}>
                  {meta.labelKo}
                </span>
                {unresolved.length > 1 && (
                  <span className="rounded-full bg-slate-800 px-2 py-0.5 font-mono text-[10px] text-slate-300">
                    대기 {unresolved.length}건
                  </span>
                )}
              </div>
              <h2 className="text-base font-extrabold text-white mt-0.5">{inc.titleKo}</h2>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {inc.remainingTicks > 0 && (
              <div className="flex items-center gap-1 rounded-lg border border-rose-500/50 bg-rose-500/15 px-2.5 py-1 font-mono text-xs font-bold text-rose-200">
                <Clock className="h-3.5 w-3.5 text-rose-400" />
                <span>{remainingHours}h 남음</span>
              </div>
            )}
            <button
              type="button"
              onClick={() => setMinimizedIncidentId(inc.id)}
              className="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900/90 px-2.5 py-1 text-[11px] font-medium text-slate-300 hover:border-cyan-400/60 hover:text-white transition-colors"
              title="선택창을 잠시 접고 캠퍼스 상태를 확인합니다"
            >
              <Eye className="h-3.5 w-3.5" />
              <span>지도 확인</span>
            </button>
          </div>
        </div>

        {/* Main Split Body: Left Anime Secretary Portrait / Right Briefing & Choices */}
        <div className="grid grid-cols-1 md:grid-cols-[220px_1fr]">
          {/* Left: Secretary Portrait Column */}
          <div className="relative flex flex-col items-center justify-between border-b md:border-b-0 md:border-r border-slate-800 bg-gradient-to-b from-slate-900 via-slate-950 to-slate-950 p-4">
            <div className="relative w-44 h-44 md:w-48 md:h-48 overflow-hidden rounded-2xl border-2 border-cyan-400/50 shadow-[0_0_25px_rgba(34,211,238,0.22)]">
              <img
                src={SECRETARY.portraits[meta.mood]}
                alt={SECRETARY.nameKo}
                className="h-full w-full object-cover object-top"
              />
              <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-slate-950/95 via-slate-950/60 to-transparent px-2.5 py-2">
                <div className="flex items-center gap-1.5">
                  <Sparkles className="h-3 w-3 text-cyan-400 shrink-0" />
                  <span className="text-xs font-extrabold text-white">{SECRETARY.nameKo}</span>
                  <span className="text-[10px] text-cyan-300">{SECRETARY.titleKo}</span>
                </div>
              </div>
            </div>

            <div className="mt-3 w-full rounded-xl border border-cyan-500/30 bg-cyan-950/25 p-2.5 text-[11px] text-cyan-100 leading-relaxed">
              “{meta.greeting}”
            </div>
          </div>

          {/* Right: Situation Summary & Interactive Decision Cards */}
          <div className="p-5 space-y-4">
            {/* Visual Situation Box */}
            <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-3.5">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-400 mb-1">
                <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
                <span>상황 보고서</span>
              </div>
              <p className="text-xs text-slate-200 leading-relaxed">{inc.descriptionKo}</p>
            </div>

            {/* Choice Cards */}
            <div className="space-y-2.5">
              <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                대표님, 대응 방안을 선택해 주세요
              </div>
              <div className="grid grid-cols-1 gap-2.5">
                {inc.choices.map((choice, idx) => {
                  const affordable = choice.costUsd <= 0 || state.finance.cashUsd >= choice.costUsd;
                  const letter = CHOICE_LETTERS[idx] ?? String(idx + 1);
                  return (
                    <button
                      key={choice.id}
                      type="button"
                      disabled={!affordable}
                      onClick={() => {
                        setMinimizedIncidentId(null);
                        dispatch(
                          {
                            type: 'RESOLVE_EVENT_CHOICE',
                            incidentId: inc.id,
                            choiceId: choice.id,
                          },
                          `서아 비서: "대표님, '${choice.labelKo}' 지시를 즉시 집행했습니다!"`,
                        );
                      }}
                      className="group relative flex items-start gap-3 rounded-xl border border-slate-700/90 bg-slate-900/90 p-3.5 text-left transition-all hover:border-cyan-400 hover:bg-slate-800/95 hover:shadow-[0_0_20px_rgba(34,211,238,0.18)] disabled:opacity-45 disabled:cursor-not-allowed"
                    >
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-cyan-500/40 bg-cyan-500/15 font-mono text-sm font-extrabold text-cyan-300 group-hover:bg-cyan-400 group-hover:text-slate-950 transition-colors">
                        {letter}
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-sm font-bold text-white group-hover:text-cyan-200 transition-colors">
                            {choice.labelKo}
                          </span>

                          {/* Visual Impact Pills */}
                          <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
                            {choice.costUsd > 0 ? (
                              <span
                                className={`flex items-center gap-0.5 rounded-md border px-2 py-0.5 font-bold ${
                                  affordable
                                    ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                                    : 'border-rose-500/60 bg-rose-500/20 text-rose-300'
                                }`}
                              >
                                <DollarSign className="h-3 w-3" />-{formatUsd(choice.costUsd)}
                              </span>
                            ) : (
                              <span className="rounded-md border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 font-semibold text-emerald-300">
                                비용 없음
                              </span>
                            )}

                            {choice.trustDelta !== 0 && (
                              <span
                                className={`flex items-center gap-1 rounded-md border px-2 py-0.5 font-bold ${
                                  choice.trustDelta > 0
                                    ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                                    : 'border-rose-500/50 bg-rose-500/15 text-rose-300'
                                }`}
                              >
                                <HeartHandshake className="h-3 w-3" />
                                신뢰 {choice.trustDelta > 0 ? `+${choice.trustDelta}` : choice.trustDelta}
                              </span>
                            )}
                          </div>
                        </div>

                        <p className="mt-1 text-xs text-slate-300 leading-relaxed">
                          {choice.descriptionKo}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
