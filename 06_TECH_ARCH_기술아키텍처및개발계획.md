# **SOVEREIGN GRID** — 기술 아키텍처 & 단계별 개발 계획서

---

## 1. 핵심 아키텍처 원칙: **Headless Simulation Core 분리**

하드코어 공학 시뮬레이션 게임에서 가장 중요한 기술적 결정은 **시뮬레이션 엔진(Logic)과 렌더링/UI(View)의 완전한 분리**다.

- **Headless Simulation Core**: 렌더링 없이 순수 데이터(상태 객체 + 결정론적 틱 함수)만으로 실행 가능.
  - 장점 1: 10배속/100배속 고속 시뮬레이션 및 **365일 완전자율 인증 자동 밸런스 테스트(Soak Test)** 가능.
  - 장점 2: 별도 스레드(Web Worker 또는 네이티브 워커 스레드)에서 물리/열역학 연산을 돌려 렌더링 60 FPS 보장.
  - 장점 3: 세이브/로드가 순수 직렬화(JSON/Binary Snapshot)로 단순화되며, 향후 웹 프로토타입 → PC(Steam) 이식이 용이.

### 추천 기술 스택 비교

| 선택지 | 구성 | 장점 | 추천 시점 |
| :--- | :--- | :--- | :--- |
| **Option A (권장 MVP/크로스플랫폼)** | **TypeScript + PixiJS (WebGL2 2D 아이소메트릭) + React(HUD) + Web Worker(시뮬레이션)** | 복잡한 대시보드 UI(전력 차트, 계약표, AI 정책 빌더) 제작 속도가 압도적. 웹 배포·Electron/Tauri로 Steam PC 패키징 가능. | 빠른 MVP 검증 및 UI 비중이 큰 경영 시뮬레이션에 최적 |
| **Option B (네이티브 PC 인디)** | **Godot 4 (C# / GDScript) 또는 Unity (C#)** | 2D 아이소메트릭 타일맵·셰이더(열화상/유체)·대규모 에이전트 성능이 네이티브급. Steam SDK 연동 표준화. | 상용 Steam 본편 풀 프로덕션 단계 |

> **전략**: 시뮬레이션 코어 규격(아래 2장 스키마)을 언어 독립적인 순수 데이터 모델로 유지하면, Option A로 Phase 1~2 웹 프로토타입을 신속히 검증한 뒤 그대로 고도화하거나 Godot/Unity로 코어 로직만 1:1 이식할 수 있다.

---

## 2. 핵심 데이터 스키마 (Core Domain Models)

```typescript
// 1. 캠퍼스 및 데이터홀 타일 상태
interface DataHallGrid {
  hallId: string;
  width: number;               // 예: 32 (32m)
  height: number;              // 예: 32 (32m)
  isSealedLightsOut: boolean;  // 밀폐형 무인 모드 여부
  airTemp: Float32Array;       // 타일별 공기 온도 (°C) — 캐시 친화적 1D 배열
  airflowX: Float32Array;      // 기류 벡터 X
  airflowY: Float32Array;      // 기류 벡터 Y
  containmentMask: Uint8Array; // 비트마스크(N/E/S/W 격벽 여부)
  tiles: HallTileEntity[];     // 설치된 랙, CRAC, CDU, 파이프, 버스웨이, 도크
}

// 2. 전력망 유향 그래프 (Power DAG)
interface PowerNode {
  id: string;
  type: 'GRID_SUB' | 'SOLAR' | 'WIND' | 'BESS' | 'GAS' | 'SOFC' | 'SMR' | 'UPS' | 'PDU' | 'RACK';
  busGroup: 'A' | 'B' | 'SHARED';  // 2N 이중화(Tier IV) 검증용
  ratedKw: number;
  currentLoadKw: number;
  efficiency: number;              // 예: 0.96
  health: number;                  // 0~100
  autonomyLevel: 1 | 2 | 3 | 4;    // 발전/설비별 자율화 등급
  isTripped: boolean;
}

// 3. 15분 전력 시장 & 트레이딩 상태
interface PowerMarketState {
  currentSpotPricePerKwh: number;  // 마이너스 요금 가능
  forecastNext48Ticks: number[];   // 12시간 예측 가격
  activePPAs: PPAContract[];
  activeDREvent: {
    active: boolean;
    targetReductionMw: number;
    rewardMultiplier: number;      // 현물가 대비 3~8x
    remainingTicks: number;
  } | null;
  gridBlackoutRemainingTicks: number;
}

// 4. 데이터 계약 & SLA 추적
interface DataContract {
  id: string;
  clientType: 'COLOCATION' | 'CLOUD_IAAS' | 'HFT_FINANCE' | 'AI_TRAINING' | 'AI_INFERENCE';
  requiredTier: 1 | 2 | 3 | 4;
  slaTarget: number;               // 예: 0.99995
  maxLatencyMs: number;
  contractedItKw: number;
  drCurtailableRatio: number;      // AI 학습: 최대 0.8
  monthlyRevenueUsd: number;
  downtimeSecondsThisMonth: number;
}

// 5. 최종 인증(엔딩) 추적기
interface SovereignCertTracker {
  consecutiveDays: number;         // 목표: 365
  gridImportKwhWindow: number;     // 목표: 0
  humanInterventionsWindow: number;// 목표: 0
  minSlaWindow: number;            // 목표: >= 0.99995
  avgPueWindow: number;            // 목표: <= 1.05
  netCarbonTonsWindow: number;     // 목표: <= 0
  activeItMw: number;              // 목표: >= 100
}
```

---

## 3. 시뮬레이션 성능 최적화 전략

1. **TypedArray 기반 타일 물리**: `Float32Array` 핑퐁 버퍼(Double Buffering)로 32×32 데이터홀 10개(총 10,240타일)의 열확산 연산을 1ms 이내 처리.
2. **그래프 캐싱**: 전력 DAG와 냉각수 파이프 네트워크는 **건물·배관·차단기 상태가 바뀔 때만** 토폴로지를 재계산하고, 평소 Fast Tick에서는 캐시된 순서대로 부하 합산만 수행.
3. **에이전트 경로탐색(A*)**: 타일 변경 시 네비게이션 그리드 캐시 무효화, 다수 인력/로봇은 비동기 경로 요청 큐로 분산.

---

## 4. 단계별 개발 로드맵 (Milestones)

### Phase 1: 코어 시뮬레이션 MVP (약 3~4주)
- **목표**: "데이터홀 설계 + 전력 트레이딩"의 핵심 재미를 최소 UI로 검증.
- **구현 범위**:
  - 단일 데이터홀 2D 그리드 (공랭 랙, CRAC, 아일 컨테인먼트, 버스웨이, UPS).
  - 타일 열확산 + `F1` 열화상 / `F2` 전력 오버레이.
  - 15분 단위 전력 현물가 변동 + BESS 충방전 + 간단한 코로케이션 계약 3종.
- **검증 기준**: 아일 컨테인먼트 유무에 따른 실제 핫스팟·PUE 변화 체감, 현물가 폭등 시 BESS 방전으로 적자 방어 가능.

### Phase 2: 이중 스케일 & 경영 루프 완성 (약 4~6주)
- **목표**: 캠퍼스 외부 ↔ 내부 전환, 혼합 사업 모델, 인력 에이전트 구현.
- **구현 범위**:
  - 2D 아이소메트릭 캠퍼스 뷰 (변전소, 냉각탑, 디젤 발전기, 추가 데이터홀 신축).
  - 직영 클라우드/AI 랙(구매·열화·MTBF·교체) + Tier I~IV SLA 검증 및 위약금.
  - 물리적 인력 에이전트(테크니션·MEP 엔지니어) 이동 및 고장 수리 루프.
  - 기본 기후 시스템(계절·기온·폭염·정전 이벤트).

### Phase 3: 시대 진화, 초하드코어 트레이딩 & 자체 발전 (약 5~6주)
- **목표**: 2000s → 2030s+ 4대 시대, 수냉/액침, DR·역송전, 자체 발전시설 테크트리.
- **구현 범위**:
  - Direct-to-Chip 수냉 파이프(유량/압력/누수) + 건식 냉각기 + 2상 액침냉각.
  - DR(수요반응) 이벤트 + AI 학습 워크로드 감축 연동 + 양방향 역송전(VPP) + PPA 계약.
  - 자체 발전시설(태양광·풍력·가스·SOFC·지열·SMR) + 발전소 운영 인력.
  - 4대 시작 입지(도심/한랭지/사막/해안) 및 단계적 부지 매입.

### Phase 4: 완전자율화(Lights-Out), 규제 & 최종 엔딩 (약 4~5주)
- **목표**: 데이터센터·발전소 완전 무인화, NIMBY/SMR 인허가, 최종 인증 엔딩 및 폴리싱.
- **구현 범위**:
  - AI 정책 규칙 빌더(IF–THEN), 랙 서비스 로봇(AMR), 배관 크롤러, 점검 드론, 밀폐형 Lights-Out 보너스.
  - 소음 오버레이(`F5`), 지역사회 신뢰도, 폐열 지역난방, SMR 3단계 인허가 이벤트.
  - 「Sovereign Autonomous Campus」 365일 인증 추적기 + 무한 샌드박스 모드.
  - 전체 사운드/아이소메트릭 애니메이션 폴리싱 및 자동 밸런스 테스트.

---

## 5. 자동화 테스트 & 밸런스 검증 계획

시뮬레이션 버그(예: 에너지 보존 위반, 무한 돈 복사, PUE < 1.0, 2N 이중화 오판정)를 막기 위해 Headless 코어에 아래 자동 테스트를 상시 실행한다:
1. **열역학 보존 테스트**: 밀폐 공간 내 IT 발열량과 냉각 제거량이 일치할 때 평균 온도가 평형 상태로 수렴하는지 검증.
2. **2N 무중단 절체(Failover) 테스트**: Tier IV 구성에서 A계통 변전소 강제 파괴 시 다운타임이 정확히 `0초`인지 검증.
3. **전력 수지(Power Balance) 테스트**: 모든 틱에서 `공급(자체발전 + BESS방전 + 수전 - 역송전) == 소비(IT×PUE + BESS충전)` 오차 `< 0.01%` 유지 검증.
4. **경제 파산/인플레이션 시뮬레이션(Bot Soak Test)**: 봇이 1~4시대를 자동 플레이하며 각 시대별 ROI, 현금흐름 병목, SMR 자금 조달 가능 시점(게임 내 15~25년 차 목표)을 검증.
