import {
  Award,
  Building2,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Compass,
  FileText,
  Flame,
  Hammer,
  Minimize2,
  RotateCcw,
  Sparkles,
  Wallet,
  X,
  Zap,
} from 'lucide-react';
import { SECRETARY, type SecretaryMood } from './secretary';
import { useGameStore } from './store';

interface TutorialStepDef {
  id: string;
  title: string;
  subtitle: string;
  icon: typeof Compass;
  mood: SecretaryMood;
  speech: string;
  tips: string[];
  checkCompleted: () => boolean;
  actionLabel?: string;
  onAction?: () => void;
  secondaryActionLabel?: string;
  onSecondaryAction?: () => void;
}

export function TutorialOverlay() {
  const state = useGameStore((s) => s.state);
  useGameStore((s) => s.revision);
  const tutorialOpen = useGameStore((s) => s.tutorialOpen);
  const tutorialMinimized = useGameStore((s) => s.tutorialMinimized);
  const tutorialStep = useGameStore((s) => s.tutorialStep);
  const cameraScale = useGameStore((s) => s.cameraScale);
  const overlayMode = useGameStore((s) => s.overlayMode);
  const activeModal = useGameStore((s) => s.activeModal);
  const buildDrawerOpen = useGameStore((s) => s.buildDrawerOpen);
  const placementGhost = useGameStore((s) => s.placementGhost);

  const setTutorialStep = useGameStore((s) => s.setTutorialStep);
  const setTutorialMinimized = useGameStore((s) => s.setTutorialMinimized);
  const closeTutorial = useGameStore((s) => s.closeTutorial);
  const setCameraScale = useGameStore((s) => s.setCameraScale);
  const setOverlayMode = useGameStore((s) => s.setOverlayMode);
  const setActiveModal = useGameStore((s) => s.setActiveModal);
  const setBuildDrawerOpen = useGameStore((s) => s.setBuildDrawerOpen);
  const dispatch = useGameStore((s) => s.dispatch);

  if (!tutorialOpen) return null;

  const steps: TutorialStepDef[] = [
    {
      id: 'welcome',
      title: '1. 취임을 축하드립니다, 대표님!',
      subtitle: '캠퍼스 기본 조작 & 상단 지표 안내',
      icon: Compass,
      mood: 'happy',
      speech:
        '안녕하세요 대표님! 전담 수석 비서 서아입니다. 오늘부터 대표님과 함께 이 초기 코로케이션 캠퍼스를 세계 최고의 100MW 무인 SMR AI 데이터센터로 키워나갈게요!',
      tips: [
        '화면 이동: 마우스 드래그 · 확대/축소: 마우스 휠',
        '시간 제어: Space(일시정지), 숫자키 1~4(배속 조절)',
        '상단 HUD의 현금·전력·자율화·신뢰도는 클릭하면 바로 관리 창이 열립니다.',
      ],
      checkCompleted: () => !state.paused && state.totalSimSeconds > 0,
      actionLabel: state.paused ? '시뮬레이션 시작하기 (1x)' : undefined,
      onAction: () => dispatch({ type: 'SET_SPEED', speed: 1 }),
    },
    {
      id: 'enter_hall',
      title: '2. 데이터홀 내부를 점검해 볼까요?',
      subtitle: '캠퍼스(거시) ↔ 데이터홀(미시) 2단 뷰',
      icon: Building2,
      mood: 'normal',
      speech:
        '대표님, 지금 보고 계신 화면은 캠퍼스 전경이에요. 변전소와 냉각탑이 한눈에 보이죠? 이제 데이터홀 건물 안으로 들어가 서버 랙과 냉기류를 직접 확인해 보시죠!',
      tips: [
        'Tab 키를 누르거나 캠퍼스의 데이터홀 건물을 클릭하면 내부로 진입합니다.',
        '내부 좌측 패널에서 [지상 설비 / 이중바닥·배관 / 천장 버스웨이] 레이어를 볼 수 있어요.',
      ],
      checkCompleted: () => cameraScale === 'hall',
      actionLabel: cameraScale === 'hall' ? '캠퍼스 전경으로 나오기' : '데이터홀 내부로 이동 (Tab)',
      onAction: () => setCameraScale(cameraScale === 'hall' ? 'campus' : 'hall'),
    },
    {
      id: 'overlay',
      title: '3. 공학 오버레이로 문제 예방하기',
      subtitle: 'F1~F7 실시간 히트맵 & 계통도',
      icon: Flame,
      mood: 'normal',
      speech:
        '대표님, 데이터센터 운영에서 가장 무서운 게 과열과 전력 과부하예요! 좌측 공학 오버레이(F1~F7)를 켜두시면 숨은 핫스팟을 즉시 찾으실 수 있어요.',
      tips: [
        'F1 열화상: 타일 온도(°C)와 냉기류 확인 (45°C 이상 시 스로틀링·화재 위험)',
        'F2 전력 계통: 2N Bus A/B 이중화 경로 및 부하율 점검',
        'F7 수익성: 랙별 실시간 흑자/적자 히트맵 확인',
      ],
      checkCompleted: () => overlayMode !== 'none',
      actionLabel: overlayMode === 'thermal' ? '오버레이 끄기' : 'F1 열화상 켜보기',
      onAction: () => setOverlayMode(overlayMode === 'thermal' ? 'none' : 'thermal'),
    },
    {
      id: 'contracts',
      title: '4. 고객사 계약으로 매출 확보!',
      subtitle: '데이터 계약 수주 & SLA 관리',
      icon: FileText,
      mood: 'normal',
      speech:
        '대표님, 유휴 서버 랙을 놀려두면 전기료와 유지비만 나가요. 하단 [데이터 계약] 데스크에서 조건이 좋은 고객사 제안을 수주해 매출을 올려보시죠!',
      tips: [
        '요구 Tier 등급과 전력(kW) 여유량을 확인하고 계약을 체결하세요.',
        'SLA 가동률이 미달하면 월말 위약금이 나오니 냉각과 전력 백업이 중요합니다.',
      ],
      checkCompleted: () => activeModal === 'contracts' || state.contracts.length > 1,
      actionLabel: '데이터 계약 데스크 열기',
      onAction: () => setActiveModal('contracts'),
    },
    {
      id: 'build',
      title: '5. 설비 증설 및 캠퍼스 확장',
      subtitle: '랙 · 냉각기 · 발전 설비 배치',
      icon: Hammer,
      mood: 'normal',
      speech:
        '수주가 늘어나면 하단 [건설] 메뉴에서 서버 랙과 냉각 설비를 증설해 주세요, 대표님! 캠퍼스 뷰와 데이터홀 뷰에 따라 건설할 수 있는 시설 목록이 달라집니다.',
      tips: [
        'PDU 1대는 반경 8칸 내 모든 랙에 자동 급전합니다. (천장 버스웨이는 8칸 밖 먼 랙 연장용, 필수 아님)',
        'Bus A·B 이중화 이유: 한쪽 변전소·UPS가 고장나도 무중단 운영(SLA 보호) + 고수익 Tier III/IV 계약 해금!',
        '배치 모드에서 R 키로 회전, Esc 키로 취소할 수 있으며, 2N 이중화 랙은 [공용] 계통으로 배치하세요.',
      ],
      checkCompleted: () => buildDrawerOpen || placementGhost !== null,
      actionLabel: buildDrawerOpen ? '건설 메뉴 닫기' : '건설 팔레트 열기',
      onAction: () => {
        setActiveModal(null);
        setBuildDrawerOpen(!buildDrawerOpen);
      },
    },
    {
      id: 'cashflow',
      title: '6. 캐시플로우 & 전력시장 챙기기',
      subtitle: '월간 현금흐름 손익 · 대출 · 에너지 차익',
      icon: Wallet,
      mood: 'normal',
      speech:
        '대표님, 현금이 바닥나 적자가 30일 넘게 이어지면 파산 위험이 생겨요! [캐시플로우] 메뉴에서 유입·유출 내역과 대출을 관리하고, [전력시장]에서 전기요금을 아껴보세요.',
      tips: [
        '상단 현금 지표나 하단 [캐시플로우] 버튼으로 언제든 손익계산서를 확인할 수 있어요.',
        'BESS 배터리와 PPA 장기계약을 활용하면 피크 시간대 전기요금을 크게 줄일 수 있습니다.',
      ],
      checkCompleted: () => activeModal === 'cashflow' || activeModal === 'power',
      actionLabel: '캐시플로우 열기',
      onAction: () => setActiveModal('cashflow'),
      secondaryActionLabel: '전력시장 열기',
      onSecondaryAction: () => setActiveModal('power'),
    },
    {
      id: 'roadmap',
      title: '7. 준비 완료! 대표님을 응원합니다',
      subtitle: 'R&D → 자율화 → Sovereign 인증 도전',
      icon: Award,
      mood: 'happy',
      speech:
        '기본 브리핑은 모두 끝났습니다, 대표님! 이제 R&D로 액침냉각·로봇·SMR을 해금해 100MW 무인 캠퍼스 최종 인증에 도전해 보세요. 긴급 결재가 생기면 제가 바로 보고드릴게요!',
      tips: [
        '[R&D]: 시대별(Era 1→4) 핵심 냉각·전력·자동화 기술 연구',
        '[인력·AI정책]: 엔지니어 채용, 유지보수 로봇 배치, 자동 운영 규칙 설정',
        '[인증]: 100MW · 무인 운영 · 탄소중립 · Tier IV SLA를 365일 달성하면 최종 승리!',
      ],
      checkCompleted: () => true,
      actionLabel: 'R&D 트리 살펴보기',
      onAction: () => setActiveModal('tech'),
    },
  ];

  const clampedIdx = Math.max(0, Math.min(steps.length - 1, tutorialStep));
  const current = steps[clampedIdx];
  const Icon = current.icon;
  const isStepDone = current.checkCompleted();
  const isLastStep = clampedIdx === steps.length - 1;
  const activeMood: SecretaryMood = isStepDone && !isLastStep ? 'happy' : current.mood;

  // Minimized floating secretary pill
  if (tutorialMinimized) {
    return (
      <div className="pointer-events-auto fixed bottom-[72px] left-3 z-50">
        <button
          type="button"
          onClick={() => setTutorialMinimized(false)}
          className="sg-panel flex items-center gap-2 rounded-full border-cyan-500/60 bg-slate-950/95 pl-1.5 pr-3.5 py-1 text-xs font-semibold text-cyan-100 shadow-xl hover:border-cyan-400 hover:text-white transition-all"
        >
          <img
            src={SECRETARY.portraits.normal}
            alt={SECRETARY.nameKo}
            className="h-7 w-7 rounded-full object-cover object-top border border-cyan-400"
          />
          <span>서아 비서 가이드</span>
          <span className="rounded-full bg-cyan-500/20 px-2 py-0.5 font-mono text-[10px] text-cyan-300">
            {clampedIdx + 1}/{steps.length}
          </span>
        </button>
      </div>
    );
  }

  return (
    <aside className="pointer-events-auto fixed bottom-[72px] left-3 z-50 w-[410px] max-w-[calc(100vw-24px)]">
      <div className="sg-panel rounded-2xl border-cyan-400/50 bg-slate-950/95 shadow-[0_0_40px_rgba(34,211,238,0.18)] overflow-hidden">
        {/* Top Progress Header */}
        <div className="flex items-center justify-between border-b border-slate-800 bg-gradient-to-r from-cyan-950/70 via-slate-900/95 to-slate-950 px-3.5 py-2">
          <div className="flex items-center gap-2">
            <Sparkles className="h-3.5 w-3.5 text-cyan-400" />
            <span className="text-xs font-extrabold text-cyan-100">
              {SECRETARY.nameKo} 비서의 대표님 전용 가이드
            </span>
            <span className="rounded-full bg-cyan-500/20 px-2 py-0.2 font-mono text-[10px] font-bold text-cyan-300">
              {clampedIdx + 1} / {steps.length}
            </span>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setTutorialStep(0)}
              className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
              title="처음부터 다시 보기"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setTutorialMinimized(true)}
              className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
              title="최소화"
            >
              <Minimize2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={closeTutorial}
              className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
              title="가이드 닫기"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Step Progress Bar */}
        <div className="flex gap-1 px-3.5 pt-2.5">
          {steps.map((s, idx) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setTutorialStep(idx)}
              className={`h-1.5 flex-1 rounded-full transition-all ${
                idx === clampedIdx
                  ? 'bg-cyan-400 shadow-[0_0_8px_rgba(34,211,238,0.8)]'
                  : idx < clampedIdx
                    ? 'bg-emerald-500/75'
                    : 'bg-slate-800 hover:bg-slate-700'
              }`}
              title={s.title}
            />
          ))}
        </div>

        {/* Visual Novel Character + Speech Body */}
        <div className="p-3.5 space-y-3">
          <div className="flex items-start gap-3">
            {/* Secretary Portrait */}
            <div className="relative shrink-0">
              <div className="h-24 w-24 overflow-hidden rounded-xl border-2 border-cyan-400/60 shadow-lg bg-slate-900">
                <img
                  src={SECRETARY.portraits[activeMood]}
                  alt={SECRETARY.nameKo}
                  className="h-full w-full object-cover object-top"
                />
              </div>
              <div className="mt-1 text-center">
                <span className="inline-block rounded-full border border-cyan-500/40 bg-cyan-500/15 px-2 py-0.2 text-[10px] font-bold text-cyan-200">
                  {SECRETARY.nameKo} · 비서
                </span>
              </div>
            </div>

            {/* Title & Speech Bubble */}
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex items-start justify-between gap-1.5">
                <div>
                  <h3 className="flex items-center gap-1.5 text-sm font-extrabold text-white leading-snug">
                    <Icon className="h-3.5 w-3.5 text-cyan-400 shrink-0" />
                    <span>{current.title}</span>
                  </h3>
                  <p className="text-[10px] text-cyan-300/80">{current.subtitle}</p>
                </div>
                {isStepDone && !isLastStep && (
                  <span className="flex items-center gap-1 rounded-full border border-emerald-500/50 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300 shrink-0">
                    <CheckCircle2 className="h-3 w-3" />
                    완료!
                  </span>
                )}
              </div>

              <div className="rounded-xl border border-cyan-500/25 bg-slate-900/90 px-3 py-2 text-xs text-slate-100 leading-relaxed">
                “{current.speech}”
              </div>
            </div>
          </div>

          {/* Concise Key Tips */}
          <ul className="space-y-1 rounded-xl border border-slate-800 bg-slate-900/65 p-2.5 text-[11px] text-slate-300">
            {current.tips.map((tip) => (
              <li key={tip} className="flex items-start gap-1.5 leading-snug">
                <Zap className="h-3 w-3 mt-0.5 text-amber-400 shrink-0" />
                <span>{tip}</span>
              </li>
            ))}
          </ul>

          {/* Interactive Helper Action Button(s) */}
          {(current.actionLabel || current.secondaryActionLabel) && (
            <div className="flex flex-wrap gap-1.5">
              {current.actionLabel && current.onAction && (
                <button
                  type="button"
                  onClick={current.onAction}
                  className="flex-1 rounded-lg border border-cyan-400/60 bg-cyan-500/15 px-3 py-1.5 text-xs font-bold text-cyan-200 hover:bg-cyan-500/25 hover:text-white transition-colors"
                >
                  {current.actionLabel}
                </button>
              )}
              {current.secondaryActionLabel && current.onSecondaryAction && (
                <button
                  type="button"
                  onClick={current.onSecondaryAction}
                  className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:border-cyan-400/50 hover:text-white transition-colors"
                >
                  {current.secondaryActionLabel}
                </button>
              )}
            </div>
          )}
        </div>

        {/* Footer Navigation */}
        <div className="flex items-center justify-between border-t border-slate-800 bg-slate-900/75 px-3.5 py-2">
          <button
            type="button"
            disabled={clampedIdx === 0}
            onClick={() => setTutorialStep(clampedIdx - 1)}
            className="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-300 hover:bg-slate-800 hover:text-white disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
            <span>이전</span>
          </button>

          <button
            type="button"
            onClick={closeTutorial}
            className="text-[11px] text-slate-400 hover:text-slate-200"
          >
            건너뛰기
          </button>

          {isLastStep ? (
            <button
              type="button"
              onClick={closeTutorial}
              className="flex items-center gap-1 rounded-lg bg-emerald-500 px-3.5 py-1 text-xs font-bold text-slate-950 hover:bg-emerald-400 transition-colors"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>운영 시작!</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setTutorialStep(clampedIdx + 1)}
              className="flex items-center gap-1 rounded-lg bg-cyan-500 px-3.5 py-1 text-xs font-bold text-slate-950 hover:bg-cyan-400 transition-colors"
            >
              <span>다음</span>
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>
    </aside>
  );
}
