import {
  EXTERNAL_COOLING_BY_ID,
  INTERNAL_COOLING_BY_ID,
  RACK_CATALOG_BY_ID,
} from '../catalog';
import type {
  CampusBuilding,
  DataHallGrid,
  ExternalCoolingCatalogItem,
  HallTileEntity,
  SimulationState,
} from '../types';

export interface CoolingWaterResult {
  hallCoolingRatios: Record<string, number>;
  totalCoolingPowerKw: number;
  waterUsedLiters: number;
  campusWue: number;
  newLeakTiles: Array<{ hallId: string; tileIdx: number; entityId: string }>;
  districtHeatingMwh: number;
}

interface PlantDispatchCandidate {
  building: CampusBuilding;
  spec: ExternalCoolingCatalogItem;
  priority: number;
  effectiveRejectionKw: number;
  effectivePowerKw: number;
  waterLPerKwh: number;
}

const EXTERNAL_COOLING_KINDS = new Set<CampusBuilding['kind']>([
  'air_chiller',
  'centrifugal_tower',
  'economizer',
  'dry_cooler',
  'seawater_hx',
  'district_heating',
]);

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function isEntityOperational(entity: HallTileEntity): boolean {
  return !entity.isOffline && !entity.isOnFire && entity.health > 0;
}

/**
 * Evaluates external campus heat-rejection plants (wet-bulb / dry-bulb / economizer / dry cooler /
 * seawater / district heating), updates hall coolant pipe connectivity, pressure drop, coolant
 * temperature, and leak risks, and computes campus WUE.
 */
export function stepCoolingAndWater(
  state: SimulationState,
  dtSeconds: number,
): CoolingWaterResult {
  const dt = Number.isFinite(dtSeconds) && dtSeconds > 0 ? dtSeconds : 0;
  const dtHours = dt / 3600;
  const { weather, site, regulation, research } = state;

  const hasImmersionBonus = research.unlockedTechIds.includes('tech_k4_immersion');
  const hasAiCoolingOpt = research.unlockedTechIds.includes('tech_a3_ai_ops');
  const techEfficiencyBonus = hasImmersionBonus ? 1.15 : 1.0;
  const aiPowerMultiplier = hasAiCoolingOpt ? 0.9 : 1.0;
  const waterQuota = clamp(regulation.waterQuotaRatio, 0, 1);

  const halls = Object.values(state.halls);

  // 1. Estimate per-hall external heat rejection demand & weighted coolant return temperature
  const hallExternalDemandKw: Record<string, number> = {};
  const hallInternalPowerKw: Record<string, number> = {};
  let totalCampusExternalDemandKw = 0;
  let totalItKw = 0;
  let weightedReturnTempSum = 0;
  let weightedReturnKwSum = 0;

  for (const hall of halls) {
    let crahCapKw = 0;
    let cduCapKw = 0;
    let immersionCapKw = 0;
    let airItKw = 0;
    let liquidItKw = 0;
    let immersionItKw = 0;
    let internalPower = 0;

    for (const tile of hall.tiles) {
      if (tile.kind === 'rack' && !tile.isOffline && tile.health > 0) {
        const load = Math.max(0, tile.currentLoadKw);
        totalItKw += load;
        const spec = RACK_CATALOG_BY_ID[tile.catalogId];
        if (spec?.coolingRequirement === 'two_phase_immersion' && tile.coolantConnected) {
          immersionItKw += load;
        } else if (spec?.coolingRequirement === 'direct_liquid_cdu' && tile.coolantConnected) {
          liquidItKw += load;
        } else {
          airItKw += load;
        }
      } else if (tile.kind === 'crac' && isEntityOperational(tile)) {
        const spec = INTERNAL_COOLING_BY_ID[tile.catalogId];
        if (spec) {
          const util = clamp(airItKw / Math.max(1, spec.coolingCapacityKw), 0.25, 1);
          internalPower += spec.ratedPowerKw * (0.35 + 0.65 * util) * aiPowerMultiplier;
        }
      } else if (tile.kind === 'crah' && isEntityOperational(tile)) {
        const spec = INTERNAL_COOLING_BY_ID[tile.catalogId];
        if (spec) {
          crahCapKw += spec.coolingCapacityKw * clamp(tile.health / 100, 0.25, 1);
          internalPower += spec.ratedPowerKw * 0.7 * aiPowerMultiplier;
        }
      } else if (tile.kind === 'cdu' && isEntityOperational(tile)) {
        const spec = INTERNAL_COOLING_BY_ID[tile.catalogId];
        if (spec) {
          cduCapKw += spec.coolingCapacityKw * clamp(tile.health / 100, 0.25, 1);
          internalPower += spec.ratedPowerKw * 0.65 * aiPowerMultiplier;
        }
      } else if (tile.kind === 'immersion_hx' && isEntityOperational(tile)) {
        const spec = INTERNAL_COOLING_BY_ID[tile.catalogId];
        if (spec) {
          immersionCapKw += spec.coolingCapacityKw * clamp(tile.health / 100, 0.25, 1);
          internalPower += spec.ratedPowerKw * 0.6 * aiPowerMultiplier;
        }
      }
    }

    // Heat demanded from campus external heat-rejection loop by this hall
    const crahHeatKw = crahCapKw > 0 ? Math.min(crahCapKw, Math.max(airItKw * 0.99, crahCapKw * 0.15)) : 0;
    const cduHeatKw = cduCapKw > 0 ? Math.min(cduCapKw, Math.max(liquidItKw * 0.88, cduCapKw * 0.08)) : 0;
    const immHeatKw =
      immersionCapKw > 0
        ? Math.min(immersionCapKw, Math.max(immersionItKw * 0.95, immersionCapKw * 0.08))
        : 0;

    const hallDemand = crahHeatKw + cduHeatKw + immHeatKw;
    hallExternalDemandKw[hall.hallId] = hallDemand;
    hallInternalPowerKw[hall.hallId] = internalPower;
    totalCampusExternalDemandKw += hallDemand;

    // Return water temperatures: CRAH ~20°C, CDU ~40°C, Immersion ~50°C
    if (crahHeatKw > 0) {
      weightedReturnTempSum += crahHeatKw * 20;
      weightedReturnKwSum += crahHeatKw;
    }
    if (cduHeatKw > 0) {
      weightedReturnTempSum += cduHeatKw * 40;
      weightedReturnKwSum += cduHeatKw;
    }
    if (immHeatKw > 0) {
      weightedReturnTempSum += immHeatKw * 50;
      weightedReturnKwSum += immHeatKw;
    }
  }

  const avgReturnTempC =
    weightedReturnKwSum > 0 ? weightedReturnTempSum / weightedReturnKwSum : 22;

  // 2. Evaluate all operational external cooling plants on campus
  const candidates: PlantDispatchCandidate[] = [];
  let totalExternalCapacityKw = 0;

  for (const b of state.buildings) {
    if (!EXTERNAL_COOLING_KINDS.has(b.kind)) continue;

    const operational =
      b.constructionRemainingDays <= 0 &&
      !b.isOffline &&
      !b.isTripped &&
      !b.isOnFire &&
      b.health > 0;

    if (!operational) {
      b.currentLoadKw = 0;
      continue;
    }

    const spec = EXTERNAL_COOLING_BY_ID[b.catalogId];
    if (!spec) {
      b.currentLoadKw = 0;
      continue;
    }

    if (spec.coastalOnly && !site.seawaterAvailable) {
      b.currentLoadKw = 0;
      continue;
    }

    const healthFactor = clamp(b.health / 100, 0.2, 1.0);
    let effectiveRejectionKw = spec.heatRejectionKw * healthFactor * techEfficiencyBonus;
    let effectivePowerKw = spec.ratedPowerKw * aiPowerMultiplier;
    let waterLPerKwh = spec.waterUseLPerKwh;
    let priority = 5;

    switch (spec.kind) {
      case 'district_heating': {
        // Thrives in cool seasons and with high-temp liquid/immersion waste heat
        const seasonMult =
          weather.season === 'winter'
            ? 1.2
            : weather.season === 'summer'
              ? avgReturnTempC >= 38
                ? 0.95
                : 0.7
              : 1.0;
        effectiveRejectionKw *= seasonMult;
        waterLPerKwh = 0;
        priority = 1; // Dispatch first for free heat rejection + revenue + community trust
        break;
      }

      case 'economizer': {
        // Huge COP boost when wetBulbC < 15°C (free cooling mode)
        if (weather.wetBulbC < 15) {
          effectiveRejectionKw *= 1.15;
          effectivePowerKw *= 0.2; // 5x COP boost in free-cooling regime
          waterLPerKwh = 0.05 * waterQuota;
          priority = 2;
        } else if (weather.wetBulbC < 25) {
          const frac = (weather.wetBulbC - 15) / 10;
          effectiveRejectionKw *= 1.0 - 0.5 * frac;
          effectivePowerKw *= 0.5 + 0.5 * frac;
          waterLPerKwh = spec.waterUseLPerKwh * waterQuota;
          priority = 4;
        } else {
          effectiveRejectionKw *= 0.35;
          waterLPerKwh = spec.waterUseLPerKwh * waterQuota;
          priority = 6;
        }
        break;
      }

      case 'seawater_hx': {
        // Coastal unlimited seawater heat sink, 0 freshwater WUE
        effectiveRejectionKw *= 1.05;
        waterLPerKwh = 0;
        priority = 2;
        break;
      }

      case 'dry_cooler': {
        // Zero water (WUE = 0); thrives with high-temp return water (40-50°C) vs dryBulbC
        const deltaT = avgReturnTempC - weather.dryBulbC;
        if (deltaT >= 15) {
          const bonus = clamp(1.0 + (deltaT - 15) * 0.015, 1.0, 1.35);
          effectiveRejectionKw *= bonus;
          effectivePowerKw *= 0.55; // Low fan speed due to large delta-T
        } else if (deltaT >= 5) {
          const frac = (deltaT - 5) / 10;
          effectiveRejectionKw *= 0.6 + 0.4 * frac;
          effectivePowerKw *= 1.0 - 0.3 * frac;
        } else {
          effectiveRejectionKw *= clamp(0.35 + Math.max(0, deltaT) * 0.05, 0.35, 0.6);
          effectivePowerKw *= 1.2;
        }
        waterLPerKwh = 0;
        priority = 3;
        break;
      }

      case 'centrifugal_tower': {
        // Wet-bulb evaporative cooling: penalized by humid sites, heat dome, and drought quota
        const wbFactor = clamp(1.1 - Math.max(0, weather.wetBulbC - 18) * 0.02, 0.55, 1.15);
        const siteEvapFactor = clamp(1.0 - site.evaporativeCoolingPenalty, 0.25, 1.0);
        const heatDomeFactor = weather.heatDomeActive ? 0.65 : 1.0;
        effectiveRejectionKw *= wbFactor * siteEvapFactor * heatDomeFactor * waterQuota;
        effectivePowerKw *= clamp(1.0 / Math.max(0.55, wbFactor), 0.9, 1.4);
        waterLPerKwh = spec.waterUseLPerKwh; // 1.8 L/kWh
        priority = 4;
        break;
      }

      case 'air_chiller': {
        // Dry-bulb air-cooled chiller: 0 water, degrades in hot dry-bulb weather
        const dryFactor = clamp(1.0 - Math.max(0, weather.dryBulbC - 25) * 0.015, 0.55, 1.15);
        effectiveRejectionKw *= dryFactor;
        effectivePowerKw *= clamp(1.0 / dryFactor, 0.85, 1.5);
        waterLPerKwh = 0;
        priority = 5;
        break;
      }
    }

    if (effectiveRejectionKw > 0) {
      totalExternalCapacityKw += effectiveRejectionKw;
      candidates.push({
        building: b,
        spec,
        priority,
        effectiveRejectionKw,
        effectivePowerKw,
        waterLPerKwh,
      });
    } else {
      b.currentLoadKw = 0;
    }
  }

  // Dispatch lowest-cost / zero-water plants first to meet campus external heat demand
  candidates.sort((a, b) => a.priority - b.priority);

  let remainingHeatDemandKw = totalCampusExternalDemandKw;
  let externalCoolingPowerKw = 0;
  let totalWaterLitersPerHour = 0;
  let districtHeatingRejectedKw = 0;

  for (const c of candidates) {
    if (remainingHeatDemandKw <= 0) {
      // Idle standby pump/fan draw (tiny fraction if plant is online with no external heat demand)
      c.building.currentLoadKw = 0;
      continue;
    }

    const rejectedKw = Math.min(c.effectiveRejectionKw, remainingHeatDemandKw);
    const utilization = clamp(rejectedKw / c.effectiveRejectionKw, 0, 1);
    const powerDrawKw = c.effectivePowerKw * (0.15 + 0.85 * utilization);

    c.building.currentLoadKw = powerDrawKw;
    externalCoolingPowerKw += powerDrawKw;
    totalWaterLitersPerHour += rejectedKw * c.waterLPerKwh;

    if (c.spec.kind === 'district_heating') {
      districtHeatingRejectedKw += rejectedKw;
    }

    remainingHeatDemandKw -= rejectedKw;
  }

  const campusExternalCoolingRatio =
    totalCampusExternalDemandKw > 0
      ? clamp(totalExternalCapacityKw / totalCampusExternalDemandKw, 0, 1)
      : totalExternalCapacityKw > 0
        ? 1
        : 0;

  // 3. Update each hall's coolant network (BFS connectivity, pressure drop, temp, leak risk)
  const hallCoolingRatios: Record<string, number> = {};
  const newLeakTiles: Array<{ hallId: string; tileIdx: number; entityId: string }> = [];
  let totalInternalCoolingPowerKw = 0;

  for (const hall of halls) {
    const hallDemand = hallExternalDemandKw[hall.hallId] ?? 0;
    const hallRatio =
      hallDemand > 0 ? campusExternalCoolingRatio : totalExternalCapacityKw > 0 ? 1 : 0;
    hallCoolingRatios[hall.hallId] = hallRatio;

    const internalPower = hallInternalPowerKw[hall.hallId] ?? 0;
    totalInternalCoolingPowerKw += internalPower;

    const externalSharePower =
      totalCampusExternalDemandKw > 0
        ? externalCoolingPowerKw * (hallDemand / totalCampusExternalDemandKw)
        : halls.length > 0
          ? externalCoolingPowerKw / halls.length
          : 0;

    hall.coolingLoadKw = internalPower + externalSharePower;

    stepHallCoolantNetwork(hall, hallRatio, dt, weather.polarVortexActive, newLeakTiles);
  }

  const totalCoolingPowerKw = totalInternalCoolingPowerKw + externalCoolingPowerKw;
  const waterUsedLiters = totalWaterLitersPerHour * dtHours;
  const districtHeatingMwh = (districtHeatingRejectedKw * dtHours) / 1000;
  const campusWue =
    totalWaterLitersPerHour > 0 ? totalWaterLitersPerHour / Math.max(1, totalItKw) : 0;

  state.campusWue = Number.isFinite(campusWue) ? campusWue : 0;

  return {
    hallCoolingRatios,
    totalCoolingPowerKw,
    waterUsedLiters,
    campusWue: state.campusWue,
    newLeakTiles,
    districtHeatingMwh,
  };
}

/**
 * Traces coolant connectivity from active CDU & immersion_hx units along coolant_pipe tiles
 * to liquid/immersion racks, updates coolantFlow, coolantTemp, pipeLeakMask, and leakTiles.
 */
function stepHallCoolantNetwork(
  hall: DataHallGrid,
  hallCoolingRatio: number,
  dtSeconds: number,
  polarVortexActive: boolean,
  newLeakTiles: Array<{ hallId: string; tileIdx: number; entityId: string }>,
): void {
  const width = Math.max(1, hall.width);
  const height = Math.max(1, hall.height);
  const cellCount = width * height;

  // Map tile indices that have coolant conduits (pipes, CDU, immersion_hx)
  const conduitMask = new Uint8Array(cellCount);
  const tileLeakPenalty = new Uint8Array(cellCount);
  const tileRackCoolantHeatKw = new Float32Array(cellCount);

  // BFS queue arrays
  const dist = new Int16Array(cellCount);
  dist.fill(-1);
  const sourceSupplyTemp = new Float32Array(cellCount);
  sourceSupplyTemp.fill(35);
  const sourceHealth = new Float32Array(cellCount);
  sourceHealth.fill(1);
  const queue: number[] = [];

  hall.pipeLeakMask.fill(0);
  const activeLeakTileSet = new Set<number>();

  // Pass 1: Identify coolant conduits, seed BFS from active CDU / immersion_hx, and evaluate leak risk
  for (const entity of hall.tiles) {
    const x0 = clamp(entity.x, 0, width - 1);
    const y0 = clamp(entity.y, 0, height - 1);
    const x1 = clamp(entity.x + Math.max(1, entity.width) - 1, 0, width - 1);
    const y1 = clamp(entity.y + Math.max(1, entity.height) - 1, 0, height - 1);

    const isCoolantInfra =
      entity.kind === 'coolant_pipe' ||
      entity.kind === 'cdu' ||
      entity.kind === 'immersion_hx' ||
      entity.kind === 'crah';

    if (isCoolantInfra) {
      // Evaluate new leak risk when pipe/CDU/immersion/CRAH health < 30
      if (!entity.hasLeak && entity.health < 30 && dtSeconds > 0) {
        const spec = INTERNAL_COOLING_BY_ID[entity.catalogId];
        const basePerDay = spec ? Math.max(0.0005, spec.baseLeakRiskPerDay) : 0.001;
        const severity = clamp((30 - entity.health) / 30, 0.05, 1.0);
        const freezeMult = polarVortexActive ? 2.5 : 1.0;
        const leakRatePerSec = (basePerDay * (1 + severity * 18) * freezeMult) / 86400;
        const leakProb = 1 - Math.exp(-leakRatePerSec * dtSeconds);

        if (Math.random() < leakProb) {
          entity.hasLeak = true;
          const leakIdx = y0 * width + x0;
          newLeakTiles.push({
            hallId: hall.hallId,
            tileIdx: leakIdx,
            entityId: entity.id,
          });
        }
      }

      if (entity.hasLeak) {
        for (let ty = y0; ty <= y1; ty++) {
          const rowOff = ty * width;
          for (let tx = x0; tx <= x1; tx++) {
            const idx = rowOff + tx;
            hall.pipeLeakMask[idx] = 1;
            tileLeakPenalty[idx] = 1;
            activeLeakTileSet.add(idx);
          }
        }
      }
    }

    if (entity.kind === 'coolant_pipe' && isEntityOperational(entity)) {
      for (let ty = y0; ty <= y1; ty++) {
        const rowOff = ty * width;
        for (let tx = x0; tx <= x1; tx++) {
          conduitMask[rowOff + tx] = 1;
        }
      }
    } else if (
      (entity.kind === 'cdu' || entity.kind === 'immersion_hx') &&
      isEntityOperational(entity)
    ) {
      const spec = INTERNAL_COOLING_BY_ID[entity.catalogId];
      const supplyT =
        spec && spec.coolantSupplyTempC > 0
          ? spec.coolantSupplyTempC
          : entity.kind === 'immersion_hx'
            ? 50
            : 35;
      const pumpHealth = clamp(entity.health / 100, 0.3, 1.0);

      for (let ty = y0; ty <= y1; ty++) {
        const rowOff = ty * width;
        for (let tx = x0; tx <= x1; tx++) {
          const idx = rowOff + tx;
          conduitMask[idx] = 1;
          if (hallCoolingRatio > 0.01 && dist[idx] === -1) {
            dist[idx] = 0;
            sourceSupplyTemp[idx] = supplyT;
            sourceHealth[idx] = pumpHealth;
            queue.push(idx);
          }
        }
      }
    }
  }

  // Pass 2: BFS propagation along coolant_pipe conduits
  let head = 0;
  const dirs = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];

  while (head < queue.length) {
    const idx = queue[head++];
    const cx = idx % width;
    const cy = (idx - cx) / width;
    const nextDist = dist[idx] + 1;

    for (let d = 0; d < 4; d++) {
      const nx = cx + dirs[d][0];
      const ny = cy + dirs[d][1];
      if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
      const nIdx = ny * width + nx;
      if (dist[nIdx] !== -1) continue;
      if (conduitMask[nIdx] === 0) continue;

      dist[nIdx] = nextDist;
      sourceSupplyTemp[nIdx] = sourceSupplyTemp[idx];
      sourceHealth[nIdx] = sourceHealth[idx];
      queue.push(nIdx);
    }
  }

  // Pass 3: Determine rack coolantConnected status (direct overlap OR 4-adjacent to reachable conduit)
  for (const entity of hall.tiles) {
    if (entity.kind !== 'rack') continue;

    const spec = RACK_CATALOG_BY_ID[entity.catalogId];
    const isLiquidRack =
      spec?.coolingRequirement === 'direct_liquid_cdu' ||
      spec?.coolingRequirement === 'two_phase_immersion';

    if (!isLiquidRack) {
      entity.coolantConnected = false;
      continue;
    }

    const x0 = clamp(entity.x, 0, width - 1);
    const y0 = clamp(entity.y, 0, height - 1);
    const x1 = clamp(entity.x + Math.max(1, entity.width) - 1, 0, width - 1);
    const y1 = clamp(entity.y + Math.max(1, entity.height) - 1, 0, height - 1);

    let bestDist = -1;
    let bestSupplyT = 35;
    let bestPumpHealth = 1;

    for (let ty = y0; ty <= y1; ty++) {
      for (let tx = x0; tx <= x1; tx++) {
        const idx = ty * width + tx;
        if (dist[idx] >= 0 && (bestDist === -1 || dist[idx] < bestDist)) {
          bestDist = dist[idx];
          bestSupplyT = sourceSupplyTemp[idx];
          bestPumpHealth = sourceHealth[idx];
        }
        // Also check 4-neighbors so racks sitting beside manifold pipes/CDUs connect cleanly
        for (let d = 0; d < 4; d++) {
          const nx = tx + dirs[d][0];
          const ny = ty + dirs[d][1];
          if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
          const nIdx = ny * width + nx;
          if (dist[nIdx] >= 0) {
            const candidateDist = dist[nIdx] + 1;
            if (bestDist === -1 || candidateDist < bestDist) {
              bestDist = candidateDist;
              bestSupplyT = sourceSupplyTemp[nIdx];
              bestPumpHealth = sourceHealth[nIdx];
            }
          }
        }
      }
    }

    const connected = bestDist >= 0 && hallCoolingRatio > 0.05;
    entity.coolantConnected = connected;

    if (connected) {
      const footprintCount = (x1 - x0 + 1) * (y1 - y0 + 1);
      const load = !entity.isOffline && entity.health > 0 ? Math.max(0, entity.currentLoadKw) : 0;
      const frac = spec?.coolingRequirement === 'two_phase_immersion' ? 0.95 : 0.88;
      const heatPerTile = (load * 0.99 * frac) / footprintCount;

      for (let ty = y0; ty <= y1; ty++) {
        const rowOff = ty * width;
        for (let tx = x0; tx <= x1; tx++) {
          const idx = rowOff + tx;
          if (dist[idx] === -1) {
            dist[idx] = bestDist;
            sourceSupplyTemp[idx] = bestSupplyT;
            sourceHealth[idx] = bestPumpHealth;
          }
          tileRackCoolantHeatKw[idx] += heatPerTile;
        }
      }
    }
  }

  // Pass 4: Update coolantFlow and coolantTemp arrays with pressure drop & thermal relaxation
  const relaxAlpha = dtSeconds > 0 ? clamp(dtSeconds / 8.0, 0.05, 1.0) : 1.0;

  for (let i = 0; i < cellCount; i++) {
    const hop = dist[i];
    if (hop >= 0 && hallCoolingRatio > 0.01) {
      const pressureFactor = clamp(1.0 - hop * 0.035, 0.15, 1.0);
      const leakFactor = tileLeakPenalty[i] ? 0.5 : 1.0;
      const flow = clamp(pressureFactor * hallCoolingRatio * sourceHealth[i] * leakFactor, 0.05, 1.0);
      hall.coolantFlow[i] = flow;

      // Supply temp rises when external cooling capacity is insufficient or distance causes pressure drop
      const supplyPenaltyC = (1.0 - hallCoolingRatio) * 20.0;
      const distanceRiseC = hop * 0.3;
      const heatRiseC = (tileRackCoolantHeatKw[i] / Math.max(0.15, flow)) * 0.04;
      const targetTemp = clamp(
        sourceSupplyTemp[i] + supplyPenaltyC + distanceRiseC + heatRiseC,
        10,
        120,
      );

      const curTemp = Number.isFinite(hall.coolantTemp[i]) ? hall.coolantTemp[i] : targetTemp;
      hall.coolantTemp[i] = curTemp + (targetTemp - curTemp) * relaxAlpha;
    } else {
      hall.coolantFlow[i] = 0;
      const targetAmbient = Number.isFinite(hall.airTemp[i]) ? hall.airTemp[i] : 22;
      const curTemp = Number.isFinite(hall.coolantTemp[i]) ? hall.coolantTemp[i] : targetAmbient;
      hall.coolantTemp[i] = curTemp + (targetAmbient - curTemp) * (relaxAlpha * 0.5);
    }
  }

  hall.leakTiles = Array.from(activeLeakTileSet);
}
