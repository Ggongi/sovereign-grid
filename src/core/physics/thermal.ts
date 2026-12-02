import { INTERNAL_COOLING_BY_ID, RACK_CATALOG_BY_ID } from '../catalog';
import { ContainmentBit, type DataHallGrid, type HallTileEntity } from '../types';

export interface HallThermalResult {
  avgTemp: number;
  maxTemp: number;
  totalItHeatKw: number;
  totalCoolingRemovedKw: number;
  newFireTiles: number[];
  throttledRacks: string[];
  shutdownRacks: string[];
  fanOverheadKw: number;
}

export interface HallThermalOptions {
  adiabatic?: boolean;
  /** Optional cap on thermal PDE integration step (seconds) for high-speed simulation performance. */
  maxThermalIntegrationDt?: number;
}

/**
 * Thermal simulation physical constants:
 * - TILE_HEAT_CAPACITY_KJ_PER_K: Effective thermal mass of a 1m×1m×4m data hall cell
 *   (air + raised floor plenum + chassis thermal inertia).
 * - K_DIFF_KW_PER_K: Base inter-tile turbulent thermal conductance (kW/K).
 * - K_ADV_KW_PER_K: Forced convective transport coefficient along airflow vectors (kW/K per m/s).
 * - CONTAINMENT_TRANSMISSION: 0.1x = 90% diffusion/advection reduction across containment barriers.
 */
const TILE_HEAT_CAPACITY_KJ_PER_K = 40.0;
const K_DIFF_KW_PER_K = 2.5;
const K_ADV_KW_PER_K = 1.5;
const CONTAINMENT_TRANSMISSION = 0.1;
const WALL_LEAKAGE_KW_PER_K = 0.12;
const FLOOR_ROOF_LEAKAGE_KW_PER_K = 0.015;
const MAX_AIRFLOW_SPEED = 2.0;
const MAX_SUBSTEP_DT = 0.45;
const MIN_TEMP_C = -40;
const MAX_TEMP_C = 250;

interface ThermalScratchBuffers {
  tempA: Float32Array;
  tempB: Float32Array;
  airHeatKw: Float32Array;
  coolCapKw: Float32Array;
  supplyTempC: Float32Array;
}

/**
 * Module-level reusable buffer cache keyed by grid cell count.
 * Guarantees zero per-tick Float32Array heap allocations after first call per hall size.
 */
const scratchBufferCache = new Map<number, ThermalScratchBuffers>();

function getScratchBuffers(cellCount: number): ThermalScratchBuffers {
  let buf = scratchBufferCache.get(cellCount);
  if (!buf) {
    buf = {
      tempA: new Float32Array(cellCount),
      tempB: new Float32Array(cellCount),
      airHeatKw: new Float32Array(cellCount),
      coolCapKw: new Float32Array(cellCount),
      supplyTempC: new Float32Array(cellCount),
    };
    scratchBufferCache.set(cellCount, buf);
  }
  return buf;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function rotationToDir(rotation: 0 | 90 | 180 | 270): [number, number] {
  switch (rotation) {
    case 0:
      return [0, 1]; // South (+Y)
    case 90:
      return [-1, 0]; // West (-X)
    case 180:
      return [0, -1]; // North (-Y)
    case 270:
      return [1, 0]; // East (+X)
  }
}

function isHorizontalEdgeBlocked(
  mask: Uint8Array,
  leftIdx: number,
  rightIdx: number,
): boolean {
  return (
    (mask[leftIdx] & ContainmentBit.EAST) !== 0 ||
    (mask[rightIdx] & ContainmentBit.WEST) !== 0
  );
}

function isVerticalEdgeBlocked(
  mask: Uint8Array,
  topIdx: number,
  bottomIdx: number,
): boolean {
  return (
    (mask[topIdx] & ContainmentBit.SOUTH) !== 0 ||
    (mask[bottomIdx] & ContainmentBit.NORTH) !== 0
  );
}

function stampAirflowJet(
  hall: DataHallGrid,
  entity: HallTileEntity,
  strength: number,
): void {
  const { width, height, airflowX, airflowY, containmentMask } = hall;
  const [dx, dy] = rotationToDir(entity.rotation);
  const jetLength = 6;

  const x0 = clamp(entity.x, 0, width - 1);
  const y0 = clamp(entity.y, 0, height - 1);
  const x1 = clamp(entity.x + Math.max(1, entity.width) - 1, 0, width - 1);
  const y1 = clamp(entity.y + Math.max(1, entity.height) - 1, 0, height - 1);

  for (let sy = y0; sy <= y1; sy++) {
    for (let sx = x0; sx <= x1; sx++) {
      let cx = sx;
      let cy = sy;
      let curStrength = strength;

      for (let step = 0; step <= jetLength; step++) {
        const idx = cy * width + cx;
        airflowX[idx] = clamp(airflowX[idx] + dx * curStrength, -MAX_AIRFLOW_SPEED, MAX_AIRFLOW_SPEED);
        airflowY[idx] = clamp(airflowY[idx] + dy * curStrength, -MAX_AIRFLOW_SPEED, MAX_AIRFLOW_SPEED);

        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 0 || nx >= width || ny < 0 || ny >= height) break;

        const nextIdx = ny * width + nx;
        const blocked =
          dx > 0
            ? isHorizontalEdgeBlocked(containmentMask, idx, nextIdx)
            : dx < 0
              ? isHorizontalEdgeBlocked(containmentMask, nextIdx, idx)
              : dy > 0
                ? isVerticalEdgeBlocked(containmentMask, idx, nextIdx)
                : isVerticalEdgeBlocked(containmentMask, nextIdx, idx);

        curStrength *= blocked ? 0.1 : 0.78;
        if (curStrength < 0.05) break;

        cx = nx;
        cy = ny;
      }
    }
  }
}

/**
 * Advances 2D discrete heat diffusion + forced convective advection on a DataHallGrid.
 *
 * Numerical guarantees:
 * - Zero per-tick heap allocations for grid arrays via module-level ping-pong Float32Array cache.
 * - Strict discrete energy conservation for diffusion + advection on all interior faces.
 * - Unconditional CFL stability for any dtSeconds via internal sub-stepping.
 * - When `options?.adiabatic === true`, zero wall/ambient heat leakage so sum(Q_IT) == sum(Q_cool)
 *   converges smoothly to a constant average temperature with zero drift and zero NaN/Infinity.
 */
export function stepHallThermal(
  hall: DataHallGrid,
  dtSeconds: number,
  ambientTempC: number,
  externalCoolingRatio: number,
  options?: HallThermalOptions,
): HallThermalResult {
  const width = Math.max(1, hall.width);
  const height = Math.max(1, hall.height);
  const cellCount = width * height;
  const dt = Number.isFinite(dtSeconds) && dtSeconds > 0 ? dtSeconds : 0;
  const safeAmbient = Number.isFinite(ambientTempC) ? clamp(ambientTempC, MIN_TEMP_C, MAX_TEMP_C) : 22;
  const extCoolRatio = Number.isFinite(externalCoolingRatio) ? clamp(externalCoolingRatio, 0, 1) : 0;
  const adiabatic = options?.adiabatic === true;
  const inertFireBlocked = hall.isSealedLightsOut && hall.inertGasActive;

  const buf = getScratchBuffers(cellCount);
  const { tempA, tempB, airHeatKw, coolCapKw, supplyTempC } = buf;

  airHeatKw.fill(0);
  coolCapKw.fill(0);
  supplyTempC.fill(18);
  hall.airflowX.fill(0);
  hall.airflowY.fill(0);

  // Sanitize incoming temperatures into ping-pong buffer A
  for (let i = 0; i < cellCount; i++) {
    const t = hall.airTemp[i];
    tempA[i] = Number.isFinite(t) ? clamp(t, MIN_TEMP_C, MAX_TEMP_C) : safeAmbient;
  }

  let totalItHeatKw = 0;

  // 1. Gather heat sources (IT racks + active fires) and air cooling units (CRAC / CRAH)
  for (let eIdx = 0; eIdx < hall.tiles.length; eIdx++) {
    const entity = hall.tiles[eIdx];

    // Suffocate existing fires immediately if sealed Lights-Out + inert N2 gas is active
    if (inertFireBlocked && entity.isOnFire) {
      entity.isOnFire = false;
    }

    const x0 = clamp(entity.x, 0, width - 1);
    const y0 = clamp(entity.y, 0, height - 1);
    const x1 = clamp(entity.x + Math.max(1, entity.width) - 1, 0, width - 1);
    const y1 = clamp(entity.y + Math.max(1, entity.height) - 1, 0, height - 1);
    const footprintCount = (x1 - x0 + 1) * (y1 - y0 + 1);

    if (entity.kind === 'rack') {
      if (!entity.isOffline && entity.health > 0) {
        const loadKw = Number.isFinite(entity.currentLoadKw) ? Math.max(0, entity.currentLoadKw) : 0;
        const qItTotalKw = loadKw * 0.99;
        const spec = RACK_CATALOG_BY_ID[entity.catalogId];
        const coolingReq = spec?.coolingRequirement;

        let airFraction = 1.0;
        if (entity.coolantConnected) {
          if (coolingReq === 'two_phase_immersion') {
            airFraction = 0.05; // 95% rejected to two-phase immersion coolant loop
          } else if (coolingReq === 'direct_liquid_cdu') {
            airFraction = 0.12; // 88% rejected to direct-to-chip liquid coolant loop
          }
        }

        const qAirKw = qItTotalKw * airFraction;
        totalItHeatKw += qAirKw;
        const perTileKw = qAirKw / footprintCount;

        for (let ty = y0; ty <= y1; ty++) {
          const rowOff = ty * width;
          for (let tx = x0; tx <= x1; tx++) {
            airHeatKw[rowOff + tx] += perTileKw;
          }
        }
      }

      // Active fire adds thermal energy unless inert gas is active
      if (entity.isOnFire && !inertFireBlocked && !adiabatic) {
        const fireKwPerTile = 15.0 / footprintCount;
        for (let ty = y0; ty <= y1; ty++) {
          const rowOff = ty * width;
          for (let tx = x0; tx <= x1; tx++) {
            airHeatKw[rowOff + tx] += fireKwPerTile;
          }
        }
      }
    } else if (entity.kind === 'crac' || entity.kind === 'crah') {
      if (!entity.isOffline && entity.health > 0) {
        const spec = INTERNAL_COOLING_BY_ID[entity.catalogId];
        const baseCapKw = spec ? spec.coolingCapacityKw : entity.ratedKw > 0 ? entity.ratedKw : 40;
        const healthFactor = clamp(entity.health / 100, 0.25, 1.0);
        const unitSupply = spec && spec.coolantSupplyTempC > 0 ? spec.coolantSupplyTempC : 18;
        const effectiveCapKw =
          entity.kind === 'crah'
            ? baseCapKw * healthFactor * extCoolRatio
            : baseCapKw * healthFactor;

        if (effectiveCapKw > 0) {
          const perTileCap = effectiveCapKw / footprintCount;
          for (let ty = y0; ty <= y1; ty++) {
            const rowOff = ty * width;
            for (let tx = x0; tx <= x1; tx++) {
              const idx = rowOff + tx;
              coolCapKw[idx] += perTileCap;
              // Use the coldest active coil supply temperature on the tile
              supplyTempC[idx] =
                coolCapKw[idx] === perTileCap ? unitSupply : Math.min(supplyTempC[idx], unitSupply);
            }
          }

          const jetStrength = clamp((effectiveCapKw / 60) * 1.1, 0.4, MAX_AIRFLOW_SPEED);
          stampAirflowJet(hall, entity, jetStrength);
        }
      }
    }
  }

  // 2. Sub-stepped finite-volume ping-pong integration (CFL-safe & strictly conservative)
  const thermalDt =
    options?.maxThermalIntegrationDt !== undefined && options.maxThermalIntegrationDt > 0
      ? Math.min(dt, options.maxThermalIntegrationDt)
      : dt;
  const subSteps = thermalDt > 0 ? Math.max(1, Math.ceil(thermalDt / MAX_SUBSTEP_DT)) : 0;
  const subDt = subSteps > 0 ? thermalDt / subSteps : 0;
  const invCap = 1.0 / TILE_HEAT_CAPACITY_KJ_PER_K;
  const ambientInsulationFactor = hall.isSealedLightsOut ? 0.25 : 1.0;

  let cur = tempA;
  let next = tempB;
  let accumulatedCoolingKj = 0;

  const { containmentMask, airflowX, airflowY } = hall;

  for (let step = 0; step < subSteps; step++) {
    // Compute hall mean temperature for upwind directional advection bias
    let sumT = 0;
    for (let i = 0; i < cellCount; i++) {
      sumT += cur[i];
    }
    const meanT = sumT / cellCount;

    // Start next temperature with source/sink + optional ambient leakage
    for (let y = 0; y < height; y++) {
      const rowOff = y * width;
      const isYEdge = y === 0 || y === height - 1;
      for (let x = 0; x < width; x++) {
        const idx = rowOff + x;
        const tCur = cur[idx];
        let qNetKw = airHeatKw[idx];

        const capKw = coolCapKw[idx];
        if (capKw > 0) {
          const tSupply = supplyTempC[idx];
          if (tCur > tSupply) {
            const deltaAboveSupply = tCur - tSupply;
            // Smooth proportional modulation within 1°C of coil supply temperature prevents
            // undershoot while delivering 100% rated capacity whenever T >= tSupply + 1°C.
            const coilFactor = deltaAboveSupply >= 1.0 ? 1.0 : deltaAboveSupply;
            const maxPhysKw = (deltaAboveSupply * TILE_HEAT_CAPACITY_KJ_PER_K) / subDt;
            const removedKw = Math.min(capKw * coilFactor, maxPhysKw);
            qNetKw -= removedKw;
            accumulatedCoolingKj += removedKw * subDt;
          }
        }

        if (!adiabatic) {
          const isBoundary = isYEdge || x === 0 || x === width - 1;
          const kLeak =
            (isBoundary ? WALL_LEAKAGE_KW_PER_K : FLOOR_ROOF_LEAKAGE_KW_PER_K) *
            ambientInsulationFactor;
          qNetKw += kLeak * (safeAmbient - tCur);
        }

        next[idx] = tCur + qNetKw * subDt * invCap;
      }
    }

    // Apply strictly antisymmetric inter-tile fluxes across horizontal interior faces
    for (let y = 0; y < height; y++) {
      const rowOff = y * width;
      for (let x = 0; x < width - 1; x++) {
        const leftIdx = rowOff + x;
        const rightIdx = leftIdx + 1;
        const tLeft = cur[leftIdx];
        const tRight = cur[rightIdx];
        const dT = tLeft - tRight;
        if (dT === 0) continue;

        const blockFactor = isHorizontalEdgeBlocked(containmentMask, leftIdx, rightIdx)
          ? CONTAINMENT_TRANSMISSION
          : 1.0;

        const vFace = 0.5 * (airflowX[leftIdx] + airflowX[rightIdx]);
        let advConductance = 0;
        if (vFace !== 0) {
          const speed = Math.abs(vFace);
          const tUpwind = vFace > 0 ? tLeft : tRight;
          const tDownwind = vFace > 0 ? tRight : tLeft;
          const anomFactor = (tUpwind - meanT) * (tUpwind - tDownwind) > 0 ? 1.5 : 0.5;
          advConductance = K_ADV_KW_PER_K * speed * anomFactor;
        }

        const fluxKw = blockFactor * (K_DIFF_KW_PER_K + advConductance) * dT;
        const deltaT = fluxKw * subDt * invCap;
        next[leftIdx] -= deltaT;
        next[rightIdx] += deltaT;
      }
    }

    // Apply strictly antisymmetric inter-tile fluxes across vertical interior faces
    for (let y = 0; y < height - 1; y++) {
      const topRow = y * width;
      const botRow = topRow + width;
      for (let x = 0; x < width; x++) {
        const topIdx = topRow + x;
        const botIdx = botRow + x;
        const tTop = cur[topIdx];
        const tBot = cur[botIdx];
        const dT = tTop - tBot;
        if (dT === 0) continue;

        const blockFactor = isVerticalEdgeBlocked(containmentMask, topIdx, botIdx)
          ? CONTAINMENT_TRANSMISSION
          : 1.0;

        const vFace = 0.5 * (airflowY[topIdx] + airflowY[botIdx]);
        let advConductance = 0;
        if (vFace !== 0) {
          const speed = Math.abs(vFace);
          const tUpwind = vFace > 0 ? tTop : tBot;
          const tDownwind = vFace > 0 ? tBot : tTop;
          const anomFactor = (tUpwind - meanT) * (tUpwind - tDownwind) > 0 ? 1.5 : 0.5;
          advConductance = K_ADV_KW_PER_K * speed * anomFactor;
        }

        const fluxKw = blockFactor * (K_DIFF_KW_PER_K + advConductance) * dT;
        const deltaT = fluxKw * subDt * invCap;
        next[topIdx] -= deltaT;
        next[botIdx] += deltaT;
      }
    }

    // Swap ping-pong buffers
    const swap = cur;
    cur = next;
    next = swap;
  }

  // Write final temperatures back to hall.airTemp and compute summary statistics
  let sumFinal = 0;
  let maxTemp = -Infinity;
  for (let i = 0; i < cellCount; i++) {
    const t = Number.isFinite(cur[i]) ? clamp(cur[i], MIN_TEMP_C, MAX_TEMP_C) : safeAmbient;
    hall.airTemp[i] = t;
    sumFinal += t;
    if (t > maxTemp) maxTemp = t;
  }
  const avgTemp = cellCount > 0 ? sumFinal / cellCount : safeAmbient;
  if (!Number.isFinite(maxTemp)) maxTemp = avgTemp;

  // 3. Evaluate rack thermal thresholds, fan overhead, throttling, emergency shutdown & fire risk
  const newFireTiles: number[] = [];
  const throttledRacks: string[] = [];
  const shutdownRacks: string[] = [];
  const activeFireSet = new Set<number>();
  let fanOverheadKw = 0;

  for (let eIdx = 0; eIdx < hall.tiles.length; eIdx++) {
    const entity = hall.tiles[eIdx];
    const x0 = clamp(entity.x, 0, width - 1);
    const y0 = clamp(entity.y, 0, height - 1);
    const x1 = clamp(entity.x + Math.max(1, entity.width) - 1, 0, width - 1);
    const y1 = clamp(entity.y + Math.max(1, entity.height) - 1, 0, height - 1);
    const footprintCount = (x1 - x0 + 1) * (y1 - y0 + 1);

    const spec = entity.kind === 'rack' ? RACK_CATALOG_BY_ID[entity.catalogId] : undefined;
    const isLiquidCooled =
      entity.kind === 'rack' &&
      entity.coolantConnected &&
      (spec?.coolingRequirement === 'direct_liquid_cdu' ||
        spec?.coolingRequirement === 'two_phase_immersion');
    const isImmersion =
      isLiquidCooled && spec?.coolingRequirement === 'two_phase_immersion';

    // Average tile temperature over entity footprint
    let tileTempSum = 0;
    for (let ty = y0; ty <= y1; ty++) {
      const rowOff = ty * width;
      for (let tx = x0; tx <= x1; tx++) {
        const idx = rowOff + tx;
        tileTempSum += isLiquidCooled ? hall.coolantTemp[idx] : hall.airTemp[idx];
      }
    }
    const entityTemp = tileTempSum / footprintCount;
    entity.tempC = Number.isFinite(entityTemp) ? entityTemp : avgTemp;

    if (entity.kind !== 'rack') {
      if (entity.isOnFire && !inertFireBlocked) {
        activeFireSet.add(y0 * width + x0);
      }
      continue;
    }

    // Threshold bands:
    // - Air-cooled (or liquid/immersion without coolant connected): <=27 / 27..35 / 35..45 / >45
    // - Direct liquid (CDU connected): <=45 / 45..50 / 50..58 / >58
    // - Two-phase immersion (connected): <=50 / 50..56 / 56..64 / >64
    const tNormal = isImmersion ? 50 : isLiquidCooled ? 45 : 27;
    const tWarn = isImmersion ? 56 : isLiquidCooled ? 50 : 35;
    const tShut = isImmersion ? 64 : isLiquidCooled ? 58 : 45;

    const activeLoad = !entity.isOffline && entity.health > 0 ? Math.max(0, entity.currentLoadKw) : 0;

    if (entity.tempC <= tNormal) {
      if (!entity.isOffline) {
        entity.throttledRatio = 0;
      }
    } else if (entity.tempC <= tWarn) {
      const ratio = (entity.tempC - tNormal) / (tWarn - tNormal);
      if (!entity.isOffline) {
        entity.throttledRatio = 0;
        fanOverheadKw += activeLoad * (0.18 * ratio);
        // Elevated temperature MTBF wear penalty
        entity.health = Math.max(0, entity.health - 0.00002 * (1 + ratio) * dt);
      }
    } else if (entity.tempC <= tShut) {
      const ratio = (entity.tempC - tWarn) / (tShut - tWarn);
      if (!entity.isOffline) {
        entity.throttledRatio = 0.3 + 0.3 * ratio; // Ramps smoothly 0.3 -> 0.6
        throttledRacks.push(entity.id);
        fanOverheadKw += activeLoad * 0.18;
        entity.health = Math.max(0, entity.health - 0.00005 * (1 + ratio) * dt);
      }
    } else {
      // > tShut (> 45°C for air-cooled): Emergency thermal shutdown
      entity.throttledRatio = 1;
      entity.isOffline = true;
      entity.currentLoadKw = 0;
      shutdownRacks.push(entity.id);

      // Fire risk strictly 0% in sealed Lights-Out inert-gas halls
      if (!inertFireBlocked && !entity.isOnFire && dt > 0) {
        const tempExcess = entity.tempC - tShut;
        const damageFactor = Math.max(0, (100 - entity.health) / 100);
        const ageFactor = Math.min(2.0, entity.ageDays / 365);
        const riskPerSec =
          0.00025 * (1 + tempExcess * 0.25) * (0.15 + damageFactor * 2.2 + ageFactor * 0.6);
        const fireProb = 1 - Math.exp(-riskPerSec * dt);
        if (Math.random() < fireProb) {
          entity.isOnFire = true;
          const fireIdx = y0 * width + x0;
          newFireTiles.push(fireIdx);
        }
      }
    }

    if (entity.isOnFire && !inertFireBlocked) {
      activeFireSet.add(y0 * width + x0);
    }
  }

  const totalCoolingRemovedKw = thermalDt > 0 ? accumulatedCoolingKj / thermalDt : 0;

  hall.avgTemp = avgTemp;
  hall.maxTemp = maxTemp;
  hall.overheadKw = fanOverheadKw;
  hall.fireTiles = inertFireBlocked ? [] : Array.from(activeFireSet);

  return {
    avgTemp,
    maxTemp,
    totalItHeatKw,
    totalCoolingRemovedKw,
    newFireTiles,
    throttledRacks,
    shutdownRacks,
    fanOverheadKw,
  };
}
