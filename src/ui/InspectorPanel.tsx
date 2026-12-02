import {
  ArrowUpCircle,
  DoorOpen,
  Flame,
  Droplets,
  Moon,
  Trash2,
  Wrench,
  X,
  Zap,
  Thermometer,
  ShieldCheck,
} from 'lucide-react';
import {
  POWER_FACILITY_BY_ID,
  RACK_CATALOG_BY_ID,
  TECH_TREE_BY_ID,
} from '@/core/catalog';
import type { AutonomyLevel } from '@/core/types';
import {
  TIER_LABELS,
  formatPowerKw,
  formatUptimePct,
  formatUsd,
  lookupCatalogNameKo,
} from './format';
import { useGameStore } from './store';

export function InspectorPanel() {
  const state = useGameStore((s) => s.state);
  useGameStore((s) => s.revision);
  const selectedTarget = useGameStore((s) => s.selectedTarget);
  const setSelectedTarget = useGameStore((s) => s.setSelectedTarget);
  const cameraScale = useGameStore((s) => s.cameraScale);
  const activeHallId = useGameStore((s) => s.activeHallId);
  const enterHall = useGameStore((s) => s.enterHall);
  const dispatch = useGameStore((s) => s.dispatch);

  // If in Hall view with no specific entity selected, show a sleek Hall Summary & Lights-Out card
  if (!selectedTarget) {
    if (cameraScale === 'hall' && activeHallId && state.halls[activeHallId]) {
      const hall = state.halls[activeHallId];
      return (
        <section className="pointer-events-auto fixed bottom-[62px] right-3 z-20 w-76 sg-panel rounded-lg p-3 space-y-2.5 text-xs">
          <div className="flex items-center justify-between border-b border-slate-800 pb-2">
            <div>
              <div className="font-mono text-[10px] text-cyan-400 uppercase">DATA HALL TELEMETRY</div>
              <h3 className="text-sm font-bold text-white">{hall.name}</h3>
            </div>
            <span className="rounded bg-cyan-500/15 border border-cyan-500/40 px-1.5 py-0.5 font-mono text-[10px] text-cyan-300">
              {TIER_LABELS[hall.hallTier]}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2 font-mono text-[11px]">
            <div className="rounded bg-slate-900/80 border border-slate-800 p-1.5">
              <div className="text-[10px] text-slate-400">평균 / 최고 온도</div>
              <div
                className={`font-semibold ${
                  hall.maxTemp > 35 ? 'text-rose-400' : hall.maxTemp > 27 ? 'text-amber-300' : 'text-emerald-300'
                }`}
              >
                {hall.avgTemp.toFixed(1)}°C / {hall.maxTemp.toFixed(1)}°C
              </div>
            </div>
            <div className="rounded bg-slate-900/80 border border-slate-800 p-1.5">
              <div className="text-[10px] text-slate-400">IT 부하 / PUE</div>
              <div className="font-semibold text-amber-300">
                {formatPowerKw(hall.itLoadKw)} · {hall.pue.toFixed(2)}
              </div>
            </div>
            <div className="rounded bg-slate-900/80 border border-slate-800 p-1.5">
              <div className="text-[10px] text-slate-400">DCIM 센서 커버리지</div>
              <div className="font-semibold text-sky-300">{Math.round(hall.sensorCoveragePct)}%</div>
            </div>
            <div className="rounded bg-slate-900/80 border border-slate-800 p-1.5">
              <div className="text-[10px] text-slate-400">로봇 커버리지 / 자율화</div>
              <div className="font-semibold text-violet-300">
                {Math.round(hall.robotCoveragePct)}% / {Math.round(hall.autonomyPct)}%
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() =>
              dispatch(
                {
                  type: 'TOGGLE_LIGHTS_OUT',
                  hallId: hall.hallId,
                  enabled: !hall.isSealedLightsOut,
                },
                hall.isSealedLightsOut
                  ? `${hall.name} Lights-Out 밀폐 해제`
                  : `${hall.name} Lights-Out 질소 밀폐 가동!`,
              )
            }
            className={`flex w-full items-center justify-center gap-1.5 rounded border px-2.5 py-1.5 font-medium transition-colors ${
              hall.isSealedLightsOut
                ? 'border-violet-400/70 bg-violet-500/20 text-violet-200 hover:bg-violet-500/30'
                : 'border-slate-700 bg-slate-900/80 text-slate-200 hover:border-violet-400/60 hover:text-white'
            }`}
          >
            <Moon className="h-3.5 w-3.5" />
            <span>
              {hall.isSealedLightsOut ? 'Lights-Out 밀폐 가동 중 (해제)' : 'Lights-Out 무인 밀폐 전환'}
            </span>
          </button>
        </section>
      );
    }
    return null;
  }

  // Case 1: Campus Building Inspector
  if (selectedTarget.scale === 'campus') {
    const bldg = state.buildings.find((b) => b.id === selectedTarget.entityId);
    if (!bldg) return null;

    const linkedHall = bldg.linkedHallId ? state.halls[bldg.linkedHallId] : null;
    const powerSpec = POWER_FACILITY_BY_ID[bldg.catalogId];
    const nextAutonomy = (bldg.autonomyLevel < 4 ? bldg.autonomyLevel + 1 : null) as AutonomyLevel | null;
    const nextAutoCost = nextAutonomy
      ? 120_000 * nextAutonomy * (bldg.ratedKw >= 5_000 ? 2 : 1)
      : 0;
    const nextAutoTechId =
      nextAutonomy === 2
        ? 'tech_a2_dcim_scada'
        : nextAutonomy === 3
          ? 'tech_a3_ai_ops'
          : nextAutonomy === 4
            ? 'tech_a4_robotics'
            : null;
    const hasNextAutoTech = !nextAutoTechId || state.research.unlockedTechIds.includes(nextAutoTechId);

    return (
      <section className="pointer-events-auto fixed bottom-[62px] right-3 z-20 w-80 sg-panel rounded-lg p-3 space-y-2.5 text-xs">
        <div className="flex items-start justify-between gap-2 border-b border-slate-800 pb-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 font-mono text-[10px] text-cyan-400">
              <span>CAMPUS FACILITY</span>
              <span className="rounded bg-slate-800 px-1 text-slate-300">Bus {bldg.busGroup}</span>
              <span className="rounded bg-violet-500/20 px-1 text-violet-300">
                Lv.{bldg.autonomyLevel}
              </span>
            </div>
            <h3 className="text-sm font-bold text-white truncate">{bldg.name}</h3>
            <div className="text-[10px] text-slate-400">{lookupCatalogNameKo(bldg.catalogId)}</div>
          </div>
          <button
            type="button"
            onClick={() => setSelectedTarget(null)}
            className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Status Warnings */}
        {(bldg.constructionRemainingDays > 0 || bldg.isOnFire || bldg.isTripped || bldg.isOffline) && (
          <div className="flex flex-wrap gap-1.5">
            {bldg.constructionRemainingDays > 0 && (
              <span className="rounded bg-amber-500/20 border border-amber-500/50 px-2 py-0.5 font-mono text-[10px] text-amber-300">
                건설 중 · 잔여 {bldg.constructionRemainingDays}일
              </span>
            )}
            {bldg.isOnFire && (
              <span className="flex items-center gap-1 rounded bg-rose-500/25 border border-rose-500 px-2 py-0.5 text-[10px] text-rose-200">
                <Flame className="h-3 w-3" /> 화재 발생
              </span>
            )}
            {(bldg.isTripped || bldg.isOffline) && (
              <span className="rounded bg-rose-500/20 border border-rose-500/60 px-2 py-0.5 text-[10px] text-rose-300">
                {bldg.isTripped ? '차단기 트립' : '오프라인'}
              </span>
            )}
          </div>
        )}

        {/* Health Bar */}
        <div className="space-y-1">
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-slate-400">설비 건강도</span>
            <span className="font-mono font-semibold text-slate-200">{Math.round(bldg.health)}%</span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
            <div
              className={`h-full transition-all ${
                bldg.health > 60 ? 'bg-emerald-400' : bldg.health > 30 ? 'bg-amber-400' : 'bg-rose-500'
              }`}
              style={{ width: `${Math.max(0, Math.min(100, bldg.health))}%` }}
            />
          </div>
        </div>

        {/* Telemetry Grid */}
        <div className="grid grid-cols-2 gap-1.5 font-mono text-[11px]">
          <div className="rounded bg-slate-900/80 border border-slate-800 p-1.5">
            <div className="text-[10px] text-slate-400">부하 / 정격</div>
            <div className="font-semibold text-cyan-300">
              {formatPowerKw(bldg.currentLoadKw)} / {formatPowerKw(bldg.ratedKw)}
            </div>
          </div>
          <div className="rounded bg-slate-900/80 border border-slate-800 p-1.5">
            <div className="text-[10px] text-slate-400">소음 / 가동일</div>
            <div className="font-semibold text-slate-200">
              {bldg.noiseDb}dB · {Math.floor(bldg.ageDays)}일
            </div>
          </div>
          {bldg.storageMwh && bldg.storageMwh > 0 && (
            <div className="col-span-2 rounded bg-slate-900/80 border border-slate-800 p-1.5 flex items-center justify-between">
              <span className="text-[10px] text-slate-400">배터리 잔량 (SoC)</span>
              <span className="font-semibold text-emerald-300">
                {(bldg.currentSocMwh ?? 0).toFixed(2)} / {bldg.storageMwh.toFixed(2)} MWh
              </span>
            </div>
          )}
          {bldg.fuelCapacity > 0 && (
            <div className="col-span-2 rounded bg-slate-900/80 border border-slate-800 p-1.5 flex items-center justify-between">
              <span className="text-[10px] text-slate-400">디젤 연료 탱크</span>
              <span className="font-semibold text-amber-300">
                {Math.round((bldg.fuelStock / bldg.fuelCapacity) * 100)}%
              </span>
            </div>
          )}
          {linkedHall && (
            <div className="col-span-2 rounded bg-slate-900/80 border border-slate-800 p-1.5 flex items-center justify-between">
              <span className="text-[10px] text-slate-400">내부 홀 상태</span>
              <span className="font-semibold text-emerald-300">
                {formatPowerKw(linkedHall.itLoadKw)} · PUE {linkedHall.pue.toFixed(2)} · {linkedHall.avgTemp.toFixed(1)}°C
              </span>
            </div>
          )}
        </div>

        {/* Action Buttons */}
        <div className="space-y-1.5 pt-1">
          {linkedHall && (
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => enterHall(linkedHall.hallId)}
                className="flex items-center justify-center gap-1 rounded border border-cyan-500/60 bg-cyan-500/20 px-2 py-1.5 font-medium text-cyan-200 hover:bg-cyan-500/30 transition-colors"
              >
                <DoorOpen className="h-3.5 w-3.5" />
                <span>내부 진입</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  dispatch(
                    {
                      type: 'TOGGLE_LIGHTS_OUT',
                      hallId: linkedHall.hallId,
                      enabled: !linkedHall.isSealedLightsOut,
                    },
                    linkedHall.isSealedLightsOut ? 'Lights-Out 해제' : 'Lights-Out 활성화',
                  )
                }
                className={`flex items-center justify-center gap-1 rounded border px-2 py-1.5 font-medium transition-colors ${
                  linkedHall.isSealedLightsOut
                    ? 'border-violet-400 bg-violet-500/25 text-violet-200'
                    : 'border-slate-700 bg-slate-900 text-slate-300 hover:border-violet-400/60'
                }`}
              >
                <Moon className="h-3.5 w-3.5" />
                <span>{linkedHall.isSealedLightsOut ? '밀폐 해제' : 'Lights-Out'}</span>
              </button>
            </div>
          )}

          {nextAutonomy && powerSpec && (
            <button
              type="button"
              disabled={!hasNextAutoTech || bldg.constructionRemainingDays > 0}
              onClick={() =>
                dispatch(
                  {
                    type: 'UPGRADE_BUILDING_AUTONOMY',
                    buildingId: bldg.id,
                    targetLevel: nextAutonomy,
                  },
                  `${bldg.name} 자율화 Lv.${nextAutonomy} 업그레이드 완료!`,
                )
              }
              className="flex w-full items-center justify-between rounded border border-violet-500/50 bg-violet-500/15 px-2.5 py-1.5 text-violet-200 hover:bg-violet-500/25 disabled:opacity-45 disabled:cursor-not-allowed transition-colors"
              title={
                !hasNextAutoTech && nextAutoTechId
                  ? `필요 기술: ${TECH_TREE_BY_ID[nextAutoTechId]?.nameKo}`
                  : undefined
              }
            >
              <span className="flex items-center gap-1.5 font-medium">
                <ArrowUpCircle className="h-3.5 w-3.5" />
                <span>자율화 Lv.{nextAutonomy} 업그레이드</span>
              </span>
              <span className="font-mono text-[10px]">
                {hasNextAutoTech ? formatUsd(nextAutoCost) : '기술 필요'}
              </span>
            </button>
          )}

          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() =>
                dispatch(
                  {
                    type: 'REPAIR_ENTITY_NOW',
                    scale: 'campus',
                    entityId: bldg.id,
                  },
                  `${bldg.name} 긴급 정비 완료`,
                )
              }
              className="flex items-center justify-center gap-1 rounded border border-emerald-500/50 bg-emerald-500/15 px-2 py-1.5 text-emerald-200 hover:bg-emerald-500/25 transition-colors"
            >
              <Wrench className="h-3.5 w-3.5" />
              <span>긴급수리 ($15k)</span>
            </button>
            <button
              type="button"
              onClick={() => {
                const res = dispatch(
                  { type: 'DEMOLISH_CAMPUS_BUILDING', buildingId: bldg.id },
                  `${bldg.name} 철거 완료 (잔존가치 환급)`,
                );
                if (res.ok) setSelectedTarget(null);
              }}
              className="flex items-center justify-center gap-1 rounded border border-rose-500/50 bg-rose-500/15 px-2 py-1.5 text-rose-200 hover:bg-rose-500/25 transition-colors"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>철거</span>
            </button>
          </div>
        </div>
      </section>
    );
  }

  // Case 2: Hall Tile Entity Inspector
  const hallId = selectedTarget.hallId ?? activeHallId;
  const hall = hallId ? state.halls[hallId] : null;
  const tile = hall?.tiles.find((t) => t.id === selectedTarget.entityId);
  if (!hall || !tile) return null;

  const contract = tile.contractId
    ? state.contracts.find((c) => c.id === tile.contractId)
    : null;
  const rackSpec = tile.kind === 'rack' ? RACK_CATALOG_BY_ID[tile.catalogId] : null;

  return (
    <section className="pointer-events-auto fixed bottom-[62px] right-3 z-20 w-80 sg-panel rounded-lg p-3 space-y-2.5 text-xs">
      <div className="flex items-start justify-between gap-2 border-b border-slate-800 pb-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 font-mono text-[10px] text-cyan-400">
            <span>{hall.name}</span>
            <span>
              ({tile.x}, {tile.y})
            </span>
            <span className="rounded bg-slate-800 px-1 text-slate-300">Bus {tile.busGroup}</span>
          </div>
          <h3 className="text-sm font-bold text-white truncate">
            {lookupCatalogNameKo(tile.catalogId)}
          </h3>
        </div>
        <button
          type="button"
          onClick={() => setSelectedTarget(null)}
          className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Incident flags */}
      {(tile.isOnFire || tile.hasLeak || tile.isOffline || tile.throttledRatio > 0) && (
        <div className="flex flex-wrap gap-1.5">
          {tile.isOnFire && (
            <span className="flex items-center gap-1 rounded bg-rose-500/25 border border-rose-500 px-2 py-0.5 text-[10px] text-rose-200">
              <Flame className="h-3 w-3" /> 화재
            </span>
          )}
          {tile.hasLeak && (
            <span className="flex items-center gap-1 rounded bg-sky-500/25 border border-sky-400 px-2 py-0.5 text-[10px] text-sky-200">
              <Droplets className="h-3 w-3" /> 냉각수 누수
            </span>
          )}
          {tile.isOffline && (
            <span className="rounded bg-rose-500/20 border border-rose-500/60 px-2 py-0.5 text-[10px] text-rose-300">
              오프라인 (정지)
            </span>
          )}
          {tile.throttledRatio > 0 && !tile.isOffline && (
            <span className="rounded bg-amber-500/20 border border-amber-500/60 px-2 py-0.5 font-mono text-[10px] text-amber-300">
              열 쓰로틀링 -{Math.round(tile.throttledRatio * 100)}%
            </span>
          )}
        </div>
      )}

      {/* Health Bar */}
      <div className="space-y-1">
        <div className="flex items-center justify-between text-[11px]">
          <span className="text-slate-400">설비 건강도</span>
          <span className="font-mono font-semibold text-slate-200">{Math.round(tile.health)}%</span>
        </div>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
          <div
            className={`h-full transition-all ${
              tile.health > 60 ? 'bg-emerald-400' : tile.health > 30 ? 'bg-amber-400' : 'bg-rose-500'
            }`}
            style={{ width: `${Math.max(0, Math.min(100, tile.health))}%` }}
          />
        </div>
      </div>

      {/* Telemetry */}
      <div className="grid grid-cols-2 gap-1.5 font-mono text-[11px]">
        <div className="rounded bg-slate-900/80 border border-slate-800 p-1.5">
          <div className="flex items-center gap-1 text-[10px] text-slate-400">
            <Thermometer className="h-3 w-3" /> 실시간 온도
          </div>
          <div
            className={`font-semibold ${
              tile.tempC > 40 ? 'text-rose-400' : tile.tempC > 30 ? 'text-amber-300' : 'text-emerald-300'
            }`}
          >
            {tile.tempC.toFixed(1)}°C
            {rackSpec && <span className="text-[10px] text-slate-500"> / {rackSpec.maxSafeTempC}°</span>}
          </div>
        </div>
        <div className="rounded bg-slate-900/80 border border-slate-800 p-1.5">
          <div className="flex items-center gap-1 text-[10px] text-slate-400">
            <Zap className="h-3 w-3" /> 부하 / 정격
          </div>
          <div className="font-semibold text-cyan-300">
            {tile.currentLoadKw.toFixed(1)} / {tile.ratedKw} kW
          </div>
        </div>
      </div>

      {/* Bus A/B & Coolant connectivity */}
      <div className="flex items-center gap-1.5 font-mono text-[10px]">
        <span
          className={`flex-1 rounded border px-1.5 py-1 text-center ${
            tile.busAConnected
              ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-300'
              : 'border-slate-800 bg-slate-900/60 text-slate-500'
          }`}
        >
          Bus A {tile.busAConnected ? 'ON' : 'OFF'}
        </span>
        <span
          className={`flex-1 rounded border px-1.5 py-1 text-center ${
            tile.busBConnected
              ? 'border-orange-500/60 bg-orange-500/15 text-orange-300'
              : 'border-slate-800 bg-slate-900/60 text-slate-500'
          }`}
        >
          Bus B {tile.busBConnected ? 'ON' : 'OFF'}
        </span>
        <span
          className={`flex-1 rounded border px-1.5 py-1 text-center ${
            tile.coolantConnected
              ? 'border-sky-500/60 bg-sky-500/15 text-sky-300'
              : 'border-slate-800 bg-slate-900/60 text-slate-500'
          }`}
        >
          수냉 {tile.coolantConnected ? '연결' : '미연결'}
        </span>
      </div>

      {/* Connected Contract */}
      {contract && (
        <div className="rounded border border-emerald-500/40 bg-emerald-950/25 p-2 space-y-0.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="flex items-center gap-1 font-semibold text-emerald-300">
              <ShieldCheck className="h-3.5 w-3.5" />
              {contract.clientName}
            </span>
            <span className="font-mono text-[10px] text-emerald-200">
              {formatUsd(contract.monthlyRevenueUsd)}/월
            </span>
          </div>
          <div className="flex items-center justify-between font-mono text-[10px] text-slate-400">
            <span>SLA {formatUptimePct(contract.currentMonthUptime)}</span>
            <span>잔여 {contract.remainingMonths}개월</span>
          </div>
        </div>
      )}

      {/* Actions */}
      <div className="grid grid-cols-2 gap-1.5 pt-1">
        <button
          type="button"
          onClick={() =>
            dispatch(
              {
                type: 'REPAIR_ENTITY_NOW',
                scale: 'hall',
                hallId: hall.hallId,
                entityId: tile.id,
              },
              '설비 긴급 정비 완료',
            )
          }
          className="flex items-center justify-center gap-1 rounded border border-emerald-500/50 bg-emerald-500/15 px-2 py-1.5 text-emerald-200 hover:bg-emerald-500/25 transition-colors"
        >
          <Wrench className="h-3.5 w-3.5" />
          <span>긴급수리 ($15k)</span>
        </button>
        <button
          type="button"
          onClick={() => {
            const res = dispatch(
              {
                type: 'DEMOLISH_HALL_ENTITY',
                hallId: hall.hallId,
                entityId: tile.id,
              },
              '홀 설비 철거 완료',
            );
            if (res.ok) setSelectedTarget(null);
          }}
          className="flex items-center justify-center gap-1 rounded border border-rose-500/50 bg-rose-500/15 px-2 py-1.5 text-rose-200 hover:bg-rose-500/25 transition-colors"
        >
          <Trash2 className="h-3.5 w-3.5" />
          <span>철거</span>
        </button>
      </div>
    </section>
  );
}
