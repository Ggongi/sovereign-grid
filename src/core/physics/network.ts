import { CAMPUS_SUPPORT_BY_ID, RACK_CATALOG_BY_ID, TECH_TREE_BY_ID } from '../catalog';
import type { BusinessModelType, SimulationState } from '../types';

export interface NetworkEvalResult {
  effectiveLatencyMs: number;
  totalBandwidthGbps: number;
  usedBandwidthGbps: number;
  saturated: boolean;
}

const GBPS_PER_KW_BY_WORKLOAD: Record<BusinessModelType, number> = {
  colocation: 0.5,
  managed_cloud: 1.5,
  hft_edge: 2.0,
  ai_training: 3.5,
  ai_inference: 2.5,
};

function hasSpineLeafOpticalFabric(state: SimulationState): boolean {
  for (const techId of state.research.unlockedTechIds) {
    if (techId === 'compute_spine_leaf' || techId === 'tech_c2_containment_2n') {
      return true;
    }
    const node = TECH_TREE_BY_ID[techId];
    if (node?.effects?.networkFabricUpgrade === true) {
      return true;
    }
  }
  return false;
}

/**
 * Evaluates campus and per-hall network bandwidth utilization, saturation,
 * Spine-Leaf optical fabric improvements, and DDoS incident latency penalties.
 */
export function evaluateNetwork(state: SimulationState): NetworkEvalResult {
  const spineLeafActive = hasSpineLeafOpticalFabric(state);
  const fabricBandwidthMult = spineLeafActive ? 2.5 : 1.0;

  // Count operational Optical IXP hubs (up to 4 stackable for latency reduction)
  let ixpCount = 0;
  let ixpBandwidthBonusGbps = 0;
  for (const b of state.buildings) {
    if (
      b.kind === 'optical_ixp' &&
      b.constructionRemainingDays <= 0 &&
      !b.isOffline &&
      !b.isTripped &&
      !b.isOnFire &&
      b.health > 0
    ) {
      const spec = CAMPUS_SUPPORT_BY_ID[b.catalogId];
      ixpCount += 1;
      ixpBandwidthBonusGbps += spec?.bandwidthBonusGbps ?? 400;
    }
  }
  const effectiveIxpStacks = Math.min(4, ixpCount);
  const ixpLatencyMult = Math.pow(0.7, effectiveIxpStacks);

  const halls = Object.values(state.halls);
  const ixpSharePerHall = halls.length > 0 ? ixpBandwidthBonusGbps / halls.length : 0;

  let totalBandwidthGbps = 0;
  let usedBandwidthGbps = 0;
  let anyHallSaturated = false;
  let maxHallUtilization = 0;

  for (const hall of halls) {
    const eraBaseGbps =
      hall.era === 1 ? 100 : hall.era === 2 ? 400 : hall.era === 3 ? 1600 : 4000;
    const hallCapacityGbps = eraBaseGbps * fabricBandwidthMult + ixpSharePerHall;

    let hallUsedGbps = 0;
    for (const tile of hall.tiles) {
      if (tile.kind !== 'rack' || tile.isOffline || tile.health <= 0) continue;
      const loadKw = Math.max(0, tile.currentLoadKw);
      const spec = RACK_CATALOG_BY_ID[tile.catalogId];
      const gbpsPerKw = spec ? GBPS_PER_KW_BY_WORKLOAD[spec.businessType] : 0.8;
      hallUsedGbps += loadKw * gbpsPerKw;
    }

    hall.networkBandwidthGbps = hallCapacityGbps;
    hall.networkUsedGbps = hallUsedGbps;

    totalBandwidthGbps += hallCapacityGbps;
    usedBandwidthGbps += hallUsedGbps;

    const hallUtil = hallCapacityGbps > 0 ? hallUsedGbps / hallCapacityGbps : 0;
    if (hallUtil > maxHallUtilization) maxHallUtilization = hallUtil;
    if (hallUsedGbps > hallCapacityGbps) anyHallSaturated = true;
  }

  // Evaluate active DDoS incidents
  let ddosLatencyPenaltyMs = 0;
  let ddosBandwidthSpikeFactor = 1.0;

  for (const incident of state.activeIncidents) {
    const isDdos =
      incident.templateId === 'evt_ddos_physical_intrusion' ||
      incident.templateId.toLowerCase().includes('ddos');
    if (!isDdos) continue;
    if (incident.remainingTicks <= 0 && incident.resolved) continue;

    if (incident.chosenOptionId === 'activate_scrubbing') {
      ddosLatencyPenaltyMs += 1.0;
      ddosBandwidthSpikeFactor += 0.15;
    } else {
      ddosLatencyPenaltyMs += 12.0;
      ddosBandwidthSpikeFactor += 0.4;
    }
  }

  usedBandwidthGbps *= ddosBandwidthSpikeFactor;

  const campusUtil = totalBandwidthGbps > 0 ? usedBandwidthGbps / totalBandwidthGbps : 0;
  const peakUtil = Math.max(campusUtil, maxHallUtilization * ddosBandwidthSpikeFactor);
  const saturated = anyHallSaturated || (totalBandwidthGbps > 0 && usedBandwidthGbps > totalBandwidthGbps);

  // Base site latency improved by Spine-Leaf optical fabric & Optical IXP hubs
  const baseLatencyMs = Math.max(
    0.5,
    state.site.networkLatencyMs * (spineLeafActive ? 0.8 : 1.0) * ixpLatencyMult,
  );

  // Queueing & saturation latency penalty above 85% fabric load
  const congestionPenaltyMs =
    peakUtil > 0.85 ? (peakUtil - 0.85) * 25.0 + (saturated ? 8.0 : 0) : 0;

  const effectiveLatencyMs = Math.max(
    0.5,
    baseLatencyMs + congestionPenaltyMs + ddosLatencyPenaltyMs,
  );

  return {
    effectiveLatencyMs,
    totalBandwidthGbps,
    usedBandwidthGbps,
    saturated,
  };
}
