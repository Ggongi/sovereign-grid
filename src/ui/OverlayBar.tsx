import { Building2, Layers, LayoutGrid, X } from 'lucide-react';
import type { HallLayer } from '@/core/types';
import { OVERLAY_LIST } from './format';
import { useGameStore } from './store';

const HALL_LAYERS: { id: HallLayer; labelKo: string; shortDesc: string }[] = [
  { id: 'equipment', labelKo: '지상 설비', shortDesc: '랙·냉각기' },
  { id: 'floor_pipes', labelKo: '이중바닥·배관', shortDesc: '냉각수 파이프' },
  { id: 'ceiling_power', labelKo: '천장 버스웨이', shortDesc: '전력·광케이블' },
];

export function OverlayBar() {
  const state = useGameStore((s) => s.state);
  useGameStore((s) => s.revision);
  const overlayMode = useGameStore((s) => s.overlayMode);
  const toggleOverlayMode = useGameStore((s) => s.toggleOverlayMode);
  const setOverlayMode = useGameStore((s) => s.setOverlayMode);
  const cameraScale = useGameStore((s) => s.cameraScale);
  const activeHallId = useGameStore((s) => s.activeHallId);
  const enterHall = useGameStore((s) => s.enterHall);
  const exitHall = useGameStore((s) => s.exitHall);
  const hallLayer = useGameStore((s) => s.hallLayer);
  const setHallLayer = useGameStore((s) => s.setHallLayer);

  const activeMeta = OVERLAY_LIST.find((o) => o.mode === overlayMode) ?? null;
  const hallList = Object.values(state.halls);

  return (
    <>
      {/* Left Vertical Engineering Overlay Rail (F1–F7) */}
      <aside className="pointer-events-auto fixed top-[76px] left-3 z-20 flex flex-col gap-1.5 w-[158px]">
        <div className="sg-panel rounded-lg p-1.5 space-y-1">
          <div className="flex items-center justify-between px-1.5 py-0.5 text-[10px] font-mono uppercase tracking-wider text-slate-400">
            <span>공학 오버레이</span>
            {overlayMode !== 'none' && (
              <button
                type="button"
                onClick={() => setOverlayMode('none')}
                className="rounded p-0.5 text-slate-400 hover:bg-slate-800 hover:text-white"
                title="오버레이 끄기"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>

          <div className="flex flex-col gap-1">
            {OVERLAY_LIST.map((item) => {
              const isActive = overlayMode === item.mode;
              return (
                <button
                  key={item.mode}
                  type="button"
                  onClick={() => toggleOverlayMode(item.mode)}
                  className={`flex items-center justify-between rounded border px-2 py-1 text-left text-[11px] transition-all ${
                    isActive
                      ? item.accentClass
                      : 'border-transparent bg-slate-900/60 text-slate-300 hover:border-slate-600/80 hover:bg-slate-800/80 hover:text-white'
                  }`}
                  title={`${item.nameKo} (${item.shortEn}) — ${item.descKo}`}
                >
                  <span className="flex items-center gap-1.5 font-medium truncate">
                    <span className="font-mono text-[10px] opacity-80">{item.keyLabel}</span>
                    <span>{item.nameKo}</span>
                  </span>
                  <span className="font-mono text-[9px] opacity-60">{item.shortEn}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Active Overlay Color Legend */}
        {activeMeta && (
          <div className="sg-panel rounded-lg p-2 space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-semibold text-slate-200">
              <span>{activeMeta.nameKo} 범례</span>
              <span className="font-mono text-[10px] text-cyan-400">{activeMeta.keyLabel}</span>
            </div>
            <p className="text-[10px] text-slate-400 leading-snug">{activeMeta.descKo}</p>
            <div className="flex flex-wrap gap-1.5 pt-0.5">
              {activeMeta.legend.map((entry) => (
                <div key={entry.label} className="flex items-center gap-1 text-[10px] text-slate-300">
                  <span
                    className="inline-block h-2.5 w-2.5 rounded-sm border border-white/20 shrink-0"
                    style={{ backgroundColor: entry.color }}
                  />
                  <span className="font-mono">{entry.label}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </aside>

      {/* Bottom-Left Scale Toggle (Campus / Hall) & Hall Layer Switcher */}
      <div className="pointer-events-auto fixed bottom-[62px] left-3 z-20 flex flex-col gap-1.5">
        {/* Hall Layer Switcher (only in Micro Hall view) */}
        {cameraScale === 'hall' && (
          <div className="sg-panel rounded-lg p-1.5 space-y-1">
            <div className="flex items-center gap-1 px-1 text-[10px] font-mono uppercase tracking-wider text-slate-400">
              <Layers className="h-3 w-3 text-cyan-400" />
              <span>홀 레이어</span>
            </div>
            <div className="flex items-center gap-1">
              {HALL_LAYERS.map((layer) => {
                const active = hallLayer === layer.id;
                return (
                  <button
                    key={layer.id}
                    type="button"
                    onClick={() => setHallLayer(layer.id)}
                    className={`rounded border px-2 py-1 text-[11px] transition-colors ${
                      active
                        ? 'border-cyan-400/70 bg-cyan-500/20 text-cyan-200 font-semibold'
                        : 'border-slate-700/70 bg-slate-900/70 text-slate-300 hover:bg-slate-800 hover:text-white'
                    }`}
                    title={layer.shortDesc}
                  >
                    {layer.labelKo}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Dual-Scale Camera Switcher (Tab) */}
        <div className="sg-panel flex items-center gap-1 rounded-lg p-1.5">
          <button
            type="button"
            onClick={exitHall}
            className={`flex items-center gap-1.5 rounded border px-2.5 py-1 text-xs font-medium transition-colors ${
              cameraScale === 'campus'
                ? 'border-cyan-400/70 bg-cyan-500/20 text-cyan-200'
                : 'border-slate-700/60 bg-slate-900/60 text-slate-300 hover:bg-slate-800 hover:text-white'
            }`}
          >
            <Building2 className="h-3.5 w-3.5" />
            <span>캠퍼스 (Macro)</span>
          </button>

          <button
            type="button"
            onClick={() => {
              const target = activeHallId && state.halls[activeHallId] ? activeHallId : hallList[0]?.hallId;
              if (target) enterHall(target);
            }}
            disabled={hallList.length === 0}
            className={`flex items-center gap-1.5 rounded border px-2.5 py-1 text-xs font-medium transition-colors disabled:opacity-40 ${
              cameraScale === 'hall'
                ? 'border-emerald-400/70 bg-emerald-500/20 text-emerald-200'
                : 'border-slate-700/60 bg-slate-900/60 text-slate-300 hover:bg-slate-800 hover:text-white'
            }`}
          >
            <LayoutGrid className="h-3.5 w-3.5" />
            <span>데이터홀 (Micro)</span>
          </button>

          {cameraScale === 'hall' && hallList.length > 1 && (
            <select
              value={activeHallId ?? ''}
              onChange={(e) => enterHall(e.target.value)}
              className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-200 focus:border-cyan-400 focus:outline-none"
            >
              {hallList.map((h) => (
                <option key={h.hallId} value={h.hallId}>
                  {h.name}
                </option>
              ))}
            </select>
          )}

          <span className="ml-1 rounded bg-slate-800/90 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
            Tab
          </span>
        </div>
      </div>
    </>
  );
}
