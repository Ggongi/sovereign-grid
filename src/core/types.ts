/**
 * SOVEREIGN GRID — Canonical Core Domain Schema
 *
 * Pure, renderer-agnostic TypeScript interfaces shared across:
 * - Headless Simulation Engine (Fast/Medium/Slow/Macro ticks)
 * - Master Data Catalogs (src/core/catalog/*)
 * - PixiJS 2D Isometric Renderer
 * - React Management HUD & Dashboards
 * - Save/Load Serialization & Automated Tests
 */

// ============================================================================
// 1. Primitive Enums & Union Types
// ============================================================================

export type SiteId = 'urban' | 'nordic' | 'desert' | 'coastal';

export type EraId = 1 | 2 | 3 | 4;

export type TierLevel = 1 | 2 | 3 | 4;

export type BusGroup = 'A' | 'B' | 'SHARED';

export type AutonomyLevel = 1 | 2 | 3 | 4;

export type OverlayMode =
  | 'none'
  | 'thermal'
  | 'power'
  | 'water'
  | 'network'
  | 'noise'
  | 'autonomy'
  | 'profit';

export type HallLayer = 'equipment' | 'floor_pipes' | 'ceiling_power';

export type CameraScale = 'campus' | 'hall';

export type SimSpeed = 0 | 1 | 4 | 12 | 24;

export type SeasonId = 'spring' | 'summer' | 'autumn' | 'winter';

export type DroughtRisk = 'none' | 'low' | 'moderate' | 'extreme';

export type CoolingRequirement =
  | 'air_raised_floor'
  | 'air_containment'
  | 'direct_liquid_cdu'
  | 'two_phase_immersion';

export type BusinessModelType =
  | 'colocation'
  | 'managed_cloud'
  | 'hft_edge'
  | 'ai_training'
  | 'ai_inference';

export type ClientType =
  | 'COLOCATION'
  | 'CLOUD_IAAS'
  | 'HFT_FINANCE'
  | 'AI_TRAINING'
  | 'AI_INFERENCE';

export type TechTrack = 'compute' | 'cooling' | 'power' | 'autonomy';

export type FuelType =
  | 'none'
  | 'grid'
  | 'diesel'
  | 'natural_gas'
  | 'hydrogen_gas'
  | 'nuclear';

export type StaffRole =
  | 'rack_tech'
  | 'mep_engineer'
  | 'plant_operator'
  | 'nuclear_engineer'
  | 'security_fire';

export type RobotType = 'rack_amr' | 'pipe_crawler' | 'inspection_drone';

export type WorkOrderType =
  | 'repair_rack'
  | 'repair_cooling'
  | 'repair_power'
  | 'fix_leak'
  | 'fight_fire'
  | 'clean_solar'
  | 'refuel'
  | 'preventive_replace';

export type BessMode = 'auto' | 'charge' | 'discharge' | 'peak_shave' | 'standby';

export type CreditRating = 'AAA' | 'AA' | 'A' | 'BBB' | 'BB' | 'B' | 'CCC';

export type AlertSeverity = 'info' | 'warning' | 'critical' | 'success';

export type AlertCategory =
  | 'thermal'
  | 'power'
  | 'water'
  | 'contract'
  | 'market'
  | 'regulation'
  | 'autonomy'
  | 'event';

export type EventCategory = 'climate_grid' | 'incident' | 'market_policy';

/** Bitmask flags for DataHallGrid.containmentMask */
export const ContainmentBit = {
  NONE: 0,
  NORTH: 1 << 0,
  EAST: 1 << 1,
  SOUTH: 1 << 2,
  WEST: 1 << 3,
} as const;

export type ContainmentEdge = 'N' | 'E' | 'S' | 'W';

// ============================================================================
// 2. Site & Environment Master Configuration
// ============================================================================

export interface SiteConfig {
  id: SiteId;
  nameKo: string;
  nameEn: string;
  referenceRegionKo: string;
  descriptionKo: string;
  initialGridWidth: number;
  initialGridHeight: number;
  maxGridWidth: number;
  maxGridHeight: number;
  parcelSize: number;
  parcelCostUsd: number;
  avgDryBulbC: number;
  minDryBulbC: number;
  maxDryBulbC: number;
  avgHumidityPct: number;
  /** Evaporative cooling efficiency penalty (0..1), e.g. 0.30 for high-humidity coastal */
  evaporativeCoolingPenalty: number;
  networkLatencyMs: number;
  initialGridLimitMw: number;
  gridExpansionWaitMonths: number;
  baseSpotPricePerKwh: number;
  solarMultiplier: number;
  windMultiplier: number;
  waterCostPerLiterUsd: number;
  waterCostLabelKo: string;
  droughtRisk: DroughtRisk;
  seawaterAvailable: boolean;
  geothermalAvailable: boolean;
  /** Daytime campus boundary noise limit (dB) */
  noiseLimitDayDb: number;
  /** Nighttime campus boundary noise limit (dB) */
  noiseLimitNightDb: number;
  noiseStrictnessLabelKo: string;
  smrDifficultyMultiplier: number;
  laborCostMultiplier: number;
  constructionCostMultiplier: number;
  startingCashUsd: number;
}

// ============================================================================
// 3. Master Data Catalog Specs
// ============================================================================

export interface RackCatalogItem {
  id: string;
  era: EraId;
  nameKo: string;
  nameEn: string;
  businessType: BusinessModelType;
  supportedClients: ClientType[];
  itPowerKw: number;
  coolingRequirement: CoolingRequirement;
  capexUsd: number;
  monthlyOpexUsd: number;
  lifespanYears: number;
  /** Maximum fraction of IT power curtailable during DR (0..0.8) */
  drCurtailableMaxRatio: number;
  /** Maximum acceptable latency in ms (null if latency-insensitive) */
  maxLatencyMs: number | null;
  requiredTier: TierLevel;
  requiresLightsOut: boolean;
  requiresTechId: string | null;
  baseMtbfHours: number;
  optimalTempC: number;
  maxSafeTempC: number;
  notesKo: string;
}

export type InternalCoolingKind =
  | 'crac'
  | 'crah'
  | 'containment_door'
  | 'cdu'
  | 'immersion_hx';

export interface InternalCoolingCatalogItem {
  id: string;
  era: EraId;
  nameKo: string;
  nameEn: string;
  kind: InternalCoolingKind;
  width: number;
  height: number;
  coolingCapacityKw: number;
  ratedPowerKw: number;
  cop: number;
  capexUsd: number;
  monthlyOpexUsd: number;
  requiresExternalChiller: boolean;
  requiresCoolantPipe: boolean;
  /** Coolant supply temperature (°C) supported by this unit */
  coolantSupplyTempC: number;
  /** Fraction of heat diffusion blocked when functioning as containment (0..0.9) */
  thermalDiffusionBlockRatio: number;
  baseLeakRiskPerDay: number;
  requiresTechId: string | null;
  notesKo: string;
}

export type ExternalCoolingKind =
  | 'air_chiller'
  | 'centrifugal_tower'
  | 'economizer'
  | 'dry_cooler'
  | 'seawater_hx'
  | 'district_heating';

export interface ExternalCoolingCatalogItem {
  id: string;
  era: EraId;
  nameKo: string;
  nameEn: string;
  kind: ExternalCoolingKind;
  width: number;
  height: number;
  heatRejectionKw: number;
  ratedPowerKw: number;
  waterUseLPerKwh: number;
  noiseDb: number;
  capexUsd: number;
  monthlyOpexUsd: number;
  coastalOnly: boolean;
  usesWetBulb: boolean;
  trustBonusPerMonth: number;
  heatingRevenuePerMwhUsd: number;
  requiresTechId: string | null;
  notesKo: string;
}

export type PowerNodeType =
  | 'GRID_SUB'
  | 'SOLAR'
  | 'WIND'
  | 'BESS'
  | 'DIESEL'
  | 'GAS'
  | 'SOFC'
  | 'GEOTHERMAL'
  | 'SMR'
  | 'UPS'
  | 'PDU'
  | 'BUSWAY'
  | 'RACK';

export type CampusBuildingKind =
  | 'data_hall'
  | 'grid_substation'
  | 'hv_substation'
  | 'ups_bank'
  | 'diesel_gen'
  | 'gas_turbine'
  | 'solar_array'
  | 'wind_turbine'
  | 'bess'
  | 'sofc'
  | 'geothermal'
  | 'smr'
  | 'air_chiller'
  | 'centrifugal_tower'
  | 'economizer'
  | 'dry_cooler'
  | 'seawater_hx'
  | 'district_heating'
  | 'sound_barrier'
  | 'green_park'
  | 'rd_center'
  | 'staff_lounge'
  | 'drone_pad'
  | 'security_gate'
  | 'optical_ixp';

export interface PowerFacilityCatalogItem {
  id: string;
  era: EraId;
  nameKo: string;
  nameEn: string;
  buildingKind: CampusBuildingKind;
  nodeType: PowerNodeType;
  width: number;
  height: number;
  /** Electrical output or throughput capacity in kW */
  ratedKw: number;
  /** Storage capacity in MWh (for BESS and UPS banks) */
  storageMwh: number;
  /** Backup autonomy duration in minutes (for UPS) */
  backupMinutes: number;
  /** Conversion / round-trip efficiency (0..1) */
  efficiency: number;
  capexUsd: number;
  monthlyOpexUsd: number;
  fuelType: FuelType;
  fuelCostPerMwhUsd: number;
  carbonTonsPerMwh: number;
  noiseDb: number;
  waterUseLPerKwh: number;
  bidirectionalExport: boolean;
  requiresSmrLicense: boolean;
  geothermalOnly: boolean;
  initialStaffRole: StaffRole | null;
  initialStaffCount: number;
  autonomyUnlockLevel: AutonomyLevel;
  autonomyUnlockTechId: string;
  requiresTechId: string | null;
  constructionDays: number;
  notesKo: string;
}

export interface CampusSupportCatalogItem {
  id: string;
  era: EraId;
  nameKo: string;
  nameEn: string;
  buildingKind: CampusBuildingKind;
  width: number;
  height: number;
  capexUsd: number;
  monthlyOpexUsd: number;
  constructionDays: number;
  /** Hall internal grid size if buildingKind === 'data_hall' */
  hallGridWidth?: number;
  hallGridHeight?: number;
  /** Noise attenuation in dB for sound barriers / green parks */
  noiseReductionDb?: number;
  /** Monthly community trust gain (e.g. green park) */
  trustBonusPerMonth?: number;
  /** Daily research points generated (R&D center) */
  researchPointsPerDay?: number;
  /** Multiplicative network latency reduction fraction (e.g. 0.3 = -30%) */
  latencyReductionPct?: number;
  /** Extra campus optical backbone bandwidth in Gbps */
  bandwidthBonusGbps?: number;
  requiresTechId: string | null;
  notesKo: string;
}

export interface StaffRoleCatalogItem {
  role: StaffRole;
  nameKo: string;
  nameEn: string;
  monthlySalaryUsd: number;
  moveSpeedMultiplier: number;
  workSpeedMultiplier: number;
  handledTasks: WorkOrderType[];
  shiftCountFor24x7: number;
  baseErrorRate: number;
  notesKo: string;
}

export interface RobotUnitCatalogItem {
  type: RobotType;
  nameKo: string;
  nameEn: string;
  capexUsd: number;
  monthlyOpexUsd: number;
  moveSpeedMultiplier: number;
  workSpeedMultiplier: number;
  handledTasks: WorkOrderType[];
  coverageRadiusTiles: number;
  operatesInHall: boolean;
  operatesOnCampus: boolean;
  requiresTechId: string;
  notesKo: string;
}

export interface TechOperationalRequirement {
  minOperatingDays?: number;
  minIncidentFreeDays?: number;
  minActiveItMw?: number;
  minAutonomyPct?: number;
}

export interface TechNode {
  id: string;
  track: TechTrack;
  era: EraId;
  tierInTrack: 1 | 2 | 3 | 4;
  nameKo: string;
  nameEn: string;
  descriptionKo: string;
  researchPointCost: number;
  moneyCostUsd: number;
  prerequisiteIds: string[];
  opDataRequirement: TechOperationalRequirement;
  /** IDs of catalog items or capabilities unlocked */
  unlocks: string[];
  /** Quantitative modifiers applied once unlocked */
  effects: Record<string, number | boolean>;
}

export interface EventChoice {
  id: string;
  labelKo: string;
  descriptionKo: string;
  costUsd: number;
  trustDelta: number;
  effects: Record<string, number | boolean | string>;
}

export interface DynamicEventTemplate {
  id: string;
  category: EventCategory;
  minEra: EraId;
  titleKo: string;
  titleEn: string;
  descriptionKo: string;
  /** Default duration in 15-minute medium ticks (0 for instant decision event) */
  durationMediumTicks: number;
  triggerConditionSummaryKo: string;
  severity: AlertSeverity;
  cooldownDays: number;
  choices: EventChoice[];
}

export interface ContractArchetype {
  id: string;
  clientType: ClientType;
  eraMin: EraId;
  nameKo: string;
  nameEn: string;
  requiredTierMin: TierLevel;
  requiredTierMax: TierLevel;
  slaTarget: number;
  maxLatencyMs: number | null;
  densityKwMin: number;
  densityKwMax: number;
  contractedItKwMin: number;
  contractedItKwMax: number;
  drCurtailableRatio: number;
  requiresRe100: boolean;
  revenuePerKwMonthMinUsd: number;
  revenuePerKwMonthMaxUsd: number;
  durationMonthsMin: number;
  durationMonthsMax: number;
  /** Penalty multiplier applied on SLA breach */
  breachPenaltySeverity: number;
  notesKo: string;
}

// ============================================================================
// 4. Micro Layer: Data Hall Grid & Tile Entities
// ============================================================================

export type HallTileKind =
  | 'rack'
  | 'crac'
  | 'crah'
  | 'containment_door'
  | 'cdu'
  | 'immersion_hx'
  | 'ups'
  | 'pdu'
  | 'busway'
  | 'coolant_pipe'
  | 'robot_dock'
  | 'sensor'
  | 'fire_suppression';

export interface HallTileEntity {
  id: string;
  kind: HallTileKind;
  catalogId: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: 0 | 90 | 180 | 270;
  busGroup: BusGroup;
  /** 0..100 */
  health: number;
  ageDays: number;
  tempC: number;
  /** 0 = full performance, 0.3..0.6 = throttled, 1 = shutdown */
  throttledRatio: number;
  isOffline: boolean;
  isOnFire: boolean;
  hasLeak: boolean;
  contractId?: string;
  ratedKw: number;
  currentLoadKw: number;
  busAConnected: boolean;
  busBConnected: boolean;
  coolantConnected: boolean;
}

export interface DataHallGrid {
  hallId: string;
  name: string;
  buildingId: string;
  era: EraId;
  width: number;
  height: number;
  /** Sealed Lights-Out mode: 0 lighting, 0% fire via N2 inert gas, elevated temp tolerance */
  isSealedLightsOut: boolean;
  inertGasActive: boolean;
  /** 1D row-major arrays of length width * height */
  airTemp: Float32Array;
  airflowX: Float32Array;
  airflowY: Float32Array;
  containmentMask: Uint8Array;
  coolantTemp: Float32Array;
  coolantFlow: Float32Array;
  pipeLeakMask: Uint8Array;
  buswayMask: Uint8Array;
  powerBusA: Uint8Array;
  powerBusB: Uint8Array;
  tiles: HallTileEntity[];
  hallTier: TierLevel;
  avgTemp: number;
  maxTemp: number;
  itLoadKw: number;
  coolingLoadKw: number;
  overheadKw: number;
  pue: number;
  /** Tile indices currently on fire */
  fireTiles: number[];
  /** Tile indices with active coolant leaks */
  leakTiles: number[];
  sensorCoveragePct: number;
  robotCoveragePct: number;
  autonomyPct: number;
  networkBandwidthGbps: number;
  networkUsedGbps: number;
}

// ============================================================================
// 5. Macro Layer: Campus Buildings
// ============================================================================

export interface CampusBuilding {
  id: string;
  kind: CampusBuildingKind;
  catalogId: string;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  ratedKw: number;
  currentLoadKw: number;
  /** 0..100 */
  health: number;
  ageDays: number;
  autonomyLevel: AutonomyLevel;
  busGroup: BusGroup;
  isTripped: boolean;
  isOffline: boolean;
  isOnFire: boolean;
  fuelStock: number;
  fuelCapacity: number;
  constructionRemainingDays: number;
  noiseDb: number;
  waterUseLPerKwh: number;
  /** Dust loss fraction for solar arrays (0..0.4) */
  dustPenalty: number;
  /** Linked DataHallGrid.hallId if kind === 'data_hall' */
  linkedHallId?: string;
  storageMwh?: number;
  currentSocMwh?: number;
  smrRefuelRemainingDays?: number;
}

// ============================================================================
// 6. Power DAG & Energy Trading Market
// ============================================================================

export interface PowerNode {
  id: string;
  type: PowerNodeType;
  entityId: string;
  hallId?: string;
  busGroup: BusGroup;
  ratedKw: number;
  currentLoadKw: number;
  efficiency: number;
  health: number;
  autonomyLevel: AutonomyLevel;
  isTripped: boolean;
}

export interface PowerEdge {
  id: string;
  fromId: string;
  toId: string;
  busGroup: BusGroup;
  ratedKw: number;
  currentFlowKw: number;
  lossKw: number;
  isTripped: boolean;
}

export interface PowerDagSummary {
  nodes: PowerNode[];
  edges: PowerEdge[];
  topologyVersion: number;
  busALoadKw: number;
  busACapacityKw: number;
  busAUtilization: number;
  busBLoadKw: number;
  busBCapacityKw: number;
  busBUtilization: number;
  is2NRedundant: boolean;
  effectiveCampusTier: TierLevel;
  failoverActive: boolean;
  failedBus: 'A' | 'B' | null;
  totalItKw: number;
  totalCoolingKw: number;
  totalPowerLossKw: number;
  totalLightingHvacKw: number;
  campusPue: number;
  /** |(supply - demand) / max(1, demand)| * 100 — target < 0.01% */
  powerBalanceErrorPct: number;
}

export interface PPAContract {
  id: string;
  providerName: string;
  source: 'solar' | 'wind' | 'nuclear' | 'hydro';
  contractedMw: number;
  fixedPricePerKwh: number;
  isRe100: boolean;
  durationMonths: number;
  remainingMonths: number;
  /** Take-or-Pay minimum consumption ratio (e.g. 0.8) */
  takeOrPayMinRatio: number;
  monthlyPenaltyUsd: number;
  cumulativeSavingsUsd: number;
}

export interface DREventState {
  id: string;
  active: boolean;
  targetReductionMw: number;
  achievedReductionMw: number;
  rewardMultiplier: number;
  remainingTicks: number;
  totalTicks: number;
  estimatedPayoutUsd: number;
}

export interface PowerMarketHistoryPoint {
  tick: number;
  hourLabel: string;
  spotPricePerKwh: number;
  totalDemandMw: number;
  selfGenMw: number;
  bessSocPct: number;
  gridImportMw: number;
  gridExportMw: number;
}

export interface PowerMarketState {
  currentSpotPricePerKwh: number;
  history48Ticks: PowerMarketHistoryPoint[];
  forecastNext48Ticks: number[];
  activePPAs: PPAContract[];
  availablePPAs: PPAContract[];
  activeDREvent: DREventState | null;
  gridBlackoutRemainingTicks: number;
  gridCapacityMw: number;
  gridExpansionTargetMw: number | null;
  gridExpansionRemainingDays: number;
  bessSocMwh: number;
  bessCapacityMwh: number;
  bessMaxPowerMw: number;
  bessMode: BessMode;
  /** Player/AI selected DR curtailment ratio (0..0.8) */
  drCurtailmentRatio: number;
  drAutoBidEnabled: boolean;
  gridImportKw: number;
  gridExportKw: number;
  selfGenKw: number;
  bessNetDischargeKw: number;
  totalDemandKw: number;
  selfSufficiencyPct: number;
  cumulativeGridExportRevenue: number;
  cumulativeDrRevenue: number;
  cumulativeGridImportCost: number;
}

// ============================================================================
// 7. Data Contracts & SLA
// ============================================================================

export interface DataContract {
  id: string;
  clientName: string;
  clientType: ClientType;
  requiredTier: TierLevel;
  slaTarget: number;
  maxLatencyMs: number | null;
  contractedItKw: number;
  requiredDensityKw: number;
  drCurtailableRatio: number;
  requiresRe100: boolean;
  monthlyRevenueUsd: number;
  durationMonths: number;
  remainingMonths: number;
  downtimeSecondsThisMonth: number;
  currentMonthUptime: number;
  penaltyUsdThisMonth: number;
  consecutiveBreachMonths: number;
  assignedRackIds: string[];
  isActive: boolean;
}

export interface ContractOffer {
  id: string;
  clientName: string;
  clientType: ClientType;
  requiredTier: TierLevel;
  slaTarget: number;
  maxLatencyMs: number | null;
  contractedItKw: number;
  requiredDensityKw: number;
  drCurtailableRatio: number;
  requiresRe100: boolean;
  monthlyRevenueUsd: number;
  pricePerKwUsd: number;
  durationMonths: number;
  expiresAtDay: number;
}

// ============================================================================
// 8. Staff, Robotics & Work Orders
// ============================================================================

export interface GridPoint {
  x: number;
  y: number;
}

export interface WorkOrder {
  id: string;
  type: WorkOrderType;
  /** 1 = emergency (fire/leak), 2 = high (offline), 3 = normal, 4 = preventive */
  priority: 1 | 2 | 3 | 4;
  location: CameraScale;
  hallId?: string;
  targetId: string;
  targetX: number;
  targetY: number;
  requiredWorkSeconds: number;
  progressSeconds: number;
  assignedAgentId: string | null;
  assignedAgentKind: 'staff' | 'robot' | null;
  createdTick: number;
}

export interface StaffMember {
  id: string;
  name: string;
  role: StaffRole;
  skillLevel: 1 | 2 | 3 | 4 | 5;
  monthlySalaryUsd: number;
  shift: 'day' | 'swing' | 'night';
  onDuty: boolean;
  /** 0..100 */
  fatigue: number;
  location: CameraScale;
  hallId?: string;
  x: number;
  y: number;
  path: GridPoint[];
  state: 'idle' | 'moving' | 'working' | 'resting';
  assignedWorkOrderId: string | null;
}

export interface RobotUnit {
  id: string;
  type: RobotType;
  dockId: string;
  location: CameraScale;
  hallId?: string;
  x: number;
  y: number;
  path: GridPoint[];
  /** 0..100 */
  batteryPct: number;
  /** 0..100 */
  health: number;
  state: 'idle' | 'moving' | 'working' | 'charging';
  assignedWorkOrderId: string | null;
  autonomyCoverageRadius: number;
}

// ============================================================================
// 9. AI Policy Rules Engine
// ============================================================================

export type PolicyMetric =
  | 'spot_price'
  | 'bess_soc'
  | 'wet_bulb_c'
  | 'dry_bulb_c'
  | 'dr_active'
  | 'min_equipment_health'
  | 'grid_blackout'
  | 'max_hall_temp';

export type PolicyOperator = '>' | '>=' | '<' | '<=' | '==';

export interface PolicyCondition {
  metric: PolicyMetric;
  op: PolicyOperator;
  value: number;
}

export type PolicyActionType =
  | 'bess_discharge'
  | 'bess_charge'
  | 'bess_auto'
  | 'set_dr_curtailment'
  | 'enable_free_cooling'
  | 'dispatch_preventive_maintenance'
  | 'activate_backup_gen'
  | 'maximize_ai_batch';

export interface PolicyAction {
  type: PolicyActionType;
  value?: number;
}

export interface AiPolicyRule {
  id: string;
  name: string;
  enabled: boolean;
  condition: PolicyCondition;
  secondaryCondition?: PolicyCondition;
  actions: PolicyAction[];
  triggeredCount: number;
  lastTriggeredTick: number | null;
}

// ============================================================================
// 10. Research, Weather, Regulation, Incidents, Finance, Victory
// ============================================================================

export interface ResearchState {
  unlockedTechIds: string[];
  activeTechId: string | null;
  researchPoints: number;
  researchPointsPerDay: number;
  progressPoints: number;
  currentEra: EraId;
}

export interface WeatherState {
  season: SeasonId;
  /** 1..365 */
  dayOfYear: number;
  /** 0..23.75 */
  hourOfDay: number;
  dryBulbC: number;
  wetBulbC: number;
  humidityPct: number;
  /** Normalized 0..1 solar irradiance */
  solarIrradiance: number;
  /** Wind speed in m/s */
  windSpeedMs: number;
  droughtActive: boolean;
  heatDomeActive: boolean;
  polarVortexActive: boolean;
}

export interface RegulationState {
  /** 0..100 */
  communityTrust: number;
  noiseBoundaryDb: number;
  noiseViolationDays: number;
  expansionFrozenDays: number;
  carbonTaxPerTon: number;
  re100Mandated: boolean;
  incidentFreeDays: number;
  /** 0 = not started, 1 = hearing passed, 2 = safety audit passed, 3 = stress test passed */
  smrLicenseStage: 0 | 1 | 2 | 3;
  smrLicensed: boolean;
  districtHeatingActive: boolean;
  cumulativeCarbonTons: number;
  cumulativeWaterLiters: number;
  /** 1.0 normal, 0.5 during drought restriction */
  waterQuotaRatio: number;
}

export interface ActiveIncident {
  id: string;
  templateId: string;
  titleKo: string;
  descriptionKo: string;
  category: EventCategory;
  startedTick: number;
  remainingTicks: number;
  resolved: boolean;
  chosenOptionId?: string;
  choices: EventChoice[];
}

export interface AlertItem {
  id: string;
  tick: number;
  gameDateLabel: string;
  severity: AlertSeverity;
  category: AlertCategory;
  title: string;
  message: string;
  location?: {
    scale: CameraScale;
    hallId?: string;
    x?: number;
    y?: number;
  };
  acknowledged: boolean;
}

export interface LoanRecord {
  id: string;
  principalUsd: number;
  remainingPrincipalUsd: number;
  annualInterestRate: number;
  monthlyPaymentUsd: number;
  remainingMonths: number;
}

export interface MonthlyCashflowRecord {
  monthIndex: number;
  label: string;
  revenueUsd: number;
  districtHeatingUsd: number;
  drAndExportUsd: number;
  powerCostUsd: number;
  opexUsd: number;
  staffCostUsd: number;
  carbonTaxUsd: number;
  waterCostUsd: number;
  interestUsd: number;
  principalPaidUsd: number;
  penaltyUsd: number;
  netCashflowUsd: number;
  endingCashUsd: number;
  netWorthUsd: number;
}

export interface FinanceState {
  cashUsd: number;
  creditRating: CreditRating;
  loans: LoanRecord[];
  monthlyRevenueUsd: number;
  monthlyPowerCostUsd: number;
  monthlyOpexUsd: number;
  monthlyStaffCostUsd: number;
  monthlyCarbonTaxUsd: number;
  monthlyWaterCostUsd: number;
  monthlyInterestUsd: number;
  monthlyPenaltyUsd: number;
  monthlyDrAndExportUsd: number;
  netProfitPerHourUsd: number;
  netWorthUsd: number;
  bankruptcyGraceDays: number;
  isBankrupt: boolean;
  licenseRevoked: boolean;
  monthlyHistory?: MonthlyCashflowRecord[];
}

export interface SovereignCertDayLog {
  day: number;
  passed: boolean;
  failReason?: string;
}

export interface SovereignCertTracker {
  /** Goal: 365 consecutive days */
  consecutiveDays: number;
  /** Goal: 0 kWh over rolling 365-day window */
  gridImportKwhWindow: number;
  /** Goal: 0 human interventions over window */
  humanInterventionsWindow: number;
  /** Goal: >= 0.99995 (Tier IV SLA) */
  minSlaWindow: number;
  /** Goal: <= 1.05 */
  avgPueWindow: number;
  /** Goal: <= 0 net carbon tons */
  netCarbonTonsWindow: number;
  /** Goal: >= 100 MW active IT load */
  activeItMw: number;
  isCertified: boolean;
  lastResetReason: string | null;
  sandboxMode: boolean;
  dailyHistory: SovereignCertDayLog[];
}

// ============================================================================
// 11. Root Simulation State
// ============================================================================

export interface SimulationState {
  schemaVersion: number;
  rngSeed: number;
  siteId: SiteId;
  site: SiteConfig;

  /** Elapsed counters */
  totalSimSeconds: number;
  fastTickCount: number;
  mediumTickCount: number;
  slowTickCount: number;
  macroTickCount: number;

  /** In-game calendar (starts 2002-01-01 08:00) */
  gameYear: number;
  gameMonth: number;
  gameDay: number;
  gameHour: number;
  gameMinute: number;
  totalElapsedDays: number;

  /** Playback controls */
  speed: SimSpeed;
  paused: boolean;

  /** Campus macro geometry */
  campusWidth: number;
  campusHeight: number;
  purchasedParcels: number;

  /** World entities */
  buildings: CampusBuilding[];
  halls: Record<string, DataHallGrid>;

  /** Core subsystems */
  powerDag: PowerDagSummary;
  powerMarket: PowerMarketState;
  contracts: DataContract[];
  contractOffers: ContractOffer[];
  staff: StaffMember[];
  robots: RobotUnit[];
  workOrders: WorkOrder[];
  aiPolicies: AiPolicyRule[];
  research: ResearchState;
  weather: WeatherState;
  regulation: RegulationState;
  finance: FinanceState;
  activeIncidents: ActiveIncident[];
  eventCooldowns: Record<string, number>;
  alerts: AlertItem[];
  certTracker: SovereignCertTracker;

  /** Aggregated KPIs for HUD */
  totalItKw: number;
  campusWue: number;
  dcAutonomyPct: number;
  powerAutonomyPct: number;
  overallAutonomyPct: number;
  /** Corporate reputation (0..100), affected by SLA breaches */
  reputation: number;
  /** Dynamic market modifiers from events (e.g. AI boom GPU shortage) */
  gpuPriceMultiplier: number;
  aiContractPriceMultiplier: number;

  /** End states */
  gameOver: boolean;
  gameOverReason: string | null;
}

// ============================================================================
// 12. Player Command Actions (SimAction Discriminated Union)
// ============================================================================

export type SimAction =
  | {
      type: 'PLACE_CAMPUS_BUILDING';
      catalogId: string;
      x: number;
      y: number;
      busGroup?: BusGroup;
      name?: string;
    }
  | {
      type: 'DEMOLISH_CAMPUS_BUILDING';
      buildingId: string;
    }
  | {
      type: 'PLACE_HALL_ENTITY';
      hallId: string;
      kind: HallTileKind;
      catalogId: string;
      x: number;
      y: number;
      rotation?: 0 | 90 | 180 | 270;
      busGroup?: BusGroup;
    }
  | {
      type: 'DEMOLISH_HALL_ENTITY';
      hallId: string;
      entityId: string;
    }
  | {
      type: 'TOGGLE_CONTAINMENT_EDGE';
      hallId: string;
      x: number;
      y: number;
      edge: ContainmentEdge;
    }
  | {
      type: 'SIGN_CONTRACT';
      offerId: string;
      assignedRackIds?: string[];
    }
  | {
      type: 'CANCEL_CONTRACT';
      contractId: string;
    }
  | {
      type: 'SIGN_PPA';
      ppaId: string;
    }
  | {
      type: 'CANCEL_PPA';
      ppaId: string;
    }
  | {
      type: 'SET_BESS_MODE';
      mode: BessMode;
    }
  | {
      type: 'SET_DR_CURTAILMENT';
      ratio: number;
      autoBid?: boolean;
    }
  | {
      type: 'REQUEST_GRID_EXPANSION';
      additionalMw: number;
    }
  | {
      type: 'HIRE_STAFF';
      role: StaffRole;
      shift?: 'day' | 'swing' | 'night';
    }
  | {
      type: 'FIRE_STAFF';
      staffId: string;
    }
  | {
      type: 'BUY_ROBOT';
      robotType: RobotType;
      hallId?: string;
      dockId?: string;
    }
  | {
      type: 'SCRAP_ROBOT';
      robotId: string;
    }
  | {
      type: 'TOGGLE_LIGHTS_OUT';
      hallId: string;
      enabled: boolean;
    }
  | {
      type: 'UPGRADE_BUILDING_AUTONOMY';
      buildingId: string;
      targetLevel: AutonomyLevel;
    }
  | {
      type: 'START_RESEARCH';
      techId: string;
    }
  | {
      type: 'ADD_AI_POLICY';
      rule: Omit<AiPolicyRule, 'id' | 'triggeredCount' | 'lastTriggeredTick'>;
    }
  | {
      type: 'UPDATE_AI_POLICY';
      ruleId: string;
      patch: Partial<Pick<AiPolicyRule, 'name' | 'enabled' | 'condition' | 'secondaryCondition' | 'actions'>>;
    }
  | {
      type: 'DELETE_AI_POLICY';
      ruleId: string;
    }
  | {
      type: 'SUBMIT_SMR_STAGE';
    }
  | {
      type: 'DONATE_COMMUNITY_PROJECT';
      project: 'green_park' | 'sound_barrier_subsidy' | 'district_heating_grant';
    }
  | {
      type: 'BUY_LAND_PARCEL';
    }
  | {
      type: 'TAKE_LOAN';
      amountUsd: number;
      termMonths: number;
    }
  | {
      type: 'REPAY_LOAN';
      loanId: string;
      amountUsd: number;
    }
  | {
      type: 'SET_SPEED';
      speed: SimSpeed;
    }
  | {
      type: 'SET_PAUSED';
      paused: boolean;
    }
  | {
      type: 'RESOLVE_EVENT_CHOICE';
      incidentId: string;
      choiceId: string;
    }
  | {
      type: 'ACKNOWLEDGE_ALERT';
      alertId: string;
    }
  | {
      type: 'REPAIR_ENTITY_NOW';
      scale: CameraScale;
      entityId: string;
      hallId?: string;
    }
  | {
      type: 'TOGGLE_SANDBOX_MODE';
      enabled: boolean;
    }
  | {
      type: 'LOAD_SNAPSHOT';
      snapshot: SerializedSimulationState;
    };

// ============================================================================
// 13. JSON-Safe Serialized Snapshot Schema (Save / Load)
// ============================================================================

export interface SerializedDataHallGrid
  extends Omit<
    DataHallGrid,
    | 'airTemp'
    | 'airflowX'
    | 'airflowY'
    | 'containmentMask'
    | 'coolantTemp'
    | 'coolantFlow'
    | 'pipeLeakMask'
    | 'buswayMask'
    | 'powerBusA'
    | 'powerBusB'
  > {
  airTemp: number[];
  airflowX: number[];
  airflowY: number[];
  containmentMask: number[];
  coolantTemp: number[];
  coolantFlow: number[];
  pipeLeakMask: number[];
  buswayMask: number[];
  powerBusA: number[];
  powerBusB: number[];
}

export interface SerializedSimulationState extends Omit<SimulationState, 'halls'> {
  halls: Record<string, SerializedDataHallGrid>;
}
