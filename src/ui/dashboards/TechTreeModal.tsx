import {
  Bot,
  CheckCircle2,
  Cpu,
  FlaskConical,
  Lock,
  Snowflake,
  X,
  Zap,
} from 'lucide-react';
import { TECH_TREE_BY_ID, TECH_TREE_CATALOG } from '@/core/catalog';
import { canStartResearch } from '@/core/systems';
import type { EraId, TechTrack } from '@/core/types';
import { ERA_LABELS, formatUsd, lookupCatalogNameKo } from '../format';
import { useGameStore } from '../store';

const TRACK_META: { id: TechTrack; labelKo: string; icon: typeof Cpu; color: string }[] = [
  { id: 'compute', labelKo: '트랙 1 · 컴퓨트 & 데이터홀', icon: Cpu, color: 'text-cyan-400' },
  { id: 'cooling', labelKo: '트랙 2 · 열역학 & 냉각', icon: Snowflake, color: 'text-sky-400' },
  { id: 'power', labelKo: '트랙 3 · 자체발전 & 전력거래', icon: Zap, color: 'text-amber-400' },
  { id: 'autonomy', labelKo: '트랙 4 · 운영 자율화 & 로보틱스', icon: Bot, color: 'text-violet-400' },
];

export function TechTreeModal() {
  const state = useGameStore((s) => s.state);
  useGameStore((s) => s.revision);
  const activeModal = useGameStore((s) => s.activeModal);
  const setActiveModal = useGameStore((s) => s.setActiveModal);
  const dispatch = useGameStore((s) => s.dispatch);

  if (activeModal !== 'tech') return null;

  const unlocked = new Set(state.research.unlockedTechIds);
  const activeNode = state.research.activeTechId
    ? TECH_TREE_BY_ID[state.research.activeTechId]
    : null;
  const activePct =
    activeNode && activeNode.researchPointCost > 0
      ? Math.min(100, Math.round((state.research.progressPoints / activeNode.researchPointCost) * 100))
      : 0;
  const remainingDays =
    activeNode && state.research.researchPointsPerDay > 0
      ? Math.ceil(
          Math.max(0, activeNode.researchPointCost - state.research.progressPoints) /
            state.research.researchPointsPerDay,
        )
      : 0;

  return (
    <div className="pointer-events-auto fixed inset-0 z-40 flex items-center justify-center bg-slate-950/75 backdrop-blur-sm p-4">
      <div className="sg-panel flex max-h-[90vh] w-full max-w-6xl flex-col rounded-xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3">
          <div className="flex items-center gap-2.5">
            <FlaskConical className="h-5 w-5 text-sky-400" />
            <div>
              <h2 className="text-base font-bold text-white">
                공학 R&D 테크트리 (4대 병렬 트랙 · Era 1–4)
              </h2>
              <p className="text-xs text-slate-400">
                현재 연구 속도{' '}
                <strong className="font-mono text-sky-300">
                  +{state.research.researchPointsPerDay} RP/일
                </strong>{' '}
                (R&D 센터 및 AI 클러스터 건설로 가속)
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

        {/* Active Research Banner */}
        <div className="border-b border-slate-800 bg-slate-900/70 px-5 py-2.5">
          {activeNode ? (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-sky-300">
                  진행 중인 연구: {activeNode.nameKo}
                </span>
                <span className="font-mono text-[11px] text-slate-300">
                  {Math.round(state.research.progressPoints)} / {activeNode.researchPointCost} RP (
                  {activePct}% · 약 {remainingDays}일 남음)
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800">
                <div
                  className="h-full bg-gradient-to-r from-sky-500 to-cyan-300 transition-all"
                  style={{ width: `${activePct}%` }}
                />
              </div>
            </div>
          ) : (
            <div className="text-xs text-slate-400">
              현재 진행 중인 연구가 없습니다. 아래 4대 트랙에서 연구할 기술을 선택하세요.
            </div>
          )}
        </div>

        {/* 4-Track × 4-Era Matrix */}
        <div className="overflow-y-auto p-5 space-y-5 text-xs">
          {TRACK_META.map((track) => {
            const Icon = track.icon;
            const trackNodes = TECH_TREE_CATALOG.filter((n) => n.track === track.id);

            return (
              <div key={track.id} className="space-y-2">
                <div className={`flex items-center gap-2 font-bold text-sm ${track.color}`}>
                  <Icon className="h-4 w-4" />
                  <span>{track.labelKo}</span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-4 gap-2.5">
                  {([1, 2, 3, 4] as EraId[]).map((era) => {
                    const eraNodes = trackNodes.filter((n) => n.era === era);
                    return (
                      <div key={era} className="space-y-2">
                        {eraNodes.map((node) => {
                          const isUnlocked = unlocked.has(node.id);
                          const isActive = state.research.activeTechId === node.id;
                          const check = canStartResearch(state, node.id);
                          const eraStyle = ERA_LABELS[node.era];

                          return (
                            <div
                              key={node.id}
                              className={`rounded-xl border p-3 flex flex-col justify-between space-y-2 transition-all ${
                                isUnlocked
                                  ? 'border-emerald-500/50 bg-emerald-950/20'
                                  : isActive
                                    ? 'border-sky-400 bg-sky-950/35 shadow-lg shadow-sky-500/10'
                                    : check.ok
                                      ? 'border-slate-600 bg-slate-900/85 hover:border-cyan-400/70'
                                      : 'border-slate-800 bg-slate-950/75 opacity-75'
                              }`}
                            >
                              <div className="space-y-1.5">
                                <div className="flex items-center justify-between gap-1">
                                  <span
                                    className={`rounded border px-1.5 py-0.2 font-mono text-[9px] ${eraStyle.colorClass}`}
                                  >
                                    ERA {node.era}
                                  </span>
                                  {isUnlocked ? (
                                    <span className="flex items-center gap-1 font-mono text-[10px] text-emerald-400">
                                      <CheckCircle2 className="h-3.5 w-3.5" /> 해금됨
                                    </span>
                                  ) : isActive ? (
                                    <span className="font-mono text-[10px] text-sky-300 font-bold">
                                      연구 중 {activePct}%
                                    </span>
                                  ) : !check.ok ? (
                                    <Lock className="h-3.5 w-3.5 text-slate-500" />
                                  ) : null}
                                </div>

                                <h3 className="font-bold text-slate-100 leading-snug">
                                  {node.nameKo}
                                </h3>
                                <p className="text-[11px] text-slate-400 leading-relaxed">
                                  {node.descriptionKo}
                                </p>

                                {/* Prerequisites */}
                                {node.prerequisiteIds.length > 0 && (
                                  <div className="flex flex-wrap gap-1 pt-0.5">
                                    {node.prerequisiteIds.map((pid) => {
                                      const met = unlocked.has(pid);
                                      return (
                                        <span
                                          key={pid}
                                          className={`rounded px-1.5 py-0.2 text-[9px] ${
                                            met
                                              ? 'bg-emerald-500/15 text-emerald-300'
                                              : 'bg-rose-500/15 text-rose-300'
                                          }`}
                                        >
                                          선행: {TECH_TREE_BY_ID[pid]?.nameKo.slice(0, 12) ?? pid}
                                        </span>
                                      );
                                    })}
                                  </div>
                                )}

                                {/* Operational Data Requirements */}
                                {Object.keys(node.opDataRequirement).length > 0 && (
                                  <div className="flex flex-wrap gap-1 font-mono text-[9px]">
                                    {node.opDataRequirement.minOperatingDays !== undefined && (
                                      <span
                                        className={`rounded px-1.5 py-0.2 ${
                                          state.totalElapsedDays >= node.opDataRequirement.minOperatingDays
                                            ? 'bg-emerald-500/15 text-emerald-300'
                                            : 'bg-slate-800 text-amber-300'
                                        }`}
                                      >
                                        운영 {state.totalElapsedDays}/{node.opDataRequirement.minOperatingDays}일
                                      </span>
                                    )}
                                    {node.opDataRequirement.minIncidentFreeDays !== undefined && (
                                      <span
                                        className={`rounded px-1.5 py-0.2 ${
                                          state.regulation.incidentFreeDays >=
                                          node.opDataRequirement.minIncidentFreeDays
                                            ? 'bg-emerald-500/15 text-emerald-300'
                                            : 'bg-slate-800 text-amber-300'
                                        }`}
                                      >
                                        무사고 {state.regulation.incidentFreeDays}/
                                        {node.opDataRequirement.minIncidentFreeDays}일
                                      </span>
                                    )}
                                    {node.opDataRequirement.minActiveItMw !== undefined && (
                                      <span
                                        className={`rounded px-1.5 py-0.2 ${
                                          state.totalItKw / 1000 >= node.opDataRequirement.minActiveItMw
                                            ? 'bg-emerald-500/15 text-emerald-300'
                                            : 'bg-slate-800 text-amber-300'
                                        }`}
                                      >
                                        IT {(state.totalItKw / 1000).toFixed(1)}/
                                        {node.opDataRequirement.minActiveItMw}MW
                                      </span>
                                    )}
                                    {node.opDataRequirement.minAutonomyPct !== undefined && (
                                      <span
                                        className={`rounded px-1.5 py-0.2 ${
                                          state.overallAutonomyPct >= node.opDataRequirement.minAutonomyPct
                                            ? 'bg-emerald-500/15 text-emerald-300'
                                            : 'bg-slate-800 text-amber-300'
                                        }`}
                                      >
                                        자율화 {Math.round(state.overallAutonomyPct)}/
                                        {node.opDataRequirement.minAutonomyPct}%
                                      </span>
                                    )}
                                  </div>
                                )}

                                {/* Unlocks preview */}
                                <div className="text-[10px] text-slate-400 truncate">
                                  해금:{' '}
                                  {node.unlocks
                                    .slice(0, 3)
                                    .map((u) => lookupCatalogNameKo(u))
                                    .join(', ')}
                                  {node.unlocks.length > 3 ? ` 외 ${node.unlocks.length - 3}종` : ''}
                                </div>
                              </div>

                              {/* Footer Cost & Action */}
                              {!isUnlocked && (
                                <div className="pt-2 border-t border-slate-800/80 flex items-center justify-between gap-2">
                                  <div className="font-mono text-[10px] text-slate-300">
                                    <span>{node.researchPointCost} RP</span>
                                    <span className="mx-1 text-slate-600">·</span>
                                    <span className="text-amber-300">{formatUsd(node.moneyCostUsd)}</span>
                                  </div>
                                  <button
                                    type="button"
                                    disabled={!check.ok || isActive}
                                    onClick={() =>
                                      dispatch(
                                        { type: 'START_RESEARCH', techId: node.id },
                                        `연구 착수: ${node.nameKo}`,
                                      )
                                    }
                                    title={check.reason}
                                    className="rounded bg-sky-500 px-2.5 py-1 text-[11px] font-bold text-slate-950 hover:bg-sky-400 disabled:bg-slate-800 disabled:text-slate-500 disabled:cursor-not-allowed transition-colors"
                                  >
                                    {isActive ? '진행 중' : '연구 시작'}
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
