import type {
  DataHallGrid,
  SerializedDataHallGrid,
  SerializedSimulationState,
  SimSpeed,
  SimulationState,
} from '../types';

function normalizeSimSpeed(speed: unknown): SimSpeed {
  switch (speed) {
    case 0:
      return 0;
    case 1:
      return 1;
    case 2:
    case 4:
      return 4;
    case 12:
      return 12;
    case 10:
    case 24:
      return 24;
    default:
      return 1;
  }
}

function serializeHall(hall: DataHallGrid): SerializedDataHallGrid {
  return {
    hallId: hall.hallId,
    name: hall.name,
    buildingId: hall.buildingId,
    era: hall.era,
    width: hall.width,
    height: hall.height,
    isSealedLightsOut: hall.isSealedLightsOut,
    inertGasActive: hall.inertGasActive,
    airTemp: Array.from(hall.airTemp),
    airflowX: Array.from(hall.airflowX),
    airflowY: Array.from(hall.airflowY),
    containmentMask: Array.from(hall.containmentMask),
    coolantTemp: Array.from(hall.coolantTemp),
    coolantFlow: Array.from(hall.coolantFlow),
    pipeLeakMask: Array.from(hall.pipeLeakMask),
    buswayMask: Array.from(hall.buswayMask),
    powerBusA: Array.from(hall.powerBusA),
    powerBusB: Array.from(hall.powerBusB),
    tiles: hall.tiles.map((t) => ({ ...t })),
    hallTier: hall.hallTier,
    avgTemp: hall.avgTemp,
    maxTemp: hall.maxTemp,
    itLoadKw: hall.itLoadKw,
    coolingLoadKw: hall.coolingLoadKw,
    overheadKw: hall.overheadKw,
    pue: hall.pue,
    fireTiles: [...hall.fireTiles],
    leakTiles: [...hall.leakTiles],
    sensorCoveragePct: hall.sensorCoveragePct,
    robotCoveragePct: hall.robotCoveragePct,
    autonomyPct: hall.autonomyPct,
    networkBandwidthGbps: hall.networkBandwidthGbps,
    networkUsedGbps: hall.networkUsedGbps,
  };
}

function toFloat32Array(values: number[] | undefined, expectedLength: number, fill = 0): Float32Array {
  const arr = new Float32Array(expectedLength);
  if (!values || values.length === 0) {
    if (fill !== 0) arr.fill(fill);
    return arr;
  }
  const len = Math.min(expectedLength, values.length);
  for (let i = 0; i < len; i++) {
    const v = values[i];
    arr[i] = Number.isFinite(v) ? v : fill;
  }
  for (let i = len; i < expectedLength; i++) {
    arr[i] = fill;
  }
  return arr;
}

function toUint8Array(values: number[] | undefined, expectedLength: number): Uint8Array {
  const arr = new Uint8Array(expectedLength);
  if (!values || values.length === 0) return arr;
  const len = Math.min(expectedLength, values.length);
  for (let i = 0; i < len; i++) {
    arr[i] = values[i] & 0xff;
  }
  return arr;
}

function deserializeHall(serialized: SerializedDataHallGrid): DataHallGrid {
  const size = Math.max(1, serialized.width * serialized.height);
  return {
    hallId: serialized.hallId,
    name: serialized.name,
    buildingId: serialized.buildingId,
    era: serialized.era,
    width: serialized.width,
    height: serialized.height,
    isSealedLightsOut: serialized.isSealedLightsOut,
    inertGasActive: serialized.inertGasActive,
    airTemp: toFloat32Array(serialized.airTemp, size, 22),
    airflowX: toFloat32Array(serialized.airflowX, size, 0),
    airflowY: toFloat32Array(serialized.airflowY, size, 0),
    containmentMask: toUint8Array(serialized.containmentMask, size),
    coolantTemp: toFloat32Array(serialized.coolantTemp, size, 20),
    coolantFlow: toFloat32Array(serialized.coolantFlow, size, 0),
    pipeLeakMask: toUint8Array(serialized.pipeLeakMask, size),
    buswayMask: toUint8Array(serialized.buswayMask, size),
    powerBusA: toUint8Array(serialized.powerBusA, size),
    powerBusB: toUint8Array(serialized.powerBusB, size),
    tiles: serialized.tiles.map((t) => ({ ...t })),
    hallTier: serialized.hallTier,
    avgTemp: serialized.avgTemp,
    maxTemp: serialized.maxTemp,
    itLoadKw: serialized.itLoadKw,
    coolingLoadKw: serialized.coolingLoadKw,
    overheadKw: serialized.overheadKw,
    pue: serialized.pue,
    fireTiles: [...serialized.fireTiles],
    leakTiles: [...serialized.leakTiles],
    sensorCoveragePct: serialized.sensorCoveragePct,
    robotCoveragePct: serialized.robotCoveragePct,
    autonomyPct: serialized.autonomyPct,
    networkBandwidthGbps: serialized.networkBandwidthGbps,
    networkUsedGbps: serialized.networkUsedGbps,
  };
}

/**
 * Converts a live SimulationState (containing TypedArrays per DataHallGrid)
 * into a pure JSON-serializable snapshot safe for localStorage or postMessage.
 */
export function serializeSimulationState(state: SimulationState): SerializedSimulationState {
  const { halls, ...rest } = state;
  const serializedHalls: Record<string, SerializedDataHallGrid> = {};
  for (const [hallId, hall] of Object.entries(halls)) {
    serializedHalls[hallId] = serializeHall(hall);
  }
  const clonedRest = JSON.parse(JSON.stringify(rest)) as Omit<SimulationState, 'halls'>;
  return {
    ...clonedRest,
    halls: serializedHalls,
  };
}

/**
 * Rehydrates a SerializedSimulationState snapshot back into a live SimulationState
 * with all 10 TypedArrays per DataHallGrid restored.
 */
export function deserializeSimulationState(snapshot: SerializedSimulationState): SimulationState {
  const { halls, ...rest } = snapshot;
  const restoredHalls: Record<string, DataHallGrid> = {};
  for (const [hallId, hall] of Object.entries(halls)) {
    restoredHalls[hallId] = deserializeHall(hall);
  }
  const clonedRest = JSON.parse(JSON.stringify(rest)) as Omit<SimulationState, 'halls'>;
  return {
    ...clonedRest,
    speed: normalizeSimSpeed(clonedRest.speed),
    halls: restoredHalls,
  };
}
