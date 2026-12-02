import type { SimulationState } from '../types';

/**
 * Deterministic Mulberry32 PRNG.
 * Produces uniform floats in [0, 1) with 100% reproducibility across runs.
 */
export function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Returns a deterministic PRNG bound directly to `state.rngSeed`.
 * Every draw advances `state.rngSeed` in-place so save/load snapshots
 * resume the exact same random stream.
 */
export function advanceSeed(state: SimulationState): () => number {
  return () => {
    state.rngSeed = (state.rngSeed + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state.rngSeed ^ (state.rngSeed >>> 15), 1 | state.rngSeed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
