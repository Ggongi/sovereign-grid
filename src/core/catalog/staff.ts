import type { RobotType, RobotUnitCatalogItem, StaffRole, StaffRoleCatalogItem } from '../types';

/**
 * 5 Human Staff Roles — 03_BALANCE_수치밸런싱표.md §5
 */
export const STAFF_ROLE_CATALOG: Record<StaffRole, StaffRoleCatalogItem> = {
  rack_tech: {
    role: 'rack_tech',
    nameKo: '랙 테크니션',
    nameEn: 'Rack Technician',
    monthlySalaryUsd: 5_000,
    moveSpeedMultiplier: 1.0,
    workSpeedMultiplier: 1.0,
    handledTasks: ['repair_rack', 'preventive_replace'],
    shiftCountFor24x7: 3,
    baseErrorRate: 0.03,
    notesKo: '서버 설치, SSD/GPU/PSU 교체 (3교대 기준 팀당 3명 필요)',
  },
  mep_engineer: {
    role: 'mep_engineer',
    nameKo: '설비(MEP) 엔지니어',
    nameEn: 'MEP Facility Engineer',
    monthlySalaryUsd: 7_000,
    moveSpeedMultiplier: 1.0,
    workSpeedMultiplier: 1.0,
    handledTasks: ['repair_cooling', 'repair_power', 'fix_leak', 'clean_solar', 'preventive_replace'],
    shiftCountFor24x7: 3,
    baseErrorRate: 0.025,
    notesKo: '칠러·UPS·변전소·누수 긴급 수리 전담',
  },
  plant_operator: {
    role: 'plant_operator',
    nameKo: '발전소 오퍼레이터',
    nameEn: 'Power Plant Operator',
    monthlySalaryUsd: 10_500,
    moveSpeedMultiplier: 1.0,
    workSpeedMultiplier: 1.0,
    handledTasks: ['repair_power', 'refuel', 'preventive_replace'],
    shiftCountFor24x7: 3,
    baseErrorRate: 0.02,
    notesKo: '디젤/가스/연료전지/지열 운전 및 연료 보급 (발전 Lv.3~4로 대체)',
  },
  nuclear_engineer: {
    role: 'nuclear_engineer',
    nameKo: '원자력 안전 엔지니어',
    nameEn: 'Nuclear Safety Engineer',
    monthlySalaryUsd: 18_000,
    moveSpeedMultiplier: 1.0,
    workSpeedMultiplier: 1.0,
    handledTasks: ['repair_power', 'refuel', 'preventive_replace'],
    shiftCountFor24x7: 3,
    baseErrorRate: 0.005,
    notesKo: 'SMR 초기 운전 및 안전 감시 (SMR Lv.4 원격 무인화 전 필수)',
  },
  security_fire: {
    role: 'security_fire',
    nameKo: '보안/방재 요원',
    nameEn: 'Security & Fire Officer',
    monthlySalaryUsd: 5_500,
    moveSpeedMultiplier: 1.0,
    workSpeedMultiplier: 1.0,
    handledTasks: ['fight_fire'],
    shiftCountFor24x7: 3,
    baseErrorRate: 0.02,
    notesKo: '물리 보안 및 초기 화재 진압 (무인 보안/질소 소화로 대체)',
  },
};

/**
 * 3 Autonomous Robotics Units — 03_BALANCE_수치밸런싱표.md §5
 */
export const ROBOT_CATALOG: Record<RobotType, RobotUnitCatalogItem> = {
  rack_amr: {
    type: 'rack_amr',
    nameKo: '랙 서비스 로봇 (AMR)',
    nameEn: 'Rack Service AMR',
    capexUsd: 150_000,
    monthlyOpexUsd: 1_200,
    moveSpeedMultiplier: 1.6,
    workSpeedMultiplier: 1.6,
    handledTasks: ['repair_rack', 'preventive_replace'],
    coverageRadiusTiles: 12,
    operatesInHall: true,
    operatesOnCampus: false,
    requiresTechId: 'tech_a4_robotics',
    notesKo: '모듈형 랙/GPU/드라이브 무인 핫스왑, 24시간 가동, 휴먼에러 0%',
  },
  pipe_crawler: {
    type: 'pipe_crawler',
    nameKo: '배관/설비 크롤러 로봇',
    nameEn: 'Pipe & Valve Crawler Robot',
    capexUsd: 220_000,
    monthlyOpexUsd: 1_500,
    moveSpeedMultiplier: 1.5,
    workSpeedMultiplier: 1.5,
    handledTasks: ['repair_cooling', 'repair_power', 'fix_leak', 'refuel', 'preventive_replace'],
    coverageRadiusTiles: 14,
    operatesInHall: true,
    operatesOnCampus: true,
    requiresTechId: 'tech_a4_robotics',
    notesKo: '수냉 파이프 누수 예방, 밸브·필터 자동 교체 (데이터홀·발전소 공용)',
  },
  inspection_drone: {
    type: 'inspection_drone',
    nameKo: '자율 점검/청소 드론',
    nameEn: 'Autonomous Inspection & Cleaning Drone',
    capexUsd: 90_000,
    monthlyOpexUsd: 800,
    moveSpeedMultiplier: 2.5,
    workSpeedMultiplier: 2.0,
    handledTasks: ['clean_solar', 'fight_fire', 'repair_power', 'preventive_replace'],
    coverageRadiusTiles: 30,
    operatesInHall: false,
    operatesOnCampus: true,
    requiresTechId: 'tech_a4_robotics',
    notesKo: '캠퍼스 열화상 순찰, 태양광 패널 청소, 외부 발전설비 무인화 필수',
  },
};

export const STAFF_ROLE_LIST: StaffRoleCatalogItem[] = Object.values(STAFF_ROLE_CATALOG);
export const ROBOT_LIST: RobotUnitCatalogItem[] = Object.values(ROBOT_CATALOG);
