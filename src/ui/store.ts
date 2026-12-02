import { create } from 'zustand';
import {
  advanceSimulation,
  createNewGame,
  deserializeSimulationState,
  dispatchAction,
  serializeSimulationState,
} from '@/core/systems';
import type {
  BusGroup,
  CameraScale,
  HallLayer,
  OverlayMode,
  SerializedSimulationState,
  SimAction,
  SimulationState,
  SiteId,
} from '@/core/types';
import type { FocusRequest, PlacementGhost, SelectedTarget } from '@/renderer';

export const SAVE_STORAGE_KEY = 'sovereign_grid_save_v1';
export const TUTORIAL_SEEN_KEY = 'sovereign_grid_tutorial_seen_v1';

export type ActiveModal =
  | null
  | 'cashflow'
  | 'power'
  | 'contracts'
  | 'tech'
  | 'staff'
  | 'regulation'
  | 'certification'
  | 'site_select';

export interface ToastMessage {
  id: number;
  kind: 'info' | 'success' | 'error';
  message: string;
}

function checkHasSavedGame(): boolean {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem(SAVE_STORAGE_KEY) !== null;
  } catch {
    return false;
  }
}

function checkHasSeenTutorial(): boolean {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem(TUTORIAL_SEEN_KEY) === '1';
  } catch {
    return false;
  }
}

function markTutorialSeen(): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(TUTORIAL_SEEN_KEY, '1');
    }
  } catch {
    // ignore storage errors
  }
}

let toastSeq = 1;
let focusSeq = 1;
let lastUiPublishMs = 0;

export interface GameStore {
  /** Canonical simulation state reference (preserved in-place so core WeakMap trackers remain intact) */
  state: SimulationState;
  /** Incremented whenever simulation state mutates to trigger crisp React HUD updates */
  revision: number;

  /** View & Camera state */
  cameraScale: CameraScale;
  activeHallId: string | null;
  hallLayer: HallLayer;
  overlayMode: OverlayMode;
  placementGhost: PlacementGhost | null;
  selectedTarget: SelectedTarget | null;
  focusRequest: FocusRequest | null;

  /** UI Panels */
  buildDrawerOpen: boolean;
  activeModal: ActiveModal;
  hasSavedGame: boolean;
  toasts: ToastMessage[];
  tutorialOpen: boolean;
  tutorialMinimized: boolean;
  tutorialStep: number;

  /** Simulation lifecycle */
  startNewGame: (siteId: SiteId, seed?: number) => void;
  saveGame: () => boolean;
  loadGame: () => boolean;
  dispatch: (action: SimAction, successMessage?: string) => { ok: boolean; error?: string };
  stepFrame: (realDeltaSeconds: number, nowMs: number) => void;

  /** Camera & interaction controls */
  setCameraScale: (scale: CameraScale) => void;
  enterHall: (hallId: string) => void;
  exitHall: () => void;
  toggleCameraScale: () => void;
  setHallLayer: (layer: HallLayer) => void;
  setOverlayMode: (mode: OverlayMode) => void;
  toggleOverlayMode: (mode: OverlayMode) => void;
  setPlacementGhost: (ghost: PlacementGhost | null) => void;
  rotatePlacementGhost: () => void;
  setPlacementBusGroup: (busGroup: BusGroup) => void;
  setSelectedTarget: (target: SelectedTarget | null) => void;
  requestFocus: (req: Omit<FocusRequest, 'seq'>) => void;

  /** Modals & drawers */
  setActiveModal: (modal: ActiveModal) => void;
  toggleModal: (modal: Exclude<ActiveModal, null>) => void;
  setBuildDrawerOpen: (open: boolean) => void;
  toggleBuildDrawer: () => void;

  /** Tutorial */
  openTutorial: (restart?: boolean) => void;
  closeTutorial: () => void;
  setTutorialStep: (step: number) => void;
  setTutorialMinimized: (minimized: boolean) => void;

  /** Toasts */
  pushToast: (kind: ToastMessage['kind'], message: string) => void;
  dismissToast: (id: number) => void;
}

const initialSimState = createNewGame('urban');

export const useGameStore = create<GameStore>((set, get) => ({
  state: initialSimState,
  revision: 0,

  cameraScale: 'campus',
  activeHallId: Object.keys(initialSimState.halls)[0] ?? null,
  hallLayer: 'equipment',
  overlayMode: 'none',
  placementGhost: null,
  selectedTarget: null,
  focusRequest: null,

  buildDrawerOpen: false,
  activeModal: null,
  hasSavedGame: checkHasSavedGame(),
  toasts: [],
  tutorialOpen: !checkHasSeenTutorial(),
  tutorialMinimized: false,
  tutorialStep: 0,

  startNewGame: (siteId, seed) => {
    const fresh = createNewGame(siteId, seed ?? (Date.now() & 0x7fffffff));
    const firstHallId = Object.keys(fresh.halls)[0] ?? null;
    set((s) => ({
      state: fresh,
      revision: s.revision + 1,
      cameraScale: 'campus',
      activeHallId: firstHallId,
      hallLayer: 'equipment',
      overlayMode: 'none',
      placementGhost: null,
      selectedTarget: null,
      focusRequest: null,
      activeModal: null,
      buildDrawerOpen: false,
    }));
    get().pushToast('success', `${fresh.site.nameKo} 캠퍼스를 새로 시작했습니다.`);
  },

  saveGame: () => {
    try {
      const serialized = serializeSimulationState(get().state);
      window.localStorage.setItem(SAVE_STORAGE_KEY, JSON.stringify(serialized));
      set({ hasSavedGame: true });
      get().pushToast('success', '게임 상태를 브라우저에 저장했습니다.');
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : '알 수 없는 오류';
      get().pushToast('error', `저장 실패: ${msg}`);
      return false;
    }
  },

  loadGame: () => {
    try {
      const raw = window.localStorage.getItem(SAVE_STORAGE_KEY);
      if (!raw) {
        get().pushToast('error', '저장된 게임 데이터가 없습니다.');
        return false;
      }
      const parsed = JSON.parse(raw) as SerializedSimulationState;
      const restored = deserializeSimulationState(parsed);
      const firstHallId = Object.keys(restored.halls)[0] ?? null;
      set((s) => ({
        state: restored,
        revision: s.revision + 1,
        cameraScale: 'campus',
        activeHallId: firstHallId,
        placementGhost: null,
        selectedTarget: null,
        focusRequest: null,
        activeModal: null,
        hasSavedGame: true,
      }));
      get().pushToast('success', `${restored.site.nameKo} 저장 데이터를 불러왔습니다.`);
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : '손상된 저장 데이터';
      get().pushToast('error', `불러오기 실패: ${msg}`);
      return false;
    }
  },

  dispatch: (action, successMessage) => {
    const sim = get().state;
    const res = dispatchAction(sim, action);
    if (!res.ok) {
      if (res.error) {
        get().pushToast('error', res.error);
      }
      return res;
    }
    if (successMessage) {
      get().pushToast('success', successMessage);
    }

    // Ensure activeHallId stays valid after demolish or new hall creation
    const currentHallId = get().activeHallId;
    const hallIds = Object.keys(sim.halls);
    let nextHallId = currentHallId;
    let nextScale = get().cameraScale;
    if (nextHallId && !sim.halls[nextHallId]) {
      nextHallId = hallIds[0] ?? null;
      if (!nextHallId) nextScale = 'campus';
    } else if (!nextHallId && hallIds.length > 0) {
      nextHallId = hallIds[0];
    }

    set((s) => ({
      revision: s.revision + 1,
      activeHallId: nextHallId,
      cameraScale: nextScale,
    }));
    return res;
  },

  stepFrame: (realDeltaSeconds, nowMs) => {
    const sim = get().state;
    if (sim.paused || sim.speed === 0 || sim.gameOver) return;
    const prevIncidentIds = new Set(sim.activeIncidents.map((inc) => inc.id));
    const prevBlackout = sim.powerMarket.gridBlackoutRemainingTicks;

    advanceSimulation(sim, realDeltaSeconds);

    if (sim.paused && !sim.gameOver) {
      const newIncident = sim.activeIncidents.find(
        (inc) => !inc.resolved && !prevIncidentIds.has(inc.id),
      );
      const reason = newIncident
        ? `긴급 이벤트 발생으로 자동 일시정지: ${newIncident.titleKo}`
        : prevBlackout === 0 && sim.powerMarket.gridBlackoutRemainingTicks > 0
          ? '광역 정전 발생으로 자동 일시정지되었습니다.'
          : '긴급 상황(화재·누수) 감지로 자동 일시정지되었습니다.';
      get().pushToast('info', reason);
      lastUiPublishMs = nowMs;
      set((s) => ({ revision: s.revision + 1 }));
      return;
    }

    // Throttle React HUD re-renders to ~12 Hz for buttery 60fps canvas performance
    if (nowMs - lastUiPublishMs >= 80) {
      lastUiPublishMs = nowMs;
      set((s) => ({ revision: s.revision + 1 }));
    }
  },

  setCameraScale: (scale) => {
    const sim = get().state;
    const hallIds = Object.keys(sim.halls);
    if (scale === 'hall') {
      const targetHall = get().activeHallId && sim.halls[get().activeHallId!] ? get().activeHallId : hallIds[0] ?? null;
      if (!targetHall) {
        get().pushToast('error', '진입할 데이터홀이 없습니다. 캠퍼스에 데이터홀을 먼저 건설하세요.');
        return;
      }
      set({
        cameraScale: 'hall',
        activeHallId: targetHall,
        placementGhost: null,
        selectedTarget: null,
      });
    } else {
      set({
        cameraScale: 'campus',
        placementGhost: null,
        selectedTarget: null,
      });
    }
  },

  enterHall: (hallId) => {
    const sim = get().state;
    if (!sim.halls[hallId]) return;
    set({
      cameraScale: 'hall',
      activeHallId: hallId,
      placementGhost: null,
      selectedTarget: null,
    });
  },

  exitHall: () => {
    set({
      cameraScale: 'campus',
      placementGhost: null,
      selectedTarget: null,
    });
  },

  toggleCameraScale: () => {
    const cur = get().cameraScale;
    get().setCameraScale(cur === 'campus' ? 'hall' : 'campus');
  },

  setHallLayer: (layer) => set({ hallLayer: layer }),

  setOverlayMode: (mode) => set({ overlayMode: mode }),

  toggleOverlayMode: (mode) =>
    set((s) => ({ overlayMode: s.overlayMode === mode ? 'none' : mode })),

  setPlacementGhost: (ghost) => set({ placementGhost: ghost }),

  rotatePlacementGhost: () =>
    set((s) => {
      if (!s.placementGhost) return s;
      const nextRot = (((s.placementGhost.rotation + 90) % 360) as 0 | 90 | 180 | 270);
      return {
        placementGhost: {
          ...s.placementGhost,
          rotation: nextRot,
        },
      };
    }),

  setPlacementBusGroup: (busGroup) =>
    set((s) => {
      if (!s.placementGhost) return s;
      return {
        placementGhost: {
          ...s.placementGhost,
          busGroup,
        },
      };
    }),

  setSelectedTarget: (target) => set({ selectedTarget: target }),

  requestFocus: (req) => {
    const sim = get().state;
    const nextSeq = focusSeq++;
    if (req.scale === 'hall' && req.hallId && sim.halls[req.hallId]) {
      set({
        cameraScale: 'hall',
        activeHallId: req.hallId,
        focusRequest: { ...req, seq: nextSeq },
      });
    } else {
      set({
        cameraScale: 'campus',
        focusRequest: { ...req, seq: nextSeq },
      });
    }
  },

  setActiveModal: (modal) =>
    set({
      activeModal: modal,
      ...(modal !== null ? { placementGhost: null } : {}),
    }),

  toggleModal: (modal) =>
    set((s) => ({
      activeModal: s.activeModal === modal ? null : modal,
      placementGhost: null,
    })),

  setBuildDrawerOpen: (open) =>
    set((s) => ({
      buildDrawerOpen: open,
      placementGhost: open ? s.placementGhost : null,
    })),

  toggleBuildDrawer: () =>
    set((s) => {
      const next = !s.buildDrawerOpen;
      return {
        buildDrawerOpen: next,
        activeModal: next ? null : s.activeModal,
        placementGhost: next ? s.placementGhost : null,
      };
    }),

  openTutorial: (restart = false) =>
    set((s) => ({
      tutorialOpen: true,
      tutorialMinimized: false,
      tutorialStep: restart ? 0 : s.tutorialStep,
    })),

  closeTutorial: () => {
    markTutorialSeen();
    set({
      tutorialOpen: false,
      tutorialMinimized: false,
    });
  },

  setTutorialStep: (step) =>
    set({
      tutorialStep: Math.max(0, step),
      tutorialMinimized: false,
    }),

  setTutorialMinimized: (minimized) =>
    set({
      tutorialMinimized: minimized,
    }),

  pushToast: (kind, message) => {
    const id = toastSeq++;
    set((s) => ({
      toasts: [...s.toasts.slice(-3), { id, kind, message }],
    }));
    window.setTimeout(() => {
      get().dismissToast(id);
    }, 3600);
  },

  dismissToast: (id) =>
    set((s) => ({
      toasts: s.toasts.filter((t) => t.id !== id),
    })),
}));
