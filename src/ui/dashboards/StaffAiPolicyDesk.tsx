import { useState } from 'react';
import {
  Bot,
  Cpu,
  Plus,
  Power,
  Trash2,
  UserMinus,
  UserPlus,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { ROBOT_LIST, STAFF_ROLE_LIST } from '@/core/catalog';
import type {
  PolicyAction,
  PolicyActionType,
  PolicyMetric,
  PolicyOperator,
  StaffRole,
} from '@/core/types';
import { formatUsd } from '../format';
import { useGameStore } from '../store';

type StaffTab = 'staff' | 'robots' | 'ai_policy';

const METRIC_LABELS: Record<PolicyMetric, { label: string; unit: string; defaultVal: number }> = {
  spot_price: { label: '전력 현물가', unit: '$/kWh', defaultVal: 0.35 },
  bess_soc: { label: 'BESS 잔량', unit: '%', defaultVal: 25 },
  wet_bulb_c: { label: '외기 습구온도', unit: '°C', defaultVal: 15 },
  dry_bulb_c: { label: '외기 건구온도', unit: '°C', defaultVal: 32 },
  dr_active: { label: 'DR 이벤트 발령 (1=발령)', unit: '', defaultVal: 1 },
  min_equipment_health: { label: '최저 설비 건강도', unit: '%', defaultVal: 20 },
  grid_blackout: { label: '외부 전력망 정전 (1=정전)', unit: '', defaultVal: 1 },
  max_hall_temp: { label: '홀 최고 온도', unit: '°C', defaultVal: 34 },
};

const ACTION_LABELS: Record<PolicyActionType, { label: string; needsValue?: boolean }> = {
  bess_discharge: { label: 'BESS 강제 방전' },
  bess_charge: { label: 'BESS 최대 충전' },
  bess_auto: { label: 'BESS 자동 차익 모드' },
  set_dr_curtailment: { label: 'AI 학습 DR 감축률 설정 (0~0.8)', needsValue: true },
  enable_free_cooling: { label: '외기 냉각(Free Cooling) 우선' },
  dispatch_preventive_maintenance: { label: '로봇 예지 보전 자동 발주' },
  activate_backup_gen: { label: '비상/가스 발전기 즉시 투입' },
  maximize_ai_batch: { label: 'AI 배치 학습 100% 최대 가동' },
};

const OPERATORS: PolicyOperator[] = ['>', '>=', '<', '<=', '=='];

export function StaffAiPolicyDesk() {
  const state = useGameStore((s) => s.state);
  useGameStore((s) => s.revision);
  const activeModal = useGameStore((s) => s.activeModal);
  const setActiveModal = useGameStore((s) => s.setActiveModal);
  const dispatch = useGameStore((s) => s.dispatch);

  const [tab, setTab] = useState<StaffTab>('staff');
  const [hireShift, setHireShift] = useState<'day' | 'swing' | 'night'>('day');

  // AI Policy Builder State
  const [ruleName, setRuleName] = useState('고단가 피크 방어');
  const [m1, setM1] = useState<PolicyMetric>('spot_price');
  const [op1, setOp1] = useState<PolicyOperator>('>');
  const [v1, setV1] = useState<number>(0.35);
  const [useSecond, setUseSecond] = useState(true);
  const [m2, setM2] = useState<PolicyMetric>('bess_soc');
  const [op2, setOp2] = useState<PolicyOperator>('>');
  const [v2, setV2] = useState<number>(25);
  const [act1, setAct1] = useState<PolicyActionType>('bess_discharge');
  const [act1Val, setAct1Val] = useState<number>(0.5);
  const [useSecondAct, setUseSecondAct] = useState(true);
  const [act2, setAct2] = useState<PolicyActionType>('set_dr_curtailment');
  const [act2Val, setAct2Val] = useState<number>(0.5);

  if (activeModal !== 'staff') return null;

  const roboticsUnlocked = state.research.unlockedTechIds.includes('tech_a4_robotics');
  const aiPolicyUnlocked = state.research.unlockedTechIds.includes('tech_a3_ai_ops');

  const handleAddPolicy = () => {
    const actions: PolicyAction[] = [
      ACTION_LABELS[act1].needsValue ? { type: act1, value: act1Val } : { type: act1 },
    ];
    if (useSecondAct) {
      actions.push(
        ACTION_LABELS[act2].needsValue ? { type: act2, value: act2Val } : { type: act2 },
      );
    }
    dispatch(
      {
        type: 'ADD_AI_POLICY',
        rule: {
          name: ruleName.trim() || '사용자 정의 AI 규칙',
          enabled: true,
          condition: { metric: m1, op: op1, value: v1 },
          secondaryCondition: useSecond ? { metric: m2, op: op2, value: v2 } : undefined,
          actions,
        },
      },
      '새 AI 자율 정책 규칙을 추가했습니다.',
    );
  };

  return (
    <div className="pointer-events-auto fixed inset-0 z-40 flex items-center justify-center bg-slate-950/75 backdrop-blur-sm p-4">
      <div className="sg-panel flex max-h-[88vh] w-full max-w-5xl flex-col rounded-xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3">
          <div className="flex items-center gap-2.5">
            <Bot className="h-5 w-5 text-violet-400" />
            <div>
              <h2 className="text-base font-bold text-white">
                인력 · 로보틱스 & AI 자율 운영 정책 데스크
              </h2>
              <p className="text-xs text-slate-400">
                데이터홀·발전소 이중 자율화 트랙 관리, 3교대 인력, 무인 로봇 플릿, IF–THEN 정책 빌더
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setActiveModal(null)}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Split Autonomy Gauges */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 border-b border-slate-800 bg-slate-900/60 px-5 py-3 text-xs">
          <div className="space-y-1">
            <div className="flex justify-between">
              <span className="text-slate-300 font-medium">데이터홀 자율화율 (DC)</span>
              <span className="font-mono font-bold text-cyan-300">
                {Math.round(state.dcAutonomyPct)}%
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800">
              <div
                className="h-full bg-cyan-400 transition-all"
                style={{ width: `${Math.min(100, state.dcAutonomyPct)}%` }}
              />
            </div>
          </div>

          <div className="space-y-1">
            <div className="flex justify-between">
              <span className="text-slate-300 font-medium">자체 발전시설 자율화율 (Power)</span>
              <span className="font-mono font-bold text-amber-300">
                {Math.round(state.powerAutonomyPct)}%
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800">
              <div
                className="h-full bg-amber-400 transition-all"
                style={{ width: `${Math.min(100, state.powerAutonomyPct)}%` }}
              />
            </div>
          </div>

          <div className="space-y-1">
            <div className="flex justify-between">
              <span className="text-slate-300 font-medium">통합 캠퍼스 자율화율</span>
              <span className="font-mono font-bold text-violet-300">
                {Math.round(state.overallAutonomyPct)}%
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800">
              <div
                className="h-full bg-violet-400 transition-all"
                style={{ width: `${Math.min(100, state.overallAutonomyPct)}%` }}
              />
            </div>
          </div>
        </div>

        {/* Sub-tabs */}
        <div className="flex items-center gap-1.5 border-b border-slate-800 px-5 py-2 text-xs">
          {(
            [
              { id: 'staff', label: `현장 인력 (${state.staff.length}명)`, icon: Users },
              {
                id: 'robots',
                label: `로봇 플릿 (${state.robots.length}대) · 작업열 (${state.workOrders.length})`,
                icon: Wrench,
              },
              {
                id: 'ai_policy',
                label: `IF–THEN AI 정책 (${state.aiPolicies.length})`,
                icon: Cpu,
              },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`flex items-center gap-1.5 rounded-lg border px-3 py-1 font-semibold transition-colors ${
                  tab === t.id
                    ? 'border-violet-400/70 bg-violet-500/20 text-violet-100'
                    : 'border-slate-700/60 bg-slate-900 text-slate-300 hover:bg-slate-800'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        {/* Content */}
        <div className="overflow-y-auto p-5 text-xs space-y-4">
          {tab === 'staff' && (
            <>
              {/* Shift Selector + Role Hiring Cards */}
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-200">직군별 신규 채용 (채용비 월급 50%)</span>
                <div className="flex items-center gap-1 font-mono text-[11px]">
                  <span className="text-slate-400 mr-1">배치 교대조:</span>
                  {(
                    [
                      { id: 'day', label: '주간 (08~16)' },
                      { id: 'swing', label: '오후 (16~24)' },
                      { id: 'night', label: '야간 (00~08)' },
                    ] as const
                  ).map((sh) => (
                    <button
                      key={sh.id}
                      type="button"
                      onClick={() => setHireShift(sh.id)}
                      className={`rounded border px-2 py-0.5 ${
                        hireShift === sh.id
                          ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200'
                          : 'border-slate-700 bg-slate-900 text-slate-400'
                      }`}
                    >
                      {sh.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-2.5">
                {STAFF_ROLE_LIST.map((roleSpec) => {
                  const count = state.staff.filter((s) => s.role === roleSpec.role).length;
                  const salary = Math.round(roleSpec.monthlySalaryUsd * state.site.laborCostMultiplier);
                  return (
                    <div
                      key={roleSpec.role}
                      className="rounded-xl border border-slate-700/80 bg-slate-900/80 p-3 flex flex-col justify-between space-y-2"
                    >
                      <div className="space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-white">{roleSpec.nameKo}</span>
                          <span className="rounded bg-slate-800 px-1.5 py-0.2 font-mono text-[10px] text-cyan-300">
                            {count}명
                          </span>
                        </div>
                        <p className="text-[10px] text-slate-400 leading-snug">{roleSpec.notesKo}</p>
                      </div>
                      <div className="space-y-1.5 pt-1.5 border-t border-slate-800">
                        <div className="font-mono text-[10px] text-amber-300">
                          월급 {formatUsd(salary)}
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            dispatch(
                              {
                                type: 'HIRE_STAFF',
                                role: roleSpec.role as StaffRole,
                                shift: hireShift,
                              },
                              `${roleSpec.nameKo} (${hireShift}) 채용 완료`,
                            )
                          }
                          className="flex w-full items-center justify-center gap-1 rounded bg-cyan-500/20 border border-cyan-500/50 py-1 font-semibold text-cyan-200 hover:bg-cyan-500/30"
                        >
                          <UserPlus className="h-3 w-3" />
                          <span>채용</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Active Staff Table */}
              <div className="rounded-xl border border-slate-800 bg-slate-950/70 overflow-x-auto">
                <table className="w-full text-left text-[11px]">
                  <thead className="border-b border-slate-800 bg-slate-900/90 text-slate-400">
                    <tr>
                      <th className="px-3 py-2">이름 / 직군</th>
                      <th className="px-3 py-2">교대조</th>
                      <th className="px-3 py-2">상태</th>
                      <th className="px-3 py-2">피로도</th>
                      <th className="px-3 py-2">위치</th>
                      <th className="px-3 py-2">월급</th>
                      <th className="px-3 py-2 text-right">관리</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70 font-mono">
                    {state.staff.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-3 py-6 text-center font-sans text-slate-500">
                          고용된 현장 인력이 없습니다. (완전 무인 운영 시 인력 개입 0회 달성 가능)
                        </td>
                      </tr>
                    ) : (
                      state.staff.map((m) => (
                        <tr key={m.id} className="hover:bg-slate-900/60">
                          <td className="px-3 py-1.5 font-sans font-medium text-slate-100">{m.name}</td>
                          <td className="px-3 py-1.5 text-slate-300">
                            {m.shift} {m.onDuty ? '(근무)' : '(휴식)'}
                          </td>
                          <td className="px-3 py-1.5 text-cyan-300">{m.state}</td>
                          <td className="px-3 py-1.5">
                            <span
                              className={
                                m.fatigue > 70
                                  ? 'text-rose-400'
                                  : m.fatigue > 40
                                    ? 'text-amber-300'
                                    : 'text-emerald-300'
                              }
                            >
                              {Math.round(m.fatigue)}%
                            </span>
                          </td>
                          <td className="px-3 py-1.5 text-slate-400">
                            {m.location === 'hall' ? m.hallId : '캠퍼스'} ({m.x},{m.y})
                          </td>
                          <td className="px-3 py-1.5 text-slate-300">{formatUsd(m.monthlySalaryUsd)}</td>
                          <td className="px-3 py-1.5 text-right">
                            <button
                              type="button"
                              onClick={() =>
                                dispatch({ type: 'FIRE_STAFF', staffId: m.id }, `${m.name} 해고 완료`)
                              }
                              className="inline-flex items-center gap-1 rounded border border-rose-500/40 bg-rose-500/10 px-2 py-0.5 text-[10px] text-rose-300 hover:bg-rose-500/20"
                            >
                              <UserMinus className="h-3 w-3" /> 해고
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {tab === 'robots' && (
            <div className="space-y-4">
              {/* Robot Purchasing Cards */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {ROBOT_LIST.map((r) => {
                  const owned = state.robots.filter((u) => u.type === r.type).length;
                  return (
                    <div
                      key={r.type}
                      className="rounded-xl border border-slate-700/80 bg-slate-900/80 p-3.5 flex flex-col justify-between space-y-2.5"
                    >
                      <div className="space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-white">{r.nameKo}</span>
                          <span className="rounded bg-violet-500/20 px-1.5 py-0.2 font-mono text-[10px] text-violet-300">
                            보유 {owned}대
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-400">{r.notesKo}</p>
                        <div className="font-mono text-[10px] text-slate-300">
                          속도 {r.moveSpeedMultiplier}x · 커버 반경 {r.coverageRadiusTiles}타일
                        </div>
                      </div>
                      <div className="flex items-center justify-between pt-2 border-t border-slate-800">
                        <div className="font-mono text-[11px]">
                          <div className="text-emerald-300 font-bold">{formatUsd(r.capexUsd)}</div>
                          <div className="text-[10px] text-slate-500">-{formatUsd(r.monthlyOpexUsd)}/월</div>
                        </div>
                        <button
                          type="button"
                          disabled={!roboticsUnlocked}
                          onClick={() =>
                            dispatch(
                              { type: 'BUY_ROBOT', robotType: r.type },
                              `${r.nameKo} 도입 완료!`,
                            )
                          }
                          className="rounded-lg bg-violet-500 px-3 py-1.5 font-bold text-slate-950 hover:bg-violet-400 disabled:bg-slate-800 disabled:text-slate-500"
                        >
                          {roboticsUnlocked ? '도입' : '4시대 필요'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Active Robots & Work Orders */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3.5 space-y-2">
                  <div className="font-semibold text-slate-200">배치된 로봇 플릿 ({state.robots.length})</div>
                  {state.robots.length === 0 ? (
                    <div className="py-6 text-center text-slate-500">배치된 로봇이 없습니다.</div>
                  ) : (
                    <div className="space-y-1.5 max-h-48 overflow-y-auto">
                      {state.robots.map((u) => (
                        <div
                          key={u.id}
                          className="flex items-center justify-between rounded border border-slate-800 bg-slate-950/70 px-2.5 py-1.5 font-mono text-[11px]"
                        >
                          <div>
                            <span className="text-violet-300 font-semibold">{u.type}</span>
                            <span className="ml-2 text-slate-400">{u.state}</span>
                            <span className="ml-2 text-emerald-300">배터리 {Math.round(u.batteryPct)}%</span>
                          </div>
                          <button
                            type="button"
                            onClick={() => dispatch({ type: 'SCRAP_ROBOT', robotId: u.id }, '로봇 폐기 완료')}
                            className="rounded border border-rose-500/40 px-2 py-0.5 text-[10px] text-rose-300 hover:bg-rose-500/20"
                          >
                            폐기
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3.5 space-y-2">
                  <div className="font-semibold text-slate-200">
                    실시간 작업 지시 대기열 ({state.workOrders.length})
                  </div>
                  {state.workOrders.length === 0 ? (
                    <div className="py-6 text-center text-slate-500">대기 중인 수리·정비 작업이 없습니다.</div>
                  ) : (
                    <div className="space-y-1.5 max-h-48 overflow-y-auto">
                      {state.workOrders.map((wo) => (
                        <div
                          key={wo.id}
                          className="flex items-center justify-between rounded border border-slate-800 bg-slate-950/70 px-2.5 py-1.5 font-mono text-[11px]"
                        >
                          <div>
                            <span className="rounded bg-amber-500/20 px-1 text-[10px] text-amber-300 mr-1.5">
                              P{wo.priority}
                            </span>
                            <span className="text-slate-200">{wo.type}</span>
                            <span className="ml-2 text-slate-500">
                              ({wo.targetX},{wo.targetY})
                            </span>
                          </div>
                          <span className="text-cyan-300">
                            {wo.assignedAgentKind ? `${wo.assignedAgentKind} 투입` : '배정 대기'} ·{' '}
                            {Math.round((wo.progressSeconds / Math.max(1, wo.requiredWorkSeconds)) * 100)}%
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {tab === 'ai_policy' && (
            <div className="space-y-4">
              {!aiPolicyUnlocked && (
                <div className="rounded-lg border border-amber-500/50 bg-amber-950/30 p-3 text-amber-200">
                  ⚠️ AI 자율 정책 엔진은 <strong>3시대 「AI 냉각·전력·워크로드 자율관제」</strong> 연구 완료 후 매 15분 틱마다 자동 실행됩니다. 규칙은 지금 미리 구성해 둘 수 있습니다.
                </div>
              )}

              {/* IF-THEN Rule Builder Form */}
              <div className="rounded-xl border border-violet-500/40 bg-slate-900/85 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-violet-200">새 IF–THEN 자율 정책 블록 생성</span>
                  <input
                    type="text"
                    value={ruleName}
                    onChange={(e) => setRuleName(e.target.value)}
                    placeholder="규칙 이름"
                    className="w-56 rounded border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-slate-100 focus:border-violet-400 focus:outline-none"
                  />
                </div>

                {/* IF Condition 1 */}
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded bg-cyan-500/25 px-2 py-1 font-mono font-bold text-cyan-300">
                    IF
                  </span>
                  <select
                    value={m1}
                    onChange={(e) => {
                      const next = e.target.value as PolicyMetric;
                      setM1(next);
                      setV1(METRIC_LABELS[next].defaultVal);
                    }}
                    className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-slate-100"
                  >
                    {(Object.keys(METRIC_LABELS) as PolicyMetric[]).map((k) => (
                      <option key={k} value={k}>
                        {METRIC_LABELS[k].label}
                      </option>
                    ))}
                  </select>
                  <select
                    value={op1}
                    onChange={(e) => setOp1(e.target.value as PolicyOperator)}
                    className="rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-slate-100"
                  >
                    {OPERATORS.map((o) => (
                      <option key={o} value={o}>
                        {o}
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    step="0.01"
                    value={v1}
                    onChange={(e) => setV1(Number(e.target.value))}
                    className="w-24 rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-slate-100"
                  />
                  <span className="font-mono text-slate-400">{METRIC_LABELS[m1].unit}</span>
                </div>

                {/* Optional AND Condition 2 */}
                <div className="flex flex-wrap items-center gap-2">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={useSecond}
                      onChange={(e) => setUseSecond(e.target.checked)}
                      className="accent-cyan-400"
                    />
                    <span className="rounded bg-sky-500/25 px-2 py-1 font-mono font-bold text-sky-300">
                      AND
                    </span>
                  </label>
                  {useSecond && (
                    <>
                      <select
                        value={m2}
                        onChange={(e) => {
                          const next = e.target.value as PolicyMetric;
                          setM2(next);
                          setV2(METRIC_LABELS[next].defaultVal);
                        }}
                        className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-slate-100"
                      >
                        {(Object.keys(METRIC_LABELS) as PolicyMetric[]).map((k) => (
                          <option key={k} value={k}>
                            {METRIC_LABELS[k].label}
                          </option>
                        ))}
                      </select>
                      <select
                        value={op2}
                        onChange={(e) => setOp2(e.target.value as PolicyOperator)}
                        className="rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-slate-100"
                      >
                        {OPERATORS.map((o) => (
                          <option key={o} value={o}>
                            {o}
                          </option>
                        ))}
                      </select>
                      <input
                        type="number"
                        step="0.01"
                        value={v2}
                        onChange={(e) => setV2(Number(e.target.value))}
                        className="w-24 rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-slate-100"
                      />
                      <span className="font-mono text-slate-400">{METRIC_LABELS[m2].unit}</span>
                    </>
                  )}
                </div>

                {/* THEN Actions */}
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded bg-emerald-500/25 px-2 py-1 font-mono font-bold text-emerald-300">
                    THEN
                  </span>
                  <select
                    value={act1}
                    onChange={(e) => setAct1(e.target.value as PolicyActionType)}
                    className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-slate-100"
                  >
                    {(Object.keys(ACTION_LABELS) as PolicyActionType[]).map((k) => (
                      <option key={k} value={k}>
                        {ACTION_LABELS[k].label}
                      </option>
                    ))}
                  </select>
                  {ACTION_LABELS[act1].needsValue && (
                    <input
                      type="number"
                      min={0}
                      max={0.8}
                      step={0.1}
                      value={act1Val}
                      onChange={(e) => setAct1Val(Number(e.target.value))}
                      className="w-20 rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-slate-100"
                    />
                  )}

                  <label className="flex items-center gap-1 ml-2 cursor-pointer text-slate-300">
                    <input
                      type="checkbox"
                      checked={useSecondAct}
                      onChange={(e) => setUseSecondAct(e.target.checked)}
                      className="accent-emerald-400"
                    />
                    <span>+ 추가 동작</span>
                  </label>
                  {useSecondAct && (
                    <>
                      <select
                        value={act2}
                        onChange={(e) => setAct2(e.target.value as PolicyActionType)}
                        className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-slate-100"
                      >
                        {(Object.keys(ACTION_LABELS) as PolicyActionType[]).map((k) => (
                          <option key={k} value={k}>
                            {ACTION_LABELS[k].label}
                          </option>
                        ))}
                      </select>
                      {ACTION_LABELS[act2].needsValue && (
                        <input
                          type="number"
                          min={0}
                          max={0.8}
                          step={0.1}
                          value={act2Val}
                          onChange={(e) => setAct2Val(Number(e.target.value))}
                          className="w-20 rounded border border-slate-700 bg-slate-950 px-2 py-1 font-mono text-slate-100"
                        />
                      )}
                    </>
                  )}

                  <button
                    type="button"
                    onClick={handleAddPolicy}
                    className="ml-auto flex items-center gap-1 rounded-lg bg-violet-500 px-3.5 py-1.5 font-bold text-slate-950 hover:bg-violet-400"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>규칙 추가</span>
                  </button>
                </div>
              </div>

              {/* Active Policy List */}
              <div className="space-y-2">
                {state.aiPolicies.map((rule) => (
                  <div
                    key={rule.id}
                    className={`rounded-xl border p-3 flex flex-wrap items-center justify-between gap-2 ${
                      rule.enabled
                        ? 'border-slate-700 bg-slate-900/80'
                        : 'border-slate-800 bg-slate-950/60 opacity-60'
                    }`}
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-slate-100">{rule.name}</span>
                        <span className="rounded bg-slate-800 px-1.5 py-0.2 font-mono text-[10px] text-violet-300">
                          실행 {rule.triggeredCount}회
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
                        <span className="rounded bg-cyan-500/15 px-1.5 py-0.5 text-cyan-300">
                          IF {METRIC_LABELS[rule.condition.metric]?.label ?? rule.condition.metric}{' '}
                          {rule.condition.op} {rule.condition.value}
                        </span>
                        {rule.secondaryCondition && (
                          <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-sky-300">
                            AND{' '}
                            {METRIC_LABELS[rule.secondaryCondition.metric]?.label ??
                              rule.secondaryCondition.metric}{' '}
                            {rule.secondaryCondition.op} {rule.secondaryCondition.value}
                          </span>
                        )}
                        <span className="text-slate-500">→</span>
                        {rule.actions.map((a, idx) => (
                          <span
                            key={idx}
                            className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-emerald-300"
                          >
                            {ACTION_LABELS[a.type]?.label ?? a.type}
                            {a.value !== undefined ? ` (${Math.round(a.value * 100)}%)` : ''}
                          </span>
                        ))}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          dispatch({
                            type: 'UPDATE_AI_POLICY',
                            ruleId: rule.id,
                            patch: { enabled: !rule.enabled },
                          })
                        }
                        className={`flex items-center gap-1 rounded border px-2.5 py-1 text-[11px] font-medium ${
                          rule.enabled
                            ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                            : 'border-slate-700 bg-slate-900 text-slate-400'
                        }`}
                      >
                        <Power className="h-3 w-3" />
                        <span>{rule.enabled ? '활성' : '비활성'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          dispatch({ type: 'DELETE_AI_POLICY', ruleId: rule.id }, 'AI 규칙 삭제')
                        }
                        className="rounded border border-rose-500/40 bg-rose-500/10 p-1.5 text-rose-300 hover:bg-rose-500/20"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
