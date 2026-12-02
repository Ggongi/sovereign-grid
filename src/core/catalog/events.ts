import type { DynamicEventTemplate } from '../types';

/**
 * Dynamic Events & Crisis Scenarios Catalog — 04_TECHTREE_EVENTS_테크트리및이벤트.md §2
 */
export const EVENT_CATALOG: DynamicEventTemplate[] = [
  // ==========================================================================
  // 2.1 Climate & Grid Events
  // ==========================================================================
  {
    id: 'evt_heat_dome',
    category: 'climate_grid',
    minEra: 1,
    titleKo: '극한 열돔 폭염 (Heat Dome)',
    titleEn: 'Extreme Heat Dome',
    descriptionKo:
      '이상 고온 열돔이 지역을 덮쳐 외기 온도가 +12°C 급등하고 냉각탑 효율이 35% 급락했습니다. 전력 현물가가 5~10배 폭등하며 전력거래소가 긴급 DR을 발령했습니다.',
    durationMediumTicks: 96 * 4, // 4 days
    triggerConditionSummaryKo: '여름철 기온 고점 구간',
    severity: 'critical',
    cooldownDays: 60,
    choices: [
      {
        id: 'dr_aggressive',
        labelKo: 'DR 최대 참여 + BESS 방전',
        descriptionKo: 'AI 학습 부하를 감축하고 BESS를 방전해 고액 DR 정산금을 노립니다.',
        costUsd: 0,
        trustDelta: 2,
        effects: { drCurtailmentTarget: 0.6, bessMode: 'discharge', heatDome: true },
      },
      {
        id: 'full_cooling_override',
        labelKo: '냉각 설비 최대 출력 운전',
        descriptionKo: '전력비 부담을 감수하고 모든 칠러·팬을 100% 가동해 SLA를 사수합니다.',
        costUsd: 25_000,
        trustDelta: 0,
        effects: { coolingBoost: 0.2, heatDome: true },
      },
    ],
  },
  {
    id: 'evt_polar_vortex',
    category: 'climate_grid',
    minEra: 1,
    titleKo: '극한 한파 & 배관 동결 (Polar Vortex)',
    titleEn: 'Polar Vortex Freeze',
    descriptionKo:
      '기록적 한파로 외기 냉각 효율은 극대화되었으나, 외부 상수도·냉각수 배관 동파 위험과 천연가스 가격 급등이 동시에 발생했습니다.',
    durationMediumTicks: 96 * 3, // 3 days
    triggerConditionSummaryKo: '겨울철 한랭지/도심 저온 구간',
    severity: 'warning',
    cooldownDays: 75,
    choices: [
      {
        id: 'heat_tracing',
        labelKo: '배관 히트 트레이싱 긴급 가동 ($40,000)',
        descriptionKo: '외부 배관 열선을 풀가동해 동파 및 누수 사고를 원천 차단합니다.',
        costUsd: 40_000,
        trustDelta: 0,
        effects: { freezeProtection: true, polarVortex: true },
      },
      {
        id: 'accept_freeze_risk',
        labelKo: '현장 점검 강화로 대응',
        descriptionKo: '추가 비용 없이 운영하지만 노후 냉각 배관의 누수 위험이 증가합니다.',
        costUsd: 0,
        trustDelta: 0,
        effects: { pipeLeakRiskMultiplier: 2.5, polarVortex: true },
      },
    ],
  },
  {
    id: 'evt_grid_blackout',
    category: 'climate_grid',
    minEra: 1,
    titleKo: '지역 광역 정전 (Grid Blackout)',
    titleEn: 'Regional Grid Blackout',
    descriptionKo:
      '송전망 사고로 외부 수전 전력이 0 MW로 차단되었습니다! UPS 백업(15분) 내에 비상 발전기 또는 자체 마이크로그리드로 전환해야 합니다.',
    durationMediumTicks: 24, // 6 hours default
    triggerConditionSummaryKo: '전력망 과부하·태풍·노후 계통 사고',
    severity: 'critical',
    cooldownDays: 50,
    choices: [
      {
        id: 'island_failover',
        labelKo: '비상 발전 / BESS 아일랜드 모드 절체',
        descriptionKo: '즉시 비상 디젤·가스·BESS·자체 발전을 총동원해 무중단 운전을 유지합니다.',
        costUsd: 0,
        trustDelta: 1,
        effects: { blackoutTicks: 24, activateBackupGen: true },
      },
      {
        id: 'shed_non_critical',
        labelKo: '비핵심 워크로드 긴급 차단',
        descriptionKo: '저티어 계약을 일시 중단해 핵심 Tier IV 랙의 UPS·발전 용량을 보존합니다.',
        costUsd: 0,
        trustDelta: -1,
        effects: { blackoutTicks: 24, drCurtailmentTarget: 0.8 },
      },
    ],
  },
  {
    id: 'evt_drought_water_limit',
    category: 'climate_grid',
    minEra: 2,
    titleKo: '가뭄 & 공업용수 취수 제한령',
    titleEn: 'Severe Drought Water Restriction',
    descriptionKo:
      '장기 가뭄으로 지자체가 공업용수 취수량을 50% 강제 삭감했습니다. 증발식 냉각탑 초과 사용 시 막대한 과태료와 신뢰도 하락이 부과됩니다.',
    durationMediumTicks: 96 * 10, // 10 days
    triggerConditionSummaryKo: '사막/도심 여름철 가뭄 발생 시',
    severity: 'warning',
    cooldownDays: 90,
    choices: [
      {
        id: 'comply_water_cap',
        labelKo: '취수 제한 준수 (냉각탑 감축)',
        descriptionKo: '증발식 냉각탑 출력을 절반으로 줄이고 건식 냉각기/수온 상향으로 버팁니다.',
        costUsd: 0,
        trustDelta: 3,
        effects: { waterQuotaRatio: 0.5, droughtActive: true },
      },
      {
        id: 'pay_water_surcharge',
        labelKo: '긴급 급수차 조달 ($180,000)',
        descriptionKo: '고비용 외부 급수차로 냉각탑 용수를 확보하지만 지역 여론이 다소 악화됩니다.',
        costUsd: 180_000,
        trustDelta: -4,
        effects: { waterQuotaRatio: 0.9, droughtActive: true },
      },
    ],
  },
  {
    id: 'evt_duck_curve_negative_price',
    category: 'climate_grid',
    minEra: 2,
    titleKo: '마이너스 전기요금 (Duck Curve)',
    titleEn: 'Negative Spot Price (Duck Curve)',
    descriptionKo:
      '맑은 봄·가을 정오 시간대 지역 태양광 발전 과잉으로 현물 전기요금이 -$0.05/kWh로 폭락했습니다! 전기를 소비할수록 정산금을 받습니다.',
    durationMediumTicks: 16, // 4 hours
    triggerConditionSummaryKo: '봄/가을 맑은 정오 태양광 과잉',
    severity: 'success',
    cooldownDays: 30,
    choices: [
      {
        id: 'charge_and_compute',
        labelKo: 'BESS 급속 충전 + AI 배치 최대 가동',
        descriptionKo: 'BESS를 최대 출력으로 충전하고 모든 AI 학습 워크로드를 100% 가동합니다.',
        costUsd: 0,
        trustDelta: 1,
        effects: { bessMode: 'charge', spotPriceOverride: -0.05, drCurtailmentTarget: 0 },
      },
    ],
  },

  // ==========================================================================
  // 2.2 Equipment & Security Incidents
  // ==========================================================================
  {
    id: 'evt_coolant_leak',
    category: 'incident',
    minEra: 2,
    titleKo: '수냉 매니폴드 누수 발생',
    titleEn: 'Coolant Manifold Leak',
    descriptionKo:
      '노후 냉각수 배관 접합부에서 압력 과다로 누수가 감지되었습니다. 신속히 밸브를 차단하지 않으면 하단 랙 누전 및 침수 확산이 발생합니다.',
    durationMediumTicks: 0,
    triggerConditionSummaryKo: '수냉 배관/CDU 건강도 <30% 또는 과압',
    severity: 'critical',
    cooldownDays: 20,
    choices: [
      {
        id: 'emergency_valve_repair',
        labelKo: '긴급 밸브 차단 및 작업 지시 발령',
        descriptionKo: 'MEP/크롤러 로봇에게 최우선 누수 수리 작업(WorkOrder)을 하달합니다.',
        costUsd: 15_000,
        trustDelta: 0,
        effects: { spawnLeakWorkOrder: true },
      },
    ],
  },
  {
    id: 'evt_thermal_runaway_fire',
    category: 'incident',
    minEra: 1,
    titleKo: '열폭주 & 랙 화재 경보',
    titleEn: 'Thermal Runaway & Rack Fire',
    descriptionKo:
      '45°C를 초과한 핫스팟 구역의 노후 PSU에서 열폭주 화재가 발생했습니다! 연기 확산 전에 진압하지 않으면 데이터홀 전체가 정지할 수 있습니다.',
    durationMediumTicks: 0,
    triggerConditionSummaryKo: '핫스팟 >45°C 방치 + 비밀폐 홀',
    severity: 'critical',
    cooldownDays: 25,
    choices: [
      {
        id: 'suppress_fire',
        labelKo: '소화 설비 작동 및 방재팀/드론 긴급 출동',
        descriptionKo: '화재 진압 작업을 최우선 배정하고 인접 랙 전원을 차단합니다.',
        costUsd: 50_000,
        trustDelta: -3,
        effects: { spawnFireWorkOrder: true, resetIncidentFreeDays: true },
      },
    ],
  },
  {
    id: 'evt_bess_thermal_runaway',
    category: 'incident',
    minEra: 2,
    titleKo: 'BESS 배터리 열폭주 위험',
    titleEn: 'BESS Battery Thermal Runaway',
    descriptionKo:
      '대규모 BESS 모듈 중 하나에서 과충전·냉각 불량으로 온도 이상 급등이 감지되었습니다. 대형 화재로 번지면 지역사회 신뢰도가 -25 급락합니다.',
    durationMediumTicks: 0,
    triggerConditionSummaryKo: 'BESS 건강도 <35% 및 고온 상태',
    severity: 'critical',
    cooldownDays: 90,
    choices: [
      {
        id: 'isolate_bess_module',
        labelKo: '이상 모듈 긴급 격리 & 수냉 살수 ($150,000)',
        descriptionKo: '모듈 1기를 희생해 연소 확산을 차단하고 지역사회 신뢰도를 방어합니다.',
        costUsd: 150_000,
        trustDelta: -2,
        effects: { bessHealthPenalty: 15 },
      },
      {
        id: 'attempt_soft_discharge',
        labelKo: '소프트 방전으로 냉각 시도 (리스크 높음)',
        descriptionKo: '비용을 아끼려 시도하지만 실패 시 BESS 화재와 신뢰도 -25 치명타가 발생합니다.',
        costUsd: 0,
        trustDelta: -25,
        effects: { bessFireIncident: true, resetIncidentFreeDays: true },
      },
    ],
  },
  {
    id: 'evt_ddos_physical_intrusion',
    category: 'incident',
    minEra: 2,
    titleKo: 'DDoS 대역폭 공격 / 물리 침입 시도',
    titleEn: 'DDoS & Physical Intrusion Attempt',
    descriptionKo:
      '대형 금융·AI 고객을 노린 대규모 DDoS 트래픽과 캠퍼스 외곽 무단 침입 시도가 동시에 탐지되었습니다.',
    durationMediumTicks: 8,
    triggerConditionSummaryKo: 'HFT/AI 대형 계약 보유 시',
    severity: 'warning',
    cooldownDays: 45,
    choices: [
      {
        id: 'activate_scrubbing',
        labelKo: '이중 광통신 스크러빙 & 보안 경계 격상 ($35,000)',
        descriptionKo: '즉시 트래픽 스크러빙을 가동해 지연시간 상승과 SLA 위반을 방지합니다.',
        costUsd: 35_000,
        trustDelta: 1,
        effects: { mitigateDdos: true },
      },
      {
        id: 'absorb_traffic',
        labelKo: '자체 방화벽으로 버티기',
        descriptionKo: '네트워크 지연시간이 일시적으로 +12ms 증가합니다.',
        costUsd: 0,
        trustDelta: -1,
        effects: { tempLatencyPenaltyMs: 12 },
      },
    ],
  },

  // ==========================================================================
  // 2.3 Market, Policy & Community (NIMBY / SMR) Events
  // ==========================================================================
  {
    id: 'evt_ai_boom_gpu_shortage',
    category: 'market_policy',
    minEra: 3,
    titleKo: 'AI 붐 & GPU 공급 대란',
    titleEn: 'AI Boom & GPU Supply Crunch',
    descriptionKo:
      '글로벌 생성형 AI 폭증으로 GPU 랙 구매가가 1.6배 폭등하는 대신 AI 학습 계약 단가가 2.2배 급등했습니다! 장기 선구매 계약을 체결하시겠습니까?',
    durationMediumTicks: 96 * 90, // 90 days
    triggerConditionSummaryKo: '3시대 진입 시',
    severity: 'info',
    cooldownDays: 365,
    choices: [
      {
        id: 'lock_gpu_supply',
        labelKo: 'GPU 장기 선구매 계약 체결 ($3,000,000)',
        descriptionKo: '선급금을 지불해 GPU 가격 인상을 1.15x로 억제하면서 AI 계약 2.2x 호황을 누립니다.',
        costUsd: 3_000_000,
        trustDelta: 0,
        effects: { gpuPriceMultiplier: 1.15, aiContractPriceMultiplier: 2.2 },
      },
      {
        id: 'ride_spot_hardware',
        labelKo: '현물 시장 대응 (선구매 없음)',
        descriptionKo: 'GPU 랙 구매가가 1.6배 상승하고 AI 계약 단가는 2.2배 상승합니다.',
        costUsd: 0,
        trustDelta: 0,
        effects: { gpuPriceMultiplier: 1.6, aiContractPriceMultiplier: 2.2 },
      },
    ],
  },
  {
    id: 'evt_nimby_noise_protest',
    category: 'market_policy',
    minEra: 1,
    titleKo: '소음 민원 및 확장 반대 시위 (NIMBY)',
    titleEn: 'NIMBY Noise Protest & Expansion Freeze',
    descriptionKo:
      '캠퍼스 경계 소음이 30일 이상 법적 기준을 초과해 주민 반대 시위가 발생했습니다. 부지 확장 및 변전소 증설 허가가 6개월간 동결됩니다.',
    durationMediumTicks: 0,
    triggerConditionSummaryKo: '경계 소음 기준 30일 초과 누적',
    severity: 'critical',
    cooldownDays: 120,
    choices: [
      {
        id: 'community_mitigation_fund',
        labelKo: '주민 방음 기금 조성 & 공원 기부 ($600,000)',
        descriptionKo: '확장 동결을 60일로 단축하고 지역사회 신뢰도를 +10 회복합니다.',
        costUsd: 600_000,
        trustDelta: 10,
        effects: { expansionFrozenDays: 60 },
      },
      {
        id: 'accept_freeze',
        labelKo: '행정 처분 수용 (180일 확장 동결)',
        descriptionKo: '비용을 아끼지만 6개월간 필지 매입 및 변전소 증설이 중단됩니다.',
        costUsd: 0,
        trustDelta: -8,
        effects: { expansionFrozenDays: 180 },
      },
    ],
  },
  {
    id: 'evt_carbon_tax_re100_mandate',
    category: 'market_policy',
    minEra: 2,
    titleKo: '탄소세 인상 & 글로벌 RE100 법안',
    titleEn: 'Carbon Tax Hike & RE100 Mandate',
    descriptionKo:
      '정부가 탄소세를 톤당 $30에서 $150로 단계적 인상하고, 글로벌 빅테크 신규 계약에 RE100(무탄소 에너지) 증빙을 의무화했습니다.',
    durationMediumTicks: 0,
    triggerConditionSummaryKo: '2~3시대 전환기',
    severity: 'warning',
    cooldownDays: 365,
    choices: [
      {
        id: 'pledge_re100',
        labelKo: '24/7 무탄소(CFE) 로드맵 공식 선언',
        descriptionKo: '탄소세 인상과 RE100 요건을 수용하고 지역사회 신뢰도 +6을 확보합니다.',
        costUsd: 0,
        trustDelta: 6,
        effects: { carbonTaxPerTon: 150, re100Mandated: true },
      },
    ],
  },
  {
    id: 'evt_municipal_district_heating_pact',
    category: 'market_policy',
    minEra: 2,
    titleKo: '지자체 폐열 지역난방 협약 제안',
    titleEn: 'Municipal Waste-Heat District Heating Pact',
    descriptionKo:
      '인근 신도시와 스마트팜 단지에서 데이터센터 폐열을 난방용으로 공급해 달라는 협약을 제안했습니다. 초기 배관비를 분담하면 신뢰도가 크게 오릅니다.',
    durationMediumTicks: 0,
    triggerConditionSummaryKo: '2~3시대 및 신뢰도 40 이상',
    severity: 'success',
    cooldownDays: 365,
    choices: [
      {
        id: 'sign_heating_pact',
        labelKo: '폐열 공급 협약 체결 ($800,000)',
        descriptionKo: '지역사회 신뢰도 +15 즉시 상승 및 폐열 지역난방 스테이션 연구가 가속됩니다.',
        costUsd: 800_000,
        trustDelta: 15,
        effects: { districtHeatingActive: true, bonusResearchPoints: 100 },
      },
      {
        id: 'decline_heating_pact',
        labelKo: '보류 (추후 자체 건설)',
        descriptionKo: '초기 투자 없이 넘어갑니다.',
        costUsd: 0,
        trustDelta: 0,
        effects: {},
      },
    ],
  },
  {
    id: 'evt_smr_licensing_hearing',
    category: 'market_policy',
    minEra: 4,
    titleKo: 'SMR 공청회 & 원자력 안전 심사',
    titleEn: 'SMR Public Hearing & Nuclear Safety Review',
    descriptionKo:
      'SMR 소형모듈원자로 건설을 위한 공식 3단계 심사(① 공청회[신뢰도 80+] → ② 무사고 감사[2년 무사고] → ③ 정전·냉각상실 스트레스 테스트)를 진행합니다.',
    durationMediumTicks: 0,
    triggerConditionSummaryKo: '4시대 SMR 기술 해금 후 심사 신청 시',
    severity: 'info',
    cooldownDays: 30,
    choices: [
      {
        id: 'proceed_smr_stage',
        labelKo: '안전 심사 예치금 납부 및 단계 진행 ($5,000,000)',
        descriptionKo: '조건 충족 시 다음 SMR 인허가 단계를 통과합니다.',
        costUsd: 5_000_000,
        trustDelta: 2,
        effects: { advanceSmrStage: true },
      },
      {
        id: 'postpone_smr_stage',
        labelKo: '준비 보완 후 재신청',
        descriptionKo: '신뢰도와 무사고 일수를 더 쌓은 뒤 다시 신청합니다.',
        costUsd: 0,
        trustDelta: 0,
        effects: {},
      },
    ],
  },
];

export const EVENT_CATALOG_BY_ID: Record<string, DynamicEventTemplate> = Object.fromEntries(
  EVENT_CATALOG.map((evt) => [evt.id, evt]),
);
