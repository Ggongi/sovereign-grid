import type {
  SerializedSimulationState,
  SimAction,
  SimulationState,
  SiteId,
} from '../types';
import { advanceSimulation, dispatchAction } from './engine';
import { createNewGame } from './initialState';
import { deserializeSimulationState, serializeSimulationState } from './serializer';

// ============================================================================
// Typed Web Worker Message Protocol
// ============================================================================

export type WorkerInMessage =
  | { type: 'INIT'; siteId: SiteId; seed?: number }
  | { type: 'ACTION'; action: SimAction; requestId?: string }
  | { type: 'SET_RUNNING'; running: boolean }
  | { type: 'REQUEST_SNAPSHOT'; requestId?: string }
  | { type: 'LOAD_SNAPSHOT'; snapshot: SerializedSimulationState; requestId?: string };

export type WorkerOutMessage =
  | { type: 'READY'; snapshot: SerializedSimulationState }
  | { type: 'SNAPSHOT'; snapshot: SerializedSimulationState; requestId?: string }
  | { type: 'ACTION_RESULT'; ok: boolean; error?: string; requestId?: string; snapshot: SerializedSimulationState }
  | { type: 'ERROR'; message: string };

// ============================================================================
// Worker Runtime Implementation (safe to import types on main thread too)
// ============================================================================

let simState: SimulationState | null = null;
let running = false;
let loopTimer: ReturnType<typeof setInterval> | null = null;
let lastFrameTimeMs = 0;
let snapshotTickCounter = 0;

function postWorkerMessage(msg: WorkerOutMessage): void {
  const scope = globalThis as unknown as {
    postMessage?: (message: WorkerOutMessage) => void;
  };
  if (typeof scope.postMessage === 'function') {
    scope.postMessage(msg);
  }
}

function stopLoop(): void {
  if (loopTimer !== null) {
    clearInterval(loopTimer);
    loopTimer = null;
  }
}

function startLoop(): void {
  stopLoop();
  lastFrameTimeMs = Date.now();
  // 20 Hz internal simulation step, 10 Hz snapshot push to main thread
  loopTimer = setInterval(() => {
    if (!simState || !running) return;
    const now = Date.now();
    const dtSeconds = Math.min(0.25, Math.max(0.001, (now - lastFrameTimeMs) / 1000));
    lastFrameTimeMs = now;

    advanceSimulation(simState, dtSeconds);
    snapshotTickCounter += 1;
    if (snapshotTickCounter >= 2) {
      snapshotTickCounter = 0;
      postWorkerMessage({
        type: 'SNAPSHOT',
        snapshot: serializeSimulationState(simState),
      });
    }
  }, 50);
}

/**
 * Pure message handler exported so tests or main-thread fallbacks can drive
 * the exact same protocol synchronously without a real browser Worker.
 */
export function handleWorkerMessage(msg: WorkerInMessage): WorkerOutMessage {
  try {
    switch (msg.type) {
      case 'INIT': {
        simState = createNewGame(msg.siteId, msg.seed);
        running = true;
        startLoop();
        return {
          type: 'READY',
          snapshot: serializeSimulationState(simState),
        };
      }
      case 'ACTION': {
        if (!simState) {
          return { type: 'ERROR', message: 'Simulation not initialized' };
        }
        const res = dispatchAction(simState, msg.action);
        return {
          type: 'ACTION_RESULT',
          ok: res.ok,
          error: res.error,
          requestId: msg.requestId,
          snapshot: serializeSimulationState(simState),
        };
      }
      case 'SET_RUNNING': {
        running = msg.running;
        if (running && simState) {
          startLoop();
        } else {
          stopLoop();
        }
        return simState
          ? { type: 'SNAPSHOT', snapshot: serializeSimulationState(simState) }
          : { type: 'ERROR', message: 'Simulation not initialized' };
      }
      case 'REQUEST_SNAPSHOT': {
        if (!simState) {
          return { type: 'ERROR', message: 'Simulation not initialized' };
        }
        return {
          type: 'SNAPSHOT',
          snapshot: serializeSimulationState(simState),
          requestId: msg.requestId,
        };
      }
      case 'LOAD_SNAPSHOT': {
        simState = deserializeSimulationState(msg.snapshot);
        return {
          type: 'SNAPSHOT',
          snapshot: serializeSimulationState(simState),
          requestId: msg.requestId,
        };
      }
    }
  } catch (err) {
    return {
      type: 'ERROR',
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

// Attach listener only when actually executing inside a DedicatedWorkerGlobalScope
const isWorkerContext =
  typeof globalThis !== 'undefined' &&
  typeof (globalThis as unknown as { WorkerGlobalScope?: unknown }).WorkerGlobalScope !==
    'undefined' &&
  globalThis instanceof
    (globalThis as unknown as { WorkerGlobalScope: new () => unknown }).WorkerGlobalScope;

if (isWorkerContext) {
  const workerSelf = globalThis as unknown as {
    onmessage: ((event: MessageEvent<WorkerInMessage>) => void) | null;
  };
  workerSelf.onmessage = (event: MessageEvent<WorkerInMessage>) => {
    const response = handleWorkerMessage(event.data);
    postWorkerMessage(response);
  };
}
