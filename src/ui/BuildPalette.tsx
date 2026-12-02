import { useState } from 'react';
import {
  Building2,
  Cpu,
  Expand,
  Flame,
  HelpCircle,
  Lock,
  RotateCw,
  Shield,
  Snowflake,
  Wind,
  X,
  Zap,
} from 'lucide-react';
import {
  CAMPUS_SUPPORT_CATALOG,
  EXTERNAL_COOLING_CATALOG,
  HALL_INFRA_CATALOG,
  INTERNAL_COOLING_CATALOG,
  POWER_FACILITY_CATALOG,
  RACK_CATALOG,
  TECH_TREE_BY_ID,
} from '@/core/catalog';
import type { BusGroup, EraId, HallTileKind } from '@/core/types';
import { ERA_LABELS, formatPowerKw, formatUsd } from './format';
import { useGameStore } from './store';

type CampusTab = 'halls' | 'power' | 'cooling' | 'support';
type HallTab = 'racks' | 'cooling' | 'infra';

interface PaletteCardItem {
  id: string;
  era: EraId;
  nameKo: string;
  subtitle: string;
  capexUsd: number;
  monthlyOpexUsd: number;
  width: number;
  height: number;
  specBadge: string;
  lockedReason: string | null;
  kind?: HallTileKind;
  defaultBus: BusGroup;
}

export function BuildPalette() {
  const state = useGameStore((s) => s.state);
  useGameStore((s) => s.revision);
  const buildDrawerOpen = useGameStore((s) => s.buildDrawerOpen);
  const setBuildDrawerOpen = useGameStore((s) => s.setBuildDrawerOpen);
  const cameraScale = useGameStore((s) => s.cameraScale);
  const placementGhost = useGameStore((s) => s.placementGhost);
  const setPlacementGhost = useGameStore((s) => s.setPlacementGhost);
  const rotatePlacementGhost = useGameStore((s) => s.rotatePlacementGhost);
  const setPlacementBusGroup = useGameStore((s) => s.setPlacementBusGroup);
  const dispatch = useGameStore((s) => s.dispatch);

  const [campusTab, setCampusTab] = useState<CampusTab>('halls');
  const [hallTab, setHallTab] = useState<HallTab>('racks');
  const [selectedBus, setSelectedBus] = useState<BusGroup>('A');

  if (!buildDrawerOpen) return null;

  const unlocked = new Set(state.research.unlockedTechIds);
  const hasTech = (techId: string | null) => !techId || unlocked.has(techId);
  const techLockMsg = (techId: string | null) =>
    techId && !unlocked.has(techId)
      ? `필요 기술: ${TECH_TREE_BY_ID[techId]?.nameKo ?? techId}`
      : null;

  const handleBusChange = (bus: BusGroup) => {
    setSelectedBus(bus);
    if (placementGhost) {
      setPlacementBusGroup(bus);
    }
  };

  // Build item lists depending on active scale & tab
  let items: PaletteCardItem[] = [];
  if (cameraScale === 'campus') {
    if (campusTab === 'halls') {
      items = CAMPUS_SUPPORT_CATALOG.filter((c) => c.buildingKind === 'data_hall').map((c) => ({
        id: c.id,
        era: c.era,
        nameKo: c.nameKo,
        subtitle: c.notesKo,
        capexUsd: Math.round(c.capexUsd * state.site.constructionCostMultiplier),
        monthlyOpexUsd: c.monthlyOpexUsd,
        width: c.width,
        height: c.height,
        specBadge: `${c.hallGridWidth ?? 16}×${c.hallGridHeight ?? 16} 홀 · ${c.constructionDays}일`,
        lockedReason: techLockMsg(c.requiresTechId),
        defaultBus: 'SHARED',
      }));
    } else if (campusTab === 'power') {
      items = POWER_FACILITY_CATALOG.map((p) => {
        let lock = techLockMsg(p.requiresTechId);
        if (!lock && p.geothermalOnly && !state.site.geothermalAvailable) {
          lock = '지열 입지 전용 (한랭지/사막)';
        }
        if (!lock && p.requiresSmrLicense && !state.regulation.smrLicensed) {
          lock = 'SMR 3단계 인허가 승인 필요';
        }
        return {
          id: p.id,
          era: p.era,
          nameKo: p.nameKo,
          subtitle: p.notesKo,
          capexUsd: Math.round(p.capexUsd * state.site.constructionCostMultiplier),
          monthlyOpexUsd: p.monthlyOpexUsd,
          width: p.width,
          height: p.height,
          specBadge:
            p.storageMwh > 0
              ? `${formatPowerKw(p.ratedKw)} / ${p.storageMwh}MWh`
              : `${formatPowerKw(p.ratedKw)} · ${p.noiseDb}dB`,
          lockedReason: lock,
          defaultBus: 'A',
        };
      });
    } else if (campusTab === 'cooling') {
      items = EXTERNAL_COOLING_CATALOG.map((c) => {
        let lock = techLockMsg(c.requiresTechId);
        if (!lock && c.coastalOnly && !state.site.seawaterAvailable) {
          lock = '해안 입지 전용';
        }
        return {
          id: c.id,
          era: c.era,
          nameKo: c.nameKo,
          subtitle: c.notesKo,
          capexUsd: Math.round(c.capexUsd * state.site.constructionCostMultiplier),
          monthlyOpexUsd: c.monthlyOpexUsd,
          width: c.width,
          height: c.height,
          specBadge: `방열 ${formatPowerKw(c.heatRejectionKw)} · 물 ${c.waterUseLPerKwh}L`,
          lockedReason: lock,
          defaultBus: 'SHARED',
        };
      });
    } else {
      items = CAMPUS_SUPPORT_CATALOG.filter((c) => c.buildingKind !== 'data_hall').map((c) => ({
        id: c.id,
        era: c.era,
        nameKo: c.nameKo,
        subtitle: c.notesKo,
        capexUsd: Math.round(c.capexUsd * state.site.constructionCostMultiplier),
        monthlyOpexUsd: c.monthlyOpexUsd,
        width: c.width,
        height: c.height,
        specBadge: c.latencyReductionPct
          ? `지연 -${Math.round(c.latencyReductionPct * 100)}% · +${c.bandwidthBonusGbps ?? 0}G`
          : c.researchPointsPerDay
            ? `+${c.researchPointsPerDay} RP/일`
            : c.noiseReductionDb
              ? `소음 -${c.noiseReductionDb}dB`
              : `${c.constructionDays}일 공사`,
        lockedReason: techLockMsg(c.requiresTechId),
        defaultBus: 'SHARED',
      }));
    }
  } else {
    if (hallTab === 'racks') {
      items = RACK_CATALOG.map((r) => {
        const isGpu =
          r.id === 'rack_ai_train_100kw' ||
          r.id === 'rack_ai_infer_50kw' ||
          r.id === 'rack_immersion_200kw';
        const cost = Math.round(r.capexUsd * (isGpu ? state.gpuPriceMultiplier : 1));
        return {
          id: r.id,
          era: r.era,
          nameKo: r.nameKo,
          subtitle: r.notesKo,
          capexUsd: cost,
          monthlyOpexUsd: r.monthlyOpexUsd,
          width: 1,
          height: 1,
          specBadge: `${r.itPowerKw}kW · Tier ${r.requiredTier}+`,
          lockedReason: techLockMsg(r.requiresTechId),
          kind: 'rack',
          defaultBus: 'A',
        };
      });
    } else if (hallTab === 'cooling') {
      items = INTERNAL_COOLING_CATALOG.map((c) => ({
        id: c.id,
        era: c.era,
        nameKo: c.nameKo,
        subtitle: c.notesKo,
        capexUsd: c.capexUsd,
        monthlyOpexUsd: c.monthlyOpexUsd,
        width: c.width,
        height: c.height,
        specBadge:
          c.coolingCapacityKw > 0
            ? `냉각 ${c.coolingCapacityKw}kW · COP ${c.cop}`
            : '열 확산 90% 차단',
        lockedReason: techLockMsg(c.requiresTechId),
        kind: c.kind,
        defaultBus: 'A',
      }));
    } else {
      items = HALL_INFRA_CATALOG.map((inf) => ({
        id: inf.id,
        era: inf.era,
        nameKo: inf.nameKo,
        subtitle: inf.notesKo,
        capexUsd: inf.capexUsd,
        monthlyOpexUsd: inf.monthlyOpexUsd,
        width: inf.width,
        height: inf.height,
        specBadge:
          inf.kind === 'pdu'
            ? `${inf.ratedKw}kW · 반경 ${inf.coverageRadiusTiles}칸`
            : inf.ratedKw > 0
              ? `${inf.ratedKw}kW`
              : `커버리지 반경 ${inf.coverageRadiusTiles}타일`,
        lockedReason: techLockMsg(inf.requiresTechId),
        kind: inf.kind,
        defaultBus: inf.kind === 'pdu' || inf.kind === 'busway' || inf.kind === 'ups' ? 'A' : 'SHARED',
      }));
    }
  }

  const canBuyLand =
    state.campusWidth < state.site.maxGridWidth || state.campusHeight < state.site.maxGridHeight;
  const containmentUnlocked = hasTech('tech_k2_crah_economizer');
  const isContainmentActive = Boolean(placementGhost?.containmentMode);

  return (
    <section className="pointer-events-auto fixed bottom-[112px] left-1/2 z-25 -translate-x-1/2 w-[min(780px,calc(100vw-350px))] sg-panel rounded-xl p-2.5 shadow-2xl space-y-2">
      {/* Header Row: Scale tabs + Bus A/B + Rotate + Special tools */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
        <div className="flex items-center gap-1">
          {cameraScale === 'campus' ? (
            <>
              {(
                [
                  { id: 'halls', label: '데이터홀', icon: Building2 },
                  { id: 'power', label: '발전·전력', icon: Zap },
                  { id: 'cooling', label: '외부 냉각', icon: Snowflake },
                  { id: 'support', label: '캠퍼스 지원', icon: Shield },
                ] as const
              ).map((t) => {
                const Icon = t.icon;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setCampusTab(t.id)}
                    className={`flex items-center gap-1 rounded border px-2.5 py-1 text-xs font-medium transition-colors ${
                      campusTab === t.id
                        ? 'border-cyan-400/70 bg-cyan-500/20 text-cyan-200'
                        : 'border-slate-700/60 bg-slate-900/70 text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span>{t.label}</span>
                  </button>
                );
              })}

              <button
                type="button"
                disabled={!canBuyLand}
                onClick={() =>
                  dispatch(
                    { type: 'BUY_LAND_PARCEL' },
                    `부지 확장 완료 (+${state.site.parcelSize}×${state.site.parcelSize})`,
                  )
                }
                className="ml-1 flex items-center gap-1 rounded border border-emerald-500/50 bg-emerald-500/15 px-2 py-1 text-[11px] font-medium text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-40 transition-colors"
                title={`현재 ${state.campusWidth}×${state.campusHeight} / 최대 ${state.site.maxGridWidth}×${state.site.maxGridHeight}`}
              >
                <Expand className="h-3.5 w-3.5" />
                <span>부지 확장 ({formatUsd(state.site.parcelCostUsd)})</span>
              </button>
            </>
          ) : (
            <>
              {(
                [
                  { id: 'racks', label: '서버 랙', icon: Cpu },
                  { id: 'cooling', label: '내부 냉각', icon: Wind },
                  { id: 'infra', label: '전력·배관·센서', icon: Flame },
                ] as const
              ).map((t) => {
                const Icon = t.icon;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setHallTab(t.id)}
                    className={`flex items-center gap-1 rounded border px-2.5 py-1 text-xs font-medium transition-colors ${
                      hallTab === t.id
                        ? 'border-cyan-400/70 bg-cyan-500/20 text-cyan-200'
                        : 'border-slate-700/60 bg-slate-900/70 text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span>{t.label}</span>
                  </button>
                );
              })}

              {/* Containment Edge Tool */}
              <button
                type="button"
                disabled={!containmentUnlocked}
                onClick={() => {
                  if (isContainmentActive) {
                    setPlacementGhost(null);
                  } else {
                    setPlacementGhost({
                      scale: 'hall',
                      catalogId: 'containment_door',
                      kind: 'containment_door',
                      width: 1,
                      height: 1,
                      busGroup: 'SHARED',
                      rotation: 0,
                      containmentMode: true,
                    });
                  }
                }}
                className={`ml-1 flex items-center gap-1 rounded border px-2 py-1 text-[11px] font-medium transition-colors disabled:opacity-40 ${
                  isContainmentActive
                    ? 'border-amber-400 bg-amber-500/25 text-amber-200'
                    : 'border-slate-700 bg-slate-900 text-slate-300 hover:border-amber-400/60'
                }`}
                title="타일 경계선에 핫/콜드 아일 컨테인먼트 격벽 토글"
              >
                <span>격벽 도구</span>
              </button>
            </>
          )}
        </div>

        {/* Right controls: Bus A/B/SHARED + Info Tooltip + Rotate + Close */}
        <div className="flex items-center gap-1.5 text-[11px]">
          <div className="group/bus relative flex items-center gap-1">
            <div className="flex items-center rounded border border-slate-700/80 bg-slate-900 p-0.5 font-mono">
              {(['A', 'B', 'SHARED'] as BusGroup[]).map((bus) => {
                const active = (placementGhost?.busGroup ?? selectedBus) === bus;
                const style =
                  bus === 'A'
                    ? active
                      ? 'bg-cyan-500 text-slate-950 font-bold'
                      : 'text-cyan-400 hover:bg-slate-800'
                    : bus === 'B'
                      ? active
                        ? 'bg-orange-500 text-slate-950 font-bold'
                        : 'text-orange-400 hover:bg-slate-800'
                      : active
                        ? 'bg-slate-400 text-slate-950 font-bold'
                        : 'text-slate-400 hover:bg-slate-800';
                return (
                  <button
                    key={bus}
                    type="button"
                    onClick={() => handleBusChange(bus)}
                    className={`rounded px-1.5 py-0.5 text-[10px] transition-colors ${style}`}
                    title={
                      bus === 'A'
                        ? 'Bus A 주 전력 계통 (시안)'
                        : bus === 'B'
                          ? 'Bus B 예비·이중화 계통 (오렌지)'
                          : '공용(A+B) 계통 — 2N 이중 연결 랙/공용 설비용'
                    }
                  >
                    {bus === 'SHARED' ? '공용' : `Bus ${bus}`}
                  </button>
                );
              })}
            </div>
            <span className="flex items-center text-slate-400 hover:text-cyan-300 cursor-help">
              <HelpCircle className="h-3.5 w-3.5" />
            </span>

            {/* Instant Hover Tooltip explaining Bus A/B & PDU 8-tile radius */}
            <div className="pointer-events-none invisible opacity-0 group-hover/bus:visible group-hover/bus:opacity-100 transition-opacity duration-150 absolute bottom-full right-0 mb-2 z-50 w-80 rounded-xl border border-cyan-500/50 bg-slate-950/98 p-3 text-[11px] font-sans shadow-2xl space-y-1.5">
              <div className="font-bold text-cyan-200">⚡ Bus A / B 이중화 & 급전 가이드</div>
              <ul className="space-y-1 text-slate-200 leading-snug">
                <li>
                  • <strong className="text-cyan-300">왜 Bus A·B가 필요한가?</strong> 변전소·UPS·PDU를 A/B 두 계통으로 나누면 한쪽 고장 시에도 서버가 꺼지지 않으며(SLA 위약금 방지), 고수익 <strong className="text-amber-300">Tier III·IV 계약</strong>이 열립니다.
                </li>
                <li>
                  • <strong className="text-emerald-300">PDU 반경 8칸 자동 급전:</strong> PDU 기준 8칸 안의 랙은 <strong>천장 버스웨이 없이도</strong> 자동 연결됩니다. (천장 버스웨이는 8칸 밖 연장용)
                </li>
                <li>
                  • <strong className="text-slate-100">2N 랙 연결 팁:</strong> Bus A·B PDU 반경이 겹치는 곳에 랙을 <strong>[공용]</strong> 계통으로 배치하면 양쪽 계통에 동시 연결됩니다.
                </li>
              </ul>
            </div>
          </div>

          <button
            type="button"
            disabled={!placementGhost}
            onClick={rotatePlacementGhost}
            className="flex items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-[10px] text-slate-300 hover:border-cyan-400 hover:text-white disabled:opacity-40"
            title="회전 (R)"
          >
            <RotateCw className="h-3 w-3" />
            <span>{placementGhost ? `${placementGhost.rotation}°` : 'R'}</span>
          </button>

          {placementGhost && (
            <button
              type="button"
              onClick={() => setPlacementGhost(null)}
              className="rounded border border-rose-500/50 bg-rose-500/15 px-2 py-1 text-[10px] text-rose-200 hover:bg-rose-500/25"
            >
              배치 취소 (Esc)
            </button>
          )}

          <button
            type="button"
            onClick={() => setBuildDrawerOpen(false)}
            className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
            title="건설 팔레트 닫기"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Contextual Power & Bus A/B Quick Tip */}
      {((cameraScale === 'hall' && (hallTab === 'racks' || hallTab === 'infra')) ||
        (cameraScale === 'campus' && campusTab === 'power')) && (
        <div className="flex items-center gap-1.5 rounded-lg border border-cyan-500/25 bg-cyan-950/25 px-2.5 py-1 text-[10px] text-cyan-100/90">
          <Zap className="h-3 w-3 text-cyan-400 shrink-0" />
          {cameraScale === 'campus' ? (
            <span>
              <strong>Bus A / B 이중화:</strong> 변전소·UPS를 A/B 계통에 각각 배치하면 한쪽 장애 시에도 무중단 운영(SLA 보호)되며 고수익 <strong>Tier III·IV</strong> 계약이 열립니다.
            </span>
          ) : (
            <span>
              <strong>급전 규칙:</strong> PDU 1대는 <strong>반경 8칸 내 랙에 자동 급전</strong>(천장 버스 불필요 · 8칸 밖 연장용). 2N 이중화(Tier IV)는 Bus A·B PDU 반경이 겹치는 곳에 랙을 <strong>[공용]</strong>으로 배치하세요.
            </span>
          )}
        </div>
      )}

      {/* Horizontal Scrollable Build Cards */}
      <div className="flex gap-2 overflow-x-auto pb-1">
        {items.map((item) => {
          const isSelected =
            placementGhost?.catalogId === item.id && !placementGhost.containmentMode;
          const isLocked = item.lockedReason !== null;
          const canAfford = state.finance.cashUsd >= item.capexUsd;
          const eraStyle = ERA_LABELS[item.era];

          return (
            <button
              key={item.id}
              type="button"
              disabled={isLocked}
              onClick={() => {
                if (isSelected) {
                  setPlacementGhost(null);
                  return;
                }
                const bus = item.defaultBus === 'SHARED' ? 'SHARED' : selectedBus;
                setPlacementGhost({
                  scale: cameraScale,
                  catalogId: item.id,
                  kind: item.kind,
                  width: item.width,
                  height: item.height,
                  busGroup: bus,
                  rotation: 0,
                });
              }}
              className={`relative flex w-48 shrink-0 flex-col justify-between rounded-lg border p-2 text-left transition-all ${
                isLocked
                  ? 'border-slate-800 bg-slate-950/70 opacity-55 cursor-not-allowed'
                  : isSelected
                    ? 'border-amber-400 bg-amber-500/15 shadow-md shadow-amber-500/10'
                    : 'border-slate-700/80 bg-slate-900/85 hover:border-cyan-400/70 hover:bg-slate-800/90'
              }`}
              title={item.lockedReason ?? item.subtitle}
            >
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-1">
                  <span className={`rounded border px-1 py-0.2 font-mono text-[9px] ${eraStyle.colorClass}`}>
                    E{item.era}
                  </span>
                  <span className="font-mono text-[10px] text-slate-400">
                    {item.width}×{item.height}
                  </span>
                </div>

                <div className="text-xs font-semibold text-slate-100 leading-snug line-clamp-1">
                  {item.nameKo}
                </div>

                <div className="font-mono text-[10px] text-cyan-300 truncate">{item.specBadge}</div>
              </div>

              <div className="mt-2 pt-1.5 border-t border-slate-800/90 flex items-center justify-between font-mono text-[10px]">
                {isLocked ? (
                  <span className="flex items-center gap-1 text-rose-400 truncate">
                    <Lock className="h-3 w-3 shrink-0" />
                    <span className="truncate">{item.lockedReason}</span>
                  </span>
                ) : (
                  <>
                    <span className={canAfford ? 'text-emerald-300 font-semibold' : 'text-rose-400 font-semibold'}>
                      {formatUsd(item.capexUsd)}
                    </span>
                    <span className="text-slate-400">-{formatUsd(item.monthlyOpexUsd)}/월</span>
                  </>
                )}
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
}
