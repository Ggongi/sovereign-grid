import type { TechNode } from '../types';

/**
 * 4 Parallel Tech Tree Tracks — 04_TECHTREE_EVENTS_테크트리및이벤트.md §1
 *
 * Track 1 (compute):  C1 -> C2 -> C3 (needs K3) -> C4 (needs K4, A4)
 * Track 2 (cooling):  K1 -> K2 -> K3 -> K4 ; K2 -> K3b (District Heating)
 * Track 3 (power):    P1 -> P2 -> P3 -> P4 (needs A4)
 * Track 4 (autonomy): A1 -> A2 -> A3 -> A4
 */
export const TECH_TREE_CATALOG: TechNode[] = [
  // ==========================================================================
  // Track 1: Compute & Data Halls
  // ==========================================================================
  {
    id: 'tech_c1_raised_floor',
    track: 'compute',
    era: 1,
    tierInTrack: 1,
    nameKo: '이중바닥 공랭 홀 (5kW/랙)',
    nameEn: 'Raised-Floor Air Hall (5kW/Rack)',
    descriptionKo:
      '표준 이중바닥(Raised Floor) 데이터홀과 5kW 코로케이션 랙, 기본 배전반(PDU)을 운용하는 1세대 표준 아키텍처.',
    researchPointCost: 0,
    moneyCostUsd: 0,
    prerequisiteIds: [],
    opDataRequirement: {},
    unlocks: ['data_hall_s1', 'rack_colo_5kw', 'hall_pdu_500kw', 'hall_busway_tile'],
    effects: { maxSupportedTier: 2 },
  },
  {
    id: 'tech_c2_containment_2n',
    track: 'compute',
    era: 2,
    tierInTrack: 2,
    nameKo: '고밀도 컨테인먼트 & 2N 이중화 (20kW/랙)',
    nameEn: 'High-Density Containment & 2N Fabric',
    descriptionKo:
      '모듈형 2N 이중화 버스웨이(Tier III~IV 해금)와 스파인-리프 광패브릭을 도입해 클라우드 IaaS·저지연 HFT 랙을 지원.',
    researchPointCost: 120,
    moneyCostUsd: 200_000,
    prerequisiteIds: ['tech_c1_raised_floor'],
    opDataRequirement: { minOperatingDays: 30 },
    unlocks: [
      'data_hall_s2',
      'rack_colo_15kw',
      'rack_cloud_20kw',
      'rack_hft_15kw',
      'hall_fire_fm200',
    ],
    effects: { maxSupportedTier: 4, networkFabricUpgrade: true },
  },
  {
    id: 'tech_c3_liquid_ai_hall',
    track: 'compute',
    era: 3,
    tierInTrack: 3,
    nameKo: '수냉 AI 팩토리 홀 (100kW/랙)',
    nameEn: 'Liquid-Cooled AI Factory Hall (100kW/Rack)',
    descriptionKo:
      '고밀도 수냉 매니폴드 기반 32×32 AI 팩토리 동과 60~100kW GPU 학습·추론 클러스터를 해금.',
    researchPointCost: 350,
    moneyCostUsd: 2_500_000,
    prerequisiteIds: ['tech_c2_containment_2n', 'tech_k3_cdu_dry'],
    opDataRequirement: { minOperatingDays: 120, minActiveItMw: 2 },
    unlocks: [
      'data_hall_s3',
      'rack_ai_colo_60kw',
      'rack_ai_train_100kw',
      'rack_ai_infer_50kw',
    ],
    effects: { aiClusterUnlocked: true },
  },
  {
    id: 'tech_c4_lights_out_hall',
    track: 'compute',
    era: 4,
    tierInTrack: 4,
    nameKo: '밀폐형 Lights-Out 홀 (200kW+ 액침)',
    nameEn: 'Sealed Lights-Out Hall (200kW Immersion)',
    descriptionKo:
      '불활성 질소 저산소 밀폐 데이터홀. 인간 출입을 차단하는 대신 조명 전력 0%, 화재 확률 0%, 200kW 2상 액침 탱크 해금.',
    researchPointCost: 750,
    moneyCostUsd: 12_000_000,
    prerequisiteIds: ['tech_c3_liquid_ai_hall', 'tech_k4_immersion', 'tech_a4_robotics'],
    opDataRequirement: { minOperatingDays: 300, minIncidentFreeDays: 90, minActiveItMw: 20 },
    unlocks: ['data_hall_s4', 'rack_immersion_200kw', 'lights_out_mode'],
    effects: {
      lightsOutUnlocked: true,
      lightsOutFireChance: 0,
      lightsOutLightingKw: 0,
    },
  },

  // ==========================================================================
  // Track 2: Cooling & Thermodynamics
  // ==========================================================================
  {
    id: 'tech_k1_crac',
    track: 'cooling',
    era: 1,
    tierInTrack: 1,
    nameKo: 'CRAC 공랭 & 소형 칠러',
    nameEn: 'CRAC Air Cooling & Small Chiller',
    descriptionKo: '초기 표준 직접팽창 CRAC 유닛과 소형 공랭식 칠러 기반의 열관리 체계.',
    researchPointCost: 0,
    moneyCostUsd: 0,
    prerequisiteIds: [],
    opDataRequirement: {},
    unlocks: ['crac_40kw', 'air_chiller_500kw'],
    effects: {},
  },
  {
    id: 'tech_k2_crah_economizer',
    track: 'cooling',
    era: 2,
    tierInTrack: 2,
    nameKo: 'CRAH + 냉각탑 / 외기냉각',
    nameEn: 'CRAH + Cooling Tower & Economizer',
    descriptionKo:
      '핫/콜드 아일 컨테인먼트, 원심 칠러·증발식 냉각탑, 습구온도 연동 외기 냉각(Free Cooling)을 해금.',
    researchPointCost: 110,
    moneyCostUsd: 350_000,
    prerequisiteIds: ['tech_k1_crac'],
    opDataRequirement: { minOperatingDays: 25 },
    unlocks: [
      'crah_100kw',
      'containment_door',
      'hall_coolant_pipe',
      'centrifugal_tower_3mw',
      'economizer_1500kw',
    ],
    effects: { freeCoolingUnlocked: true },
  },
  {
    id: 'tech_k3_cdu_dry',
    track: 'cooling',
    era: 3,
    tierInTrack: 3,
    nameKo: 'Direct-to-Chip CDU + 건식냉각',
    nameEn: 'Direct-to-Chip CDU & Dry Cooler',
    descriptionKo:
      '서버 칩 직결 수냉 CDU, 폐쇄루프 무수(Zero-Water) 건식 냉각기, 해안 전용 해수 열교환 플랜트 해금.',
    researchPointCost: 300,
    moneyCostUsd: 1_800_000,
    prerequisiteIds: ['tech_k2_crah_economizer'],
    opDataRequirement: { minOperatingDays: 100 },
    unlocks: ['cdu_500kw', 'dry_cooler_4mw', 'seawater_hx_10mw'],
    effects: { directLiquidCoolingUnlocked: true },
  },
  {
    id: 'tech_k3b_district_heating',
    track: 'cooling',
    era: 3,
    tierInTrack: 3,
    nameKo: '폐열 회수 지역난방 연계',
    nameEn: 'Waste-Heat District Heating',
    descriptionKo:
      '데이터센터 폐열을 인근 지역난방망에 공급해 열배출 비용을 절감하고 매월 지역사회 신뢰도를 대폭 상승.',
    researchPointCost: 220,
    moneyCostUsd: 1_200_000,
    prerequisiteIds: ['tech_k2_crah_economizer'],
    opDataRequirement: { minOperatingDays: 90 },
    unlocks: ['district_heating_5mw'],
    effects: { districtHeatingUnlocked: true },
  },
  {
    id: 'tech_k4_immersion',
    track: 'cooling',
    era: 4,
    tierInTrack: 4,
    nameKo: '2상 액침냉각 + 제로워터 루프',
    nameEn: 'Two-Phase Immersion & Zero-Water Loop',
    descriptionKo:
      '50°C 고온 냉각수 배출이 가능한 자율 액침 열교환 모듈. 사막 폭염 속에서도 물 소비 0(WUE=0)으로 PUE 1.03 달성.',
    researchPointCost: 650,
    moneyCostUsd: 8_000_000,
    prerequisiteIds: ['tech_k3_cdu_dry'],
    opDataRequirement: { minOperatingDays: 240, minActiveItMw: 10 },
    unlocks: ['immersion_hx_1200kw'],
    effects: { immersionCoolingUnlocked: true, coolingEfficiencyBonus: 0.15 },
  },

  // ==========================================================================
  // Track 3: Self-Generation & Energy Trading
  // ==========================================================================
  {
    id: 'tech_p1_grid_diesel',
    track: 'power',
    era: 1,
    tierInTrack: 1,
    nameKo: '수전 변전소 + 디젤 비상발전',
    nameEn: 'Utility Grid & Diesel Backup',
    descriptionKo: '외부 10MW 수전 변전소, 납축전지 UPS, 2MW 비상 디젤 발전기를 이용한 초기 전력 계통.',
    researchPointCost: 0,
    moneyCostUsd: 0,
    prerequisiteIds: [],
    opDataRequirement: {},
    unlocks: ['substation_10mw', 'ups_lead_1mw', 'diesel_gen_2mw', 'hall_ups_500kw'],
    effects: {},
  },
  {
    id: 'tech_p2_ppa_renewables_bess',
    track: 'power',
    era: 2,
    tierInTrack: 2,
    nameKo: 'PPA 계약 + 태양광/가스 + BESS',
    nameEn: 'PPA Trading, Solar/Gas & Utility BESS',
    descriptionKo:
      '장기 PPA 전력구매계약, 리튬이온 UPS, 태양광 어레이, 천연가스 터빈, 40MWh BESS 피크 셰이빙 해금.',
    researchPointCost: 140,
    moneyCostUsd: 500_000,
    prerequisiteIds: ['tech_p1_grid_diesel'],
    opDataRequirement: { minOperatingDays: 35 },
    unlocks: [
      'ups_lithium_3mw',
      'gas_turbine_10mw',
      'solar_array_2mw',
      'bess_10mw_40mwh',
      'ppa_market',
    ],
    effects: { ppaUnlocked: true, bessTradingUnlocked: true },
  },
  {
    id: 'tech_p3_vpp_dr_sofc',
    track: 'power',
    era: 3,
    tierInTrack: 3,
    nameKo: '양방향 변전소 + DR 트레이딩 + SOFC/지열',
    nameEn: 'VPP Bidirectional Grid, DR & Clean Baseload',
    descriptionKo:
      '50MW 양방향 변전소(역송전 VPP), 수요반응(DR) 자동 입찰, 풍력 터빈, SOFC+CCUS 연료전지, 심부 지열 발전소 해금.',
    researchPointCost: 380,
    moneyCostUsd: 3_000_000,
    prerequisiteIds: ['tech_p2_ppa_renewables_bess'],
    opDataRequirement: { minOperatingDays: 140, minActiveItMw: 3 },
    unlocks: [
      'hv_substation_50mw',
      'wind_turbine_5mw',
      'sofc_ccus_10mw',
      'geothermal_25mw',
      'dr_auto_bidding',
    ],
    effects: { vppExportUnlocked: true, drAutoBidUnlocked: true },
  },
  {
    id: 'tech_p4_smr_microgrid',
    track: 'power',
    era: 4,
    tierInTrack: 4,
    nameKo: 'SMR 소형모듈원자로 + 독립 마이크로그리드',
    nameEn: 'SMR Nuclear & Off-Grid Island Microgrid',
    descriptionKo:
      '50MW 24/7 무탄소 기저전력 SMR 원자로 공학과 외부 전력망 없이 100% 자급하는 Island Mode 동기화 해금(인허가 별도).',
    researchPointCost: 900,
    moneyCostUsd: 18_000_000,
    prerequisiteIds: ['tech_p3_vpp_dr_sofc', 'tech_a4_robotics'],
    opDataRequirement: { minOperatingDays: 360, minIncidentFreeDays: 180, minActiveItMw: 25 },
    unlocks: ['smr_50mw', 'island_microgrid'],
    effects: { smrTechUnlocked: true, islandModeUnlocked: true },
  },

  // ==========================================================================
  // Track 4: Operations & Full Autonomy (DC + Power Plants)
  // ==========================================================================
  {
    id: 'tech_a1_manual_shifts',
    track: 'autonomy',
    era: 1,
    tierInTrack: 1,
    nameKo: '수동 인력 교대제',
    nameEn: 'Manual 3-Shift Operations',
    descriptionKo: '테크니션·MEP 엔지니어·발전원·보안요원의 현장 순찰과 수동 작업 지시 체계.',
    researchPointCost: 0,
    moneyCostUsd: 0,
    prerequisiteIds: [],
    opDataRequirement: {},
    unlocks: ['manual_staff_ops'],
    effects: { maxPlantAutonomyLevel: 1 },
  },
  {
    id: 'tech_a2_dcim_scada',
    track: 'autonomy',
    era: 2,
    tierInTrack: 2,
    nameKo: 'DCIM / SCADA 디지털 트윈',
    nameEn: 'DCIM Sensors & Power Plant SCADA',
    descriptionKo:
      '데이터홀 열화상·누수 통합 센서망, 자동 절체(ATS), 발전소 Lv.2 SCADA 도입으로 발전소 상주 인력 50% 감축.',
    researchPointCost: 130,
    moneyCostUsd: 450_000,
    prerequisiteIds: ['tech_a1_manual_shifts'],
    opDataRequirement: { minOperatingDays: 30 },
    unlocks: ['hall_dcim_sensor', 'scada_lv2'],
    effects: { maxPlantAutonomyLevel: 2, plantStaffReduction: 0.5, autoAtsEnabled: true },
  },
  {
    id: 'tech_a3_ai_ops',
    track: 'autonomy',
    era: 3,
    tierInTrack: 3,
    nameKo: 'AI 냉각·전력·워크로드 자율관제',
    nameEn: 'AI Predictive Ops & Policy Engine',
    descriptionKo:
      'IF-THEN AI 자율 정책 엔진, 예지 보전 AI, 15분 단위 전력 트레이딩·DR·BESS·외기냉각 자율 최적화(발전소 Lv.3).',
    researchPointCost: 340,
    moneyCostUsd: 2_200_000,
    prerequisiteIds: ['tech_a2_dcim_scada'],
    opDataRequirement: { minOperatingDays: 120 },
    unlocks: ['ai_policy_engine', 'predictive_maintenance', 'ai_microgrid_lv3'],
    effects: { maxPlantAutonomyLevel: 3, aiPolicyUnlocked: true, pueAiBonus: 0.04 },
  },
  {
    id: 'tech_a4_robotics',
    track: 'autonomy',
    era: 4,
    tierInTrack: 4,
    nameKo: '로보틱스 핫스왑 + 무인 발전 플랜트',
    nameEn: 'Full Robotics Hot-Swap & Unmanned Plants',
    descriptionKo:
      '랙 서비스 AMR, 배관 크롤러, 자율 점검·청소 드론 및 원격 무인 SMR 안전 제어(Lv.4)로 데이터홀·발전소 완전 무인화 달성.',
    researchPointCost: 700,
    moneyCostUsd: 10_000_000,
    prerequisiteIds: ['tech_a3_ai_ops'],
    opDataRequirement: { minOperatingDays: 250, minAutonomyPct: 40 },
    unlocks: [
      'rack_amr',
      'pipe_crawler',
      'inspection_drone',
      'hall_robot_dock',
      'drone_pad',
      'unmanned_plant_lv4',
    ],
    effects: { maxPlantAutonomyLevel: 4, roboticsUnlocked: true, unmannedSmrUnlocked: true },
  },
];

export const TECH_TREE_BY_ID: Record<string, TechNode> = Object.fromEntries(
  TECH_TREE_CATALOG.map((node) => [node.id, node]),
);

export const INITIAL_UNLOCKED_TECH_IDS: string[] = TECH_TREE_CATALOG.filter(
  (t) => t.researchPointCost === 0 && t.prerequisiteIds.length === 0,
).map((t) => t.id);
