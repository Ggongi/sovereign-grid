import {
  CAMPUS_SUPPORT_BY_ID,
  EXTERNAL_COOLING_BY_ID,
  POWER_FACILITY_BY_ID,
} from '../catalog';
import type { CampusBuilding, SimulationState } from '../types';

export interface NoiseEvalResult {
  boundaryDb: number;
  noiseGrid: Float32Array;
  gridWidth: number;
  gridHeight: number;
  isViolating: boolean;
}

interface NoiseSource {
  cx: number;
  cy: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  linearPower: number;
}

interface NoiseShield {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  reductionDb: number;
  linearFactor: number;
}

interface NoiseCacheEntry {
  signature: string;
  gridWidth: number;
  gridHeight: number;
  boundaryDb: number;
  noiseGrid: Float32Array;
}

const AMBIENT_NOISE_FLOOR_DB = 30;
const AMBIENT_POWER_LINEAR = Math.pow(10, AMBIENT_NOISE_FLOOR_DB / 10);
const REFERENCE_DIST_TILES = 2.0;
const REFERENCE_DIST_SQ = REFERENCE_DIST_TILES * REFERENCE_DIST_TILES;
const MAX_SHIELDING_DB = 24.0;
const MIN_SHIELD_LINEAR_FACTOR = Math.pow(10, -MAX_SHIELDING_DB / 10);
const MIN_CONTRIB_LINEAR_POWER = 10.0; // 10^(10/10) = 10 dB cutoff

/**
 * WeakMap cache keyed by SimulationState so repeated 15-min ticks with unchanged
 * campus building geometry / active noise levels skip full grid recomputation in O(B).
 */
const noiseCache = new WeakMap<SimulationState, NoiseCacheEntry>();

/**
 * Checks whether the line segment from (ax, ay) to (bx, by) intersects an axis-aligned
 * bounding box expanded by `margin` tiles (Liang-Barsky clipping).
 */
function segmentIntersectsBox(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
  margin: number,
): boolean {
  const xMin = minX - margin;
  const yMin = minY - margin;
  const xMax = maxX + margin;
  const yMax = maxY + margin;

  const dx = bx - ax;
  const dy = by - ay;

  let t0 = 0;
  let t1 = 1;

  const clip = (p: number, q: number): boolean => {
    if (p === 0) return q >= 0;
    const r = q / p;
    if (p < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
    return true;
  };

  return (
    clip(-dx, ax - xMin) &&
    clip(dx, xMax - ax) &&
    clip(-dy, ay - yMin) &&
    clip(dy, yMax - ay)
  );
}

function resolveBuildingNoiseDb(b: CampusBuilding): number {
  if (b.constructionRemainingDays > 0 || b.isOffline || b.isTripped || b.health <= 0) {
    return 0;
  }

  const extSpec = EXTERNAL_COOLING_BY_ID[b.catalogId];
  const pwrSpec = POWER_FACILITY_BY_ID[b.catalogId];
  const baseDb = b.noiseDb > 0 ? b.noiseDb : extSpec?.noiseDb ?? pwrSpec?.noiseDb ?? 0;

  if (baseDb <= 0) return 0;

  // Standby emergency diesel / gas turbines are silent when not generating power
  if ((b.kind === 'diesel_gen' || b.kind === 'gas_turbine') && b.currentLoadKw <= 0) {
    return 0;
  }

  return baseDb;
}

/**
 * Evaluates logarithmic campus acoustic propagation across the macro grid,
 * applying distance attenuation and shielding from `sound_barrier` and `green_park`
 * buildings, and compares peak perimeter dB against day/night limits.
 *
 * Uses a per-state WeakMap signature cache so unchanged layouts skip O(W*H*S) grid work.
 */
export function evaluateCampusNoise(state: SimulationState): NoiseEvalResult {
  const gridWidth = Math.max(1, state.campusWidth);
  const gridHeight = Math.max(1, state.campusHeight);

  const sources: NoiseSource[] = [];
  const shields: NoiseShield[] = [];
  const sigParts: string[] = [`${gridWidth}x${gridHeight}`];

  for (let i = 0; i < state.buildings.length; i++) {
    const b = state.buildings[i];
    if (b.constructionRemainingDays > 0 || b.health <= 0) continue;

    if (b.kind === 'sound_barrier' || b.kind === 'green_park') {
      const supportSpec = CAMPUS_SUPPORT_BY_ID[b.catalogId];
      const reductionDb =
        supportSpec?.noiseReductionDb ?? (b.kind === 'sound_barrier' ? 8 : 5);
      const w = Math.max(1, b.width);
      const h = Math.max(1, b.height);
      shields.push({
        x0: b.x,
        y0: b.y,
        x1: b.x + w,
        y1: b.y + h,
        reductionDb,
        linearFactor: Math.pow(10, -reductionDb / 10),
      });
      sigParts.push(`sh:${b.x},${b.y},${w},${h},${reductionDb}`);
      continue;
    }

    const sourceDb = resolveBuildingNoiseDb(b);
    if (sourceDb > 0) {
      const w = Math.max(1, b.width);
      const h = Math.max(1, b.height);
      sources.push({
        cx: b.x + w * 0.5,
        cy: b.y + h * 0.5,
        x0: b.x,
        y0: b.y,
        x1: b.x + w,
        y1: b.y + h,
        linearPower: Math.pow(10, sourceDb / 10),
      });
      sigParts.push(`src:${b.x},${b.y},${w},${h},${sourceDb}`);
    }
  }

  const signature = sigParts.join('|');
  const isDaytime = state.gameHour >= 7 && state.gameHour < 22;
  const activeLimitDb = isDaytime ? state.site.noiseLimitDayDb : state.site.noiseLimitNightDb;

  const cached = noiseCache.get(state);
  if (cached && cached.signature === signature) {
    state.regulation.noiseBoundaryDb = cached.boundaryDb;
    return {
      boundaryDb: cached.boundaryDb,
      noiseGrid: cached.noiseGrid,
      gridWidth: cached.gridWidth,
      gridHeight: cached.gridHeight,
      isViolating: cached.boundaryDb > activeLimitDb,
    };
  }

  const cellCount = gridWidth * gridHeight;
  const noiseGrid =
    cached && cached.noiseGrid.length === cellCount
      ? cached.noiseGrid
      : new Float32Array(cellCount);

  let boundaryDb = AMBIENT_NOISE_FLOOR_DB;
  const sourceCount = sources.length;
  const shieldCount = shields.length;

  if (sourceCount === 0) {
    noiseGrid.fill(AMBIENT_NOISE_FLOOR_DB);
  } else {
    for (let y = 0; y < gridHeight; y++) {
      const rowOff = y * gridWidth;
      const py = y + 0.5;
      const isYBoundary = y === 0 || y === gridHeight - 1;

      for (let x = 0; x < gridWidth; x++) {
        const px = x + 0.5;
        let totalLinearPower = AMBIENT_POWER_LINEAR;

        for (let s = 0; s < sourceCount; s++) {
          const src = sources[s];
          // Squared distance from cell center to nearest point on building footprint
          const dx = px < src.x0 ? src.x0 - px : px > src.x1 ? px - src.x1 : 0;
          const dy = py < src.y0 ? src.y0 - py : py > src.y1 ? py - src.y1 : 0;
          const distSq = dx * dx + dy * dy;

          // Algebraic 10^(-20*log10(dist/ref)/10) == (ref/dist)^2 == ref^2 / distSq
          let contribPower =
            distSq > REFERENCE_DIST_SQ
              ? src.linearPower * (REFERENCE_DIST_SQ / distSq)
              : src.linearPower;

          if (contribPower <= MIN_CONTRIB_LINEAR_POWER) continue;

          if (shieldCount > 0 && distSq > 0.25) {
            let shieldLinear = 1.0;
            for (let sh = 0; sh < shieldCount; sh++) {
              const shield = shields[sh];
              if (
                segmentIntersectsBox(
                  src.cx,
                  src.cy,
                  px,
                  py,
                  shield.x0,
                  shield.y0,
                  shield.x1,
                  shield.y1,
                  1.0,
                )
              ) {
                shieldLinear *= shield.linearFactor;
                if (shieldLinear <= MIN_SHIELD_LINEAR_FACTOR) {
                  shieldLinear = MIN_SHIELD_LINEAR_FACTOR;
                  break;
                }
              }
            }
            contribPower *= shieldLinear;
          }

          if (contribPower > MIN_CONTRIB_LINEAR_POWER) {
            totalLinearPower += contribPower;
          }
        }

        const cellDb = 10.0 * Math.log10(totalLinearPower);
        noiseGrid[rowOff + x] = cellDb;

        if (isYBoundary || x === 0 || x === gridWidth - 1) {
          if (cellDb > boundaryDb) boundaryDb = cellDb;
        }
      }
    }
  }

  noiseCache.set(state, {
    signature,
    gridWidth,
    gridHeight,
    boundaryDb,
    noiseGrid,
  });

  state.regulation.noiseBoundaryDb = boundaryDb;

  return {
    boundaryDb,
    noiseGrid,
    gridWidth,
    gridHeight,
    isViolating: boundaryDb > activeLimitDb,
  };
}
