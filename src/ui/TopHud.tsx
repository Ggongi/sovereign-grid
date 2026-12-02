import {
  BookOpen,
  Calendar,
  Cpu,
  FolderOpen,
  Globe2,
  Leaf,
  Pause,
  Play,
  FastForward,
  Save,
  Bot,
  Zap,
  Plug,
  DollarSign,
  AlertTriangle,
} from 'lucide-react';
import type { SimSpeed } from '@/core/types';
import {
  ERA_LABELS,
  TIER_LABELS,
  formatGameDateTime,
  formatPowerKw,
  formatUsd,
  formatUsdSigned,
  getWeatherSummary,
} from './format';
import { useGameStore } from './store';

const SPEEDS: { value: SimSpeed; label: string; title: string }[] = [
  { value: 1, label: '1h', title: '1시간/초 (단축키 1)' },
  { value: 4, label: '4h', title: '4시간/초 (단축키 2)' },
  { value: 12, label: '12h', title: '12시간/초 (단축키 3)' },
  { value: 24, label: '1d', title: '1일/초 (단축키 4)' },
];

export function TopHud() {
  const state = useGameStore((s) => s.state);
  useGameStore((s) => s.revision);
  const dispatch = useGameStore((s) => s.dispatch);
  const saveGame = useGameStore((s) => s.saveGame);
  const loadGame = useGameStore((s) => s.loadGame);
  const hasSavedGame = useGameStore((s) => s.hasSavedGame);
  const setActiveModal = useGameStore((s) => s.setActiveModal);
  const openTutorial = useGameStore((s) => s.openTutorial);
  const tutorialOpen = useGameStore((s) => s.tutorialOpen);

  const era = ERA_LABELS[state.research.currentEra];
  const weather = getWeatherSummary(state.weather);
  const netHourly = state.finance.netProfitPerHourUsd;
  const spot = state.powerMarket.currentSpotPricePerKwh;
  const isBlackout = state.powerMarket.gridBlackoutRemainingTicks > 0;
  const isDrActive = Boolean(state.powerMarket.activeDREvent?.active);

  const handlePauseToggle = () => {
    dispatch({ type: 'SET_PAUSED', paused: !state.paused });
  };

  const handleSpeed = (speed: SimSpeed) => {
    dispatch({ type: 'SET_SPEED', speed });
  };

  return (
    <header className="pointer-events-auto fixed top-0 left-0 right-0 z-30 border-b border-slate-700/70 bg-slate-950/92 backdrop-blur-md shadow-lg">
      {/* Row 1: Strictly single-line at 1280px+ (h-8 = 32px) */}
      <div className="flex h-8 flex-nowrap items-center justify-between gap-2 overflow-x-auto border-b border-slate-800/80 px-2.5 text-[11px] whitespace-nowrap">
        {/* Left: Brand + Site + Era */}
        <div className="flex items-center gap-1.5 shrink-0">
          <span className="font-mono text-[11px] font-bold tracking-wider text-cyan-400">
            SOVEREIGN GRID
          </span>
          <span className="text-slate-600">|</span>
          <span className="font-medium text-slate-200">{state.site.nameKo}</span>
          <span
            className={`rounded border px-1.5 py-0.2 font-mono text-[10px] font-semibold ${era.colorClass}`}
            title={`${era.badge} · ${era.nameKo}`}
          >
            {era.badge}
            <span className="hidden 2xl:inline"> · {era.nameKo}</span>
          </span>
        </div>

        {/* Center Metrics Row 1 */}
        <div className="flex flex-nowrap items-center gap-1.5 font-mono shrink-0">
          {/* Cash & Hourly Profit (click to open Cashflow Desk) */}
          <button
            type="button"
            onClick={() => setActiveModal('cashflow')}
            className="flex items-center gap-1 rounded bg-slate-900/85 border border-slate-700/60 px-1.5 py-0.5 hover:border-emerald-400/70 transition-colors"
            title={`클릭하여 캐시플로우 열기 | 신용등급 ${state.finance.creditRating} | 순자산 ${formatUsd(state.finance.netWorthUsd)}`}
          >
            <DollarSign className="h-3 w-3 text-emerald-400 shrink-0" />
            <span
              className={`font-semibold tabular-nums ${
                state.finance.cashUsd < 0 ? 'text-rose-400' : 'text-slate-100'
              }`}
            >
              {formatUsd(state.finance.cashUsd)}
            </span>
            <span
              className={`text-[10px] tabular-nums ${
                netHourly >= 0 ? 'text-emerald-400' : 'text-rose-400'
              }`}
            >
              ({formatUsdSigned(netHourly)}/h)
            </span>
          </button>

          {/* IT MW | PUE | WUE | Tier */}
          <div className="flex items-center gap-1 rounded bg-slate-900/85 border border-slate-700/60 px-1.5 py-0.5">
            <Zap className="h-3 w-3 text-amber-400 shrink-0" />
            <span className="text-slate-400">IT</span>
            <span className="font-semibold text-amber-300 tabular-nums">
              {formatPowerKw(state.totalItKw)}
            </span>
            <span className="text-slate-600">|</span>
            <span className="text-slate-400">PUE</span>
            <span
              className={`font-semibold tabular-nums ${
                state.powerDag.campusPue <= 1.15
                  ? 'text-emerald-400'
                  : state.powerDag.campusPue <= 1.45
                    ? 'text-amber-300'
                    : 'text-rose-400'
              }`}
            >
              {state.powerDag.campusPue.toFixed(2)}
            </span>
            <span className="text-slate-600">|</span>
            <span className="text-slate-400">WUE</span>
            <span className="font-semibold text-sky-300 tabular-nums">
              {state.campusWue.toFixed(2)}
            </span>
            <span className="text-slate-600">|</span>
            <span className="rounded bg-cyan-500/15 px-1 text-[10px] font-semibold text-cyan-300">
              {TIER_LABELS[state.powerDag.effectiveCampusTier]}
            </span>
          </div>

          {/* Grid Import / Self-Sufficiency / Spot Price */}
          <button
            type="button"
            onClick={() => setActiveModal('power')}
            className={`flex items-center gap-1 rounded border px-1.5 py-0.5 transition-colors hover:border-cyan-400/70 ${
              isBlackout
                ? 'bg-rose-950/80 border-rose-500/80 text-rose-200 animate-pulse'
                : isDrActive
                  ? 'bg-amber-950/70 border-amber-400/80 text-amber-200'
                  : 'bg-slate-900/85 border-slate-700/60 text-slate-200'
            }`}
            title="클릭하여 전력시장·DR 데스크 열기"
          >
            {isBlackout ? (
              <AlertTriangle className="h-3 w-3 text-rose-400 shrink-0" />
            ) : (
              <Plug className="h-3 w-3 text-cyan-400 shrink-0" />
            )}
            <span className="text-slate-400">수전</span>
            <span className="font-semibold tabular-nums">
              {isBlackout ? '정전!' : formatPowerKw(state.powerMarket.gridImportKw)}
            </span>
            <span className="text-slate-600">/</span>
            <span className="text-slate-400">자급</span>
            <span className="font-semibold text-emerald-300 tabular-nums">
              {Math.round(state.powerMarket.selfSufficiencyPct)}%
            </span>
            <span className="text-slate-600">|</span>
            <span
              className={`font-semibold tabular-nums ${
                spot < 0
                  ? 'text-emerald-400'
                  : spot >= 0.25
                    ? 'text-rose-400'
                    : 'text-cyan-300'
              }`}
            >
              ${spot.toFixed(3)}/kWh
            </span>
            {isDrActive && (
              <span className="ml-0.5 rounded bg-amber-500 px-1 text-[10px] font-bold text-slate-950">
                DR
              </span>
            )}
          </button>
        </div>

        {/* Right: Save / Load / New Site */}
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={saveGame}
            className="flex items-center gap-1 rounded border border-slate-700/70 bg-slate-900/80 px-1.5 py-0.5 text-[11px] text-slate-300 hover:border-cyan-500/60 hover:text-white transition-colors"
            title="로컬 저장소에 게임 저장"
          >
            <Save className="h-3 w-3" />
            <span>저장</span>
          </button>
          <button
            type="button"
            onClick={loadGame}
            disabled={!hasSavedGame}
            className="flex items-center gap-1 rounded border border-slate-700/70 bg-slate-900/80 px-1.5 py-0.5 text-[11px] text-slate-300 hover:border-cyan-500/60 hover:text-white disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            title="저장된 게임 불러오기"
          >
            <FolderOpen className="h-3 w-3" />
            <span>불러오기</span>
          </button>
          <button
            type="button"
            onClick={() => openTutorial(false)}
            className={`flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] font-medium transition-colors ${
              tutorialOpen
                ? 'border-cyan-400/70 bg-cyan-500/20 text-cyan-200'
                : 'border-slate-700/70 bg-slate-900/80 text-slate-300 hover:border-cyan-500/60 hover:text-white'
            }`}
            title="운영 튜토리얼 가이드 열기"
          >
            <BookOpen className="h-3 w-3 text-cyan-400" />
            <span>튜토리얼</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveModal('site_select')}
            className="flex items-center gap-1 rounded border border-cyan-500/40 bg-cyan-500/10 px-1.5 py-0.5 text-[11px] font-medium text-cyan-300 hover:bg-cyan-500/20 hover:text-white transition-colors"
            title="새 캠퍼스 시작 / 4대 입지 비교"
          >
            <Globe2 className="h-3 w-3" />
            <span>새 입지</span>
          </button>
        </div>
      </div>

      {/* Row 2: Strictly single-line at 1280px+ (h-8 = 32px) */}
      <div className="flex h-8 flex-nowrap items-center justify-between gap-2 overflow-x-auto px-2.5 text-[11px] whitespace-nowrap">
        <div className="flex flex-nowrap items-center gap-1.5 font-mono shrink-0">
          {/* Autonomy % (DC vs Power) */}
          <button
            type="button"
            onClick={() => setActiveModal('staff')}
            className="flex items-center gap-1 rounded bg-slate-900/80 border border-slate-700/60 px-1.5 py-0.5 hover:border-violet-400/60 transition-colors"
          >
            <Bot className="h-3 w-3 text-violet-400 shrink-0" />
            <span className="text-slate-400">자율화</span>
            <span className="font-semibold text-violet-300 tabular-nums">
              {Math.round(state.overallAutonomyPct)}%
            </span>
            <span className="text-[10px] text-slate-400 tabular-nums">
              (DC {Math.round(state.dcAutonomyPct)}% / 발전 {Math.round(state.powerAutonomyPct)}%)
            </span>
          </button>

          {/* Community Trust & Carbon */}
          <button
            type="button"
            onClick={() => setActiveModal('regulation')}
            className="flex items-center gap-1 rounded bg-slate-900/80 border border-slate-700/60 px-1.5 py-0.5 hover:border-emerald-400/60 transition-colors"
          >
            <Leaf className="h-3 w-3 text-emerald-400 shrink-0" />
            <span className="text-slate-400">신뢰도</span>
            <span
              className={`font-semibold tabular-nums ${
                state.regulation.communityTrust >= 80
                  ? 'text-emerald-400'
                  : state.regulation.communityTrust >= 50
                    ? 'text-amber-300'
                    : 'text-rose-400'
              }`}
            >
              {Math.round(state.regulation.communityTrust)}
            </span>
            <span className="text-slate-600">|</span>
            <span className="text-slate-400">탄소</span>
            <span className="font-semibold text-slate-200 tabular-nums">
              {state.regulation.cumulativeCarbonTons.toFixed(1)}t
            </span>
            <span className="text-slate-600">|</span>
            <span className="text-slate-400">소음</span>
            <span
              className={`font-semibold tabular-nums ${
                state.regulation.noiseBoundaryDb > state.site.noiseLimitNightDb
                  ? 'text-rose-400'
                  : 'text-slate-300'
              }`}
            >
              {state.regulation.noiseBoundaryDb.toFixed(0)}dB
            </span>
          </button>

          {/* Active Research mini-pill */}
          {state.research.activeTechId && (
            <button
              type="button"
              onClick={() => setActiveModal('tech')}
              className="hidden 2xl:flex items-center gap-1 rounded bg-sky-500/10 border border-sky-500/40 px-1.5 py-0.5 text-[10px] text-sky-300 hover:bg-sky-500/20"
            >
              <Cpu className="h-3 w-3" />
              <span>연구 진행 중 (+{state.research.researchPointsPerDay} RP/일)</span>
            </button>
          )}
        </div>

        {/* Right: Date/Time/Weather + Speed Controls */}
        <div className="flex flex-nowrap items-center gap-1.5 font-mono shrink-0">
          <div className="flex items-center gap-1.5 rounded bg-slate-900/80 border border-slate-700/60 px-2 py-0.5">
            <Calendar className="h-3.5 w-3.5 text-slate-400" />
            <span className="font-semibold text-slate-100 tabular-nums">
              {formatGameDateTime(state)}
            </span>
            <span className="text-slate-600">|</span>
            <span className={`flex items-center gap-1 ${weather.accent}`}>
              <span>{weather.icon}</span>
              <span className="tabular-nums">{state.weather.dryBulbC.toFixed(1)}°C</span>
              <span className="text-[10px] text-slate-400">
                (습구 {state.weather.wetBulbC.toFixed(0)}°C)
              </span>
            </span>
          </div>

          {/* Speed Buttons */}
          <div className="flex items-center rounded bg-slate-900/90 border border-slate-700/70 p-0.5">
            <button
              type="button"
              onClick={handlePauseToggle}
              className={`flex items-center justify-center rounded px-1.5 py-0.5 transition-colors ${
                state.paused || state.speed === 0
                  ? 'bg-amber-500 text-slate-950 font-bold'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
              title="일시정지 / 재개 (Space)"
            >
              <Pause className="h-3.5 w-3.5" />
            </button>
            {SPEEDS.map((sp) => {
              const active = !state.paused && state.speed === sp.value;
              return (
                <button
                  key={sp.value}
                  type="button"
                  onClick={() => handleSpeed(sp.value)}
                  className={`flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[11px] font-semibold transition-colors ${
                    active
                      ? 'bg-cyan-500 text-slate-950'
                      : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`}
                  title={sp.title}
                >
                  {sp.value === 1 ? (
                    <Play className="h-3 w-3" />
                  ) : sp.value === 24 ? (
                    <FastForward className="h-3 w-3" />
                  ) : null}
                  <span>{sp.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </header>
  );
}
