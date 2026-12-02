import { useState } from 'react';
import { Check, FolderOpen, Globe2, Play, X } from 'lucide-react';
import { SITE_LIST } from '@/core/catalog';
import type { SiteId } from '@/core/types';
import { formatUsd } from './format';
import { useGameStore } from './store';

export function SiteSelectModal() {
  const activeModal = useGameStore((s) => s.activeModal);
  const setActiveModal = useGameStore((s) => s.setActiveModal);
  const currentSiteId = useGameStore((s) => s.state.siteId);
  const startNewGame = useGameStore((s) => s.startNewGame);
  const loadGame = useGameStore((s) => s.loadGame);
  const hasSavedGame = useGameStore((s) => s.hasSavedGame);

  const [pickedSite, setPickedSite] = useState<SiteId>(currentSiteId);

  if (activeModal !== 'site_select') return null;

  return (
    <div className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4">
      <div className="sg-panel flex max-h-[90vh] w-full max-w-5xl flex-col rounded-xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <Globe2 className="h-5 w-5 text-cyan-400" />
            <div>
              <h2 className="text-base font-bold text-white">
                SOVEREIGN GRID — 새 캠퍼스 입지 선택
              </h2>
              <p className="text-xs text-slate-400">
                4대 전략 입지별 기후·전력망·네트워크 지연·규제 특성을 비교하고 새 캠퍼스를 착공하세요.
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

        {/* Body */}
        <div className="overflow-y-auto p-5 space-y-5">
          {/* 4 Site Cards */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
            {SITE_LIST.map((site) => {
              const selected = pickedSite === site.id;
              return (
                <button
                  key={site.id}
                  type="button"
                  onClick={() => setPickedSite(site.id)}
                  className={`flex flex-col justify-between rounded-xl border p-3.5 text-left transition-all ${
                    selected
                      ? 'border-cyan-400 bg-cyan-500/12 shadow-lg shadow-cyan-500/10'
                      : 'border-slate-700/80 bg-slate-900/80 hover:border-slate-500'
                  }`}
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-[10px] uppercase tracking-wider text-cyan-400">
                        {site.referenceRegionKo}
                      </span>
                      {selected && (
                        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-cyan-400 text-slate-950">
                          <Check className="h-3.5 w-3.5" />
                        </span>
                      )}
                    </div>
                    <div>
                      <h3 className="text-sm font-bold text-white">{site.nameKo}</h3>
                      <div className="font-mono text-[10px] text-slate-400">{site.nameEn}</div>
                    </div>
                    <p className="text-[11px] text-slate-300 leading-relaxed">
                      {site.descriptionKo}
                    </p>
                  </div>

                  <div className="mt-3 pt-2.5 border-t border-slate-800 grid grid-cols-2 gap-1.5 font-mono text-[10px]">
                    <div>
                      <span className="text-slate-500 block">평균 기온</span>
                      <span className="text-slate-200 font-semibold">
                        {site.avgDryBulbC}°C ({site.minDryBulbC}~{site.maxDryBulbC}°)
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">지연시간</span>
                      <span
                        className={`font-semibold ${
                          site.networkLatencyMs <= 7 ? 'text-emerald-300' : 'text-amber-300'
                        }`}
                      >
                        {site.networkLatencyMs} ms
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">기본 전력가</span>
                      <span className="text-cyan-300 font-semibold">
                        ${site.baseSpotPricePerKwh.toFixed(2)}/kWh
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">야간 소음 규제</span>
                      <span className="text-slate-200 font-semibold">{site.noiseLimitNightDb} dB</span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Detailed Comparison Table (03_BALANCE §1) */}
          <div className="rounded-lg border border-slate-800 bg-slate-950/70 overflow-x-auto">
            <table className="w-full text-left text-xs font-mono">
              <thead>
                <tr className="border-b border-slate-800 bg-slate-900/90 text-[11px] text-slate-400">
                  <th className="px-3 py-2 font-sans">비교 항목</th>
                  {SITE_LIST.map((s) => (
                    <th
                      key={s.id}
                      className={`px-3 py-2 font-sans ${
                        pickedSite === s.id ? 'text-cyan-300 bg-cyan-500/10' : 'text-slate-200'
                      }`}
                    >
                      {s.nameKo}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 text-[11px]">
                <tr>
                  <td className="px-3 py-1.5 text-slate-400 font-sans">초기 / 최대 부지</td>
                  {SITE_LIST.map((s) => (
                    <td key={s.id} className="px-3 py-1.5 text-slate-200">
                      {s.initialGridWidth}×{s.initialGridHeight} → {s.maxGridWidth}×{s.maxGridHeight}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="px-3 py-1.5 text-slate-400 font-sans">필지 확장 비용</td>
                  {SITE_LIST.map((s) => (
                    <td key={s.id} className="px-3 py-1.5 text-slate-200">
                      {formatUsd(s.parcelCostUsd)}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="px-3 py-1.5 text-slate-400 font-sans">초기 수전 / 증설 대기</td>
                  {SITE_LIST.map((s) => (
                    <td key={s.id} className="px-3 py-1.5 text-slate-200">
                      {s.initialGridLimitMw} MW / {s.gridExpansionWaitMonths}개월
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="px-3 py-1.5 text-slate-400 font-sans">태양광 / 풍력 효율</td>
                  {SITE_LIST.map((s) => (
                    <td key={s.id} className="px-3 py-1.5 text-slate-200">
                      ☀️ {s.solarMultiplier.toFixed(1)}x / 💨 {s.windMultiplier.toFixed(1)}x
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="px-3 py-1.5 text-slate-400 font-sans">수자원 / 특수 발전</td>
                  {SITE_LIST.map((s) => (
                    <td key={s.id} className="px-3 py-1.5 text-slate-200 font-sans">
                      {s.waterCostLabelKo}
                      {s.seawaterAvailable ? ' · 해수냉각' : ''}
                      {s.geothermalAvailable ? ' · 지열가능' : ''}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="px-3 py-1.5 text-slate-400 font-sans">SMR 인허가 / 인건비·건설비</td>
                  {SITE_LIST.map((s) => (
                    <td key={s.id} className="px-3 py-1.5 text-slate-200">
                      SMR {s.smrDifficultyMultiplier}x · 인건 {s.laborCostMultiplier}x · 건설{' '}
                      {s.constructionCostMultiplier}x
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 bg-slate-950/90 px-5 py-3">
          <div className="flex items-center gap-2">
            {hasSavedGame && (
              <button
                type="button"
                onClick={loadGame}
                className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-200 hover:border-cyan-400 hover:text-white transition-colors"
              >
                <FolderOpen className="h-4 w-4 text-cyan-400" />
                <span>저장된 게임 이어하기</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveModal(null)}
              className="rounded-lg border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs text-slate-300 hover:bg-slate-800"
            >
              현재 게임으로 돌아가기
            </button>
            <button
              type="button"
              onClick={() => startNewGame(pickedSite)}
              className="flex items-center gap-1.5 rounded-lg bg-cyan-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-cyan-400 transition-colors"
            >
              <Play className="h-4 w-4" />
              <span>선택한 입지로 캠퍼스 시작</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
