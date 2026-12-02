import { useCallback, useEffect } from 'react';
import {
  AlertCircle,
  Award,
  CheckCircle2,
  Globe2,
  Infinity as InfinityIcon,
  Info,
  X,
} from 'lucide-react';
import type { CameraScale, ContainmentEdge, OverlayMode } from '@/core/types';
import { GameCanvas } from '@/renderer';
import { AlertFeed } from './ui/AlertFeed';
import { BottomToolbar } from './ui/BottomToolbar';
import { BuildPalette } from './ui/BuildPalette';
import { DecisionModal } from './ui/DecisionModal';
import { InspectorPanel } from './ui/InspectorPanel';
import { OverlayBar } from './ui/OverlayBar';
import { SECRETARY } from './ui/secretary';
import { SiteSelectModal } from './ui/SiteSelectModal';
import { TopHud } from './ui/TopHud';
import { TutorialOverlay } from './ui/TutorialOverlay';
import { CashflowDesk } from './ui/dashboards/CashflowDesk';
import { CertificationModal } from './ui/dashboards/CertificationModal';
import { ContractsDesk } from './ui/dashboards/ContractsDesk';
import { PowerMarketDesk } from './ui/dashboards/PowerMarketDesk';
import { RegulationSmrDesk } from './ui/dashboards/RegulationSmrDesk';
import { StaffAiPolicyDesk } from './ui/dashboards/StaffAiPolicyDesk';
import { TechTreeModal } from './ui/dashboards/TechTreeModal';
import { useGameStore } from './ui/store';

const FKEY_OVERLAYS: Record<string, OverlayMode> = {
  F1: 'thermal',
  F2: 'power',
  F3: 'water',
  F4: 'network',
  F5: 'noise',
  F6: 'autonomy',
  F7: 'profit',
};

export default function App() {
  const state = useGameStore((s) => s.state);
  useGameStore((s) => s.revision);
  const cameraScale = useGameStore((s) => s.cameraScale);
  const activeHallId = useGameStore((s) => s.activeHallId);
  const hallLayer = useGameStore((s) => s.hallLayer);
  const overlayMode = useGameStore((s) => s.overlayMode);
  const placementGhost = useGameStore((s) => s.placementGhost);
  const selectedTarget = useGameStore((s) => s.selectedTarget);
  const focusRequest = useGameStore((s) => s.focusRequest);
  const toasts = useGameStore((s) => s.toasts);

  const setSelectedTarget = useGameStore((s) => s.setSelectedTarget);
  const enterHall = useGameStore((s) => s.enterHall);
  const exitHall = useGameStore((s) => s.exitHall);
  const dispatch = useGameStore((s) => s.dispatch);
  const dismissToast = useGameStore((s) => s.dismissToast);
  const setActiveModal = useGameStore((s) => s.setActiveModal);

  // Main real-time simulation loop (requestAnimationFrame)
  useEffect(() => {
    let rafId = 0;
    let lastMs = performance.now();

    const loop = (nowMs: number) => {
      const dtSec = Math.min(0.25, Math.max(0, (nowMs - lastMs) / 1000));
      lastMs = nowMs;
      useGameStore.getState().stepFrame(dtSec, nowMs);
      rafId = window.requestAnimationFrame(loop);
    };

    rafId = window.requestAnimationFrame(loop);
    return () => window.cancelAnimationFrame(rafId);
  }, []);

  // Global keyboard shortcuts (Tab, F1-F7, Space, 1/2/3/4, R, Escape)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

      if (e.key === 'Escape') {
        e.preventDefault();
        const store = useGameStore.getState();
        if (store.placementGhost) {
          store.setPlacementGhost(null);
        } else if (store.activeModal !== null) {
          store.setActiveModal(null);
        } else if (store.buildDrawerOpen) {
          store.setBuildDrawerOpen(false);
        } else if (store.selectedTarget) {
          store.setSelectedTarget(null);
        }
        return;
      }

      if (e.key in FKEY_OVERLAYS) {
        e.preventDefault();
        useGameStore.getState().toggleOverlayMode(FKEY_OVERLAYS[e.key]);
        return;
      }

      if (isTyping) return;

      if (e.key === 'Tab') {
        e.preventDefault();
        useGameStore.getState().toggleCameraScale();
        return;
      }

      if (e.key === ' ' || e.code === 'Space') {
        e.preventDefault();
        const store = useGameStore.getState();
        store.dispatch({ type: 'SET_PAUSED', paused: !store.state.paused });
        return;
      }

      if (e.key === '1') {
        useGameStore.getState().dispatch({ type: 'SET_SPEED', speed: 1 });
      } else if (e.key === '2') {
        useGameStore.getState().dispatch({ type: 'SET_SPEED', speed: 4 });
      } else if (e.key === '3') {
        useGameStore.getState().dispatch({ type: 'SET_SPEED', speed: 12 });
      } else if (e.key === '4') {
        useGameStore.getState().dispatch({ type: 'SET_SPEED', speed: 24 });
      } else if (e.key === 'r' || e.key === 'R') {
        if (useGameStore.getState().placementGhost) {
          e.preventDefault();
          useGameStore.getState().rotatePlacementGhost();
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Placement callback from GameCanvas
  const handlePlaceAt = useCallback(
    (scale: CameraScale, x: number, y: number, hallId?: string) => {
      const store = useGameStore.getState();
      const ghost = store.placementGhost;
      if (!ghost || ghost.containmentMode) return;

      if (scale === 'campus' && ghost.scale === 'campus') {
        store.dispatch(
          {
            type: 'PLACE_CAMPUS_BUILDING',
            catalogId: ghost.catalogId,
            x,
            y,
            busGroup: ghost.busGroup,
          },
          '캠퍼스 시설 착공 완료',
        );
      } else if (scale === 'hall' && ghost.scale === 'hall' && ghost.kind) {
        const targetHall = hallId ?? store.activeHallId;
        if (!targetHall) return;
        store.dispatch(
          {
            type: 'PLACE_HALL_ENTITY',
            hallId: targetHall,
            kind: ghost.kind,
            catalogId: ghost.catalogId,
            x,
            y,
            rotation: ghost.rotation,
            busGroup: ghost.busGroup,
          },
          '데이터홀 설비 배치 완료',
        );
      }
    },
    [],
  );

  const handleToggleContainmentEdge = useCallback(
    (hallId: string, x: number, y: number, edge: ContainmentEdge) => {
      useGameStore.getState().dispatch({
        type: 'TOGGLE_CONTAINMENT_EDGE',
        hallId,
        x,
        y,
        edge,
      });
    },
    [],
  );

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-[#090d14] text-slate-100 select-none">
      {/* Full-Viewport Isometric Canvas */}
      <div className="absolute inset-0 z-0">
        <GameCanvas
          state={state}
          cameraScale={cameraScale}
          activeHallId={activeHallId}
          hallLayer={hallLayer}
          overlayMode={overlayMode}
          placementGhost={placementGhost}
          selectedTarget={selectedTarget}
          focusRequest={focusRequest}
          onSelectTarget={setSelectedTarget}
          onEnterHall={enterHall}
          onExitHall={exitHall}
          onPlaceAt={handlePlaceAt}
          onToggleContainmentEdge={handleToggleContainmentEdge}
        />
      </div>

      {/* HUD Chrome Layer */}
      <div className="pointer-events-none fixed inset-0 z-10">
        <TopHud />
        <OverlayBar />
        <AlertFeed />
        <InspectorPanel />
        <BuildPalette />
        <BottomToolbar />
      </div>

      {/* Interactive Guided Tutorial Overlay */}
      <TutorialOverlay />

      {/* Toast Notifications (Top-Center below TopHud with Secretary Avatar) */}
      {toasts.length > 0 && (
        <div className="pointer-events-none fixed top-[76px] left-1/2 z-50 -translate-x-1/2 flex flex-col items-center gap-1.5 w-[420px] max-w-[calc(100vw-32px)]">
          {toasts.map((t) => (
            <div
              key={t.id}
              className={`pointer-events-auto flex w-full items-center justify-between gap-2.5 rounded-xl border px-3 py-2 text-xs shadow-2xl backdrop-blur-md ${
                t.kind === 'error'
                  ? 'border-rose-500/80 bg-rose-950/92 text-rose-100'
                  : t.kind === 'success'
                    ? 'border-emerald-500/70 bg-emerald-950/92 text-emerald-100'
                    : 'border-cyan-500/60 bg-slate-900/92 text-cyan-100'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <img
                  src={
                    t.kind === 'error'
                      ? SECRETARY.portraits.urgent
                      : t.kind === 'success'
                        ? SECRETARY.portraits.happy
                        : SECRETARY.portraits.normal
                  }
                  alt={SECRETARY.nameKo}
                  className="h-7 w-7 rounded-full object-cover object-top border border-cyan-400/60 shrink-0"
                />
                {t.kind === 'error' ? (
                  <AlertCircle className="h-4 w-4 text-rose-400 shrink-0" />
                ) : t.kind === 'success' ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
                ) : (
                  <Info className="h-4 w-4 text-cyan-400 shrink-0" />
                )}
                <span className="truncate">{t.message}</span>
              </span>
              <button
                type="button"
                onClick={() => dismissToast(t.id)}
                className="rounded p-0.5 opacity-70 hover:opacity-100 shrink-0"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Executive Decision Popup Modal (grabs attention for incidents/choices) */}
      <DecisionModal />

      {/* Management Dashboards & Site Selector Modals */}
      <CashflowDesk />
      <PowerMarketDesk />
      <ContractsDesk />
      <TechTreeModal />
      <StaffAiPolicyDesk />
      <RegulationSmrDesk />
      <CertificationModal />
      <SiteSelectModal />

      {/* Game Over Overlay */}
      {state.gameOver && !state.certTracker.sandboxMode && (
        <div className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 backdrop-blur-md p-4">
          <div className="sg-panel max-w-md w-full rounded-2xl border-rose-500/70 p-6 text-center space-y-4">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-rose-500/20 text-rose-400">
              <AlertCircle className="h-7 w-7" />
            </div>
            <h2 className="text-xl font-extrabold text-white">캠퍼스 운영 중단 (GAME OVER)</h2>
            <p className="text-sm text-rose-200 leading-relaxed">
              {state.gameOverReason ?? '재무 파산 또는 운영 면허 취소로 사업이 종료되었습니다.'}
            </p>
            <div className="flex flex-col sm:flex-row gap-2 pt-2">
              <button
                type="button"
                onClick={() => setActiveModal('site_select')}
                className="flex-1 flex items-center justify-center gap-1.5 rounded-lg bg-cyan-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-cyan-400"
              >
                <Globe2 className="h-4 w-4" />
                <span>새 캠퍼스 시작</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  dispatch({ type: 'TOGGLE_SANDBOX_MODE', enabled: true }, '샌드박스 모드로 재개합니다.')
                }
                className="flex-1 flex items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-4 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-800"
              >
                <InfinityIcon className="h-4 w-4 text-cyan-400" />
                <span>샌드박스로 계속</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Compact Victory Pill when Sovereign Certified */}
      {state.certTracker.isCertified && (
        <button
          type="button"
          onClick={() => setActiveModal('certification')}
          className="pointer-events-auto fixed top-[76px] left-1/2 z-20 -translate-x-1/2 flex items-center gap-2 rounded-full border border-amber-400 bg-amber-950/90 px-4 py-1 text-xs font-bold text-amber-200 shadow-lg hover:bg-amber-900/90"
        >
          <Award className="h-4 w-4 text-amber-400" />
          <span>「Sovereign Autonomous Campus」 인증 완료! (인증서 보기)</span>
        </button>
      )}
    </div>
  );
}
