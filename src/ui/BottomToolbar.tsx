import {
  Award,
  Bot,
  FileText,
  FlaskConical,
  Hammer,
  Landmark,
  Wallet,
  Zap,
} from 'lucide-react';
import { TECH_TREE_BY_ID } from '@/core/catalog';
import { formatUsdSigned } from './format';
import { type ActiveModal, useGameStore } from './store';

export function BottomToolbar() {
  const state = useGameStore((s) => s.state);
  useGameStore((s) => s.revision);
  const activeModal = useGameStore((s) => s.activeModal);
  const toggleModal = useGameStore((s) => s.toggleModal);
  const buildDrawerOpen = useGameStore((s) => s.buildDrawerOpen);
  const toggleBuildDrawer = useGameStore((s) => s.toggleBuildDrawer);

  const isDrActive = Boolean(state.powerMarket.activeDREvent?.active);
  const activeTech = state.research.activeTechId
    ? TECH_TREE_BY_ID[state.research.activeTechId]
    : null;
  const researchPct =
    activeTech && activeTech.researchPointCost > 0
      ? Math.min(100, Math.round((state.research.progressPoints / activeTech.researchPointCost) * 100))
      : null;

  const modalItems: {
    id: Exclude<ActiveModal, null | 'site_select'>;
    label: string;
    icon: typeof Zap;
    badge?: string;
    badgeClass?: string;
  }[] = [
    {
      id: 'cashflow',
      label: '캐시플로우',
      icon: Wallet,
      badge: `${formatUsdSigned(state.finance.netProfitPerHourUsd)}/h`,
      badgeClass:
        state.finance.netProfitPerHourUsd >= 0
          ? 'bg-emerald-500/20 text-emerald-300'
          : 'bg-rose-500/25 text-rose-300',
    },
    {
      id: 'power',
      label: '전력시장·DR',
      icon: Zap,
      badge: isDrActive ? 'DR!' : undefined,
      badgeClass: 'bg-amber-500 text-slate-950 animate-pulse',
    },
    {
      id: 'contracts',
      label: '데이터 계약',
      icon: FileText,
      badge: state.contractOffers.length > 0 ? `${state.contractOffers.length}` : undefined,
      badgeClass: 'bg-cyan-500/25 text-cyan-300',
    },
    {
      id: 'tech',
      label: 'R&D',
      icon: FlaskConical,
      badge: researchPct !== null ? `${researchPct}%` : undefined,
      badgeClass: 'bg-sky-500/25 text-sky-300',
    },
    {
      id: 'staff',
      label: '인력·AI정책',
      icon: Bot,
      badge: `${state.staff.length + state.robots.length}`,
      badgeClass: 'bg-violet-500/25 text-violet-300',
    },
    {
      id: 'regulation',
      label: '인허가·신뢰도',
      icon: Landmark,
      badge: state.regulation.smrLicensed
        ? 'SMR✓'
        : `SMR ${state.regulation.smrLicenseStage}/3`,
      badgeClass: state.regulation.smrLicensed
        ? 'bg-emerald-500/25 text-emerald-300'
        : 'bg-slate-700 text-slate-300',
    },
    {
      id: 'certification',
      label: '인증',
      icon: Award,
      badge: state.certTracker.isCertified
        ? '달성!'
        : `${state.certTracker.consecutiveDays}/365`,
      badgeClass: state.certTracker.isCertified
        ? 'bg-emerald-500 text-slate-950 font-bold'
        : 'bg-amber-500/20 text-amber-300',
    },
  ];

  return (
    <nav className="pointer-events-auto fixed bottom-2.5 left-1/2 z-30 -translate-x-1/2 max-w-[calc(100vw-24px)]">
      <div className="sg-panel flex items-center gap-1 rounded-xl p-1.5 overflow-x-auto">
        {/* Build Drawer Button */}
        <button
          type="button"
          onClick={toggleBuildDrawer}
          className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-all ${
            buildDrawerOpen
              ? 'border-amber-400/80 bg-amber-500/20 text-amber-200 shadow-inner'
              : 'border-slate-700/70 bg-slate-900/80 text-slate-200 hover:border-amber-400/60 hover:bg-slate-800 hover:text-white'
          }`}
        >
          <Hammer className="h-3.5 w-3.5 text-amber-400" />
          <span>건설</span>
        </button>

        <div className="h-5 w-px bg-slate-700/70 mx-0.5 shrink-0" />

        {/* 6 Management Desk Buttons */}
        {modalItems.map((item) => {
          const Icon = item.icon;
          const active = activeModal === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => toggleModal(item.id)}
              className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-all ${
                active
                  ? 'border-cyan-400/80 bg-cyan-500/20 text-cyan-100 shadow-inner'
                  : 'border-slate-700/70 bg-slate-900/80 text-slate-200 hover:border-cyan-400/60 hover:bg-slate-800 hover:text-white'
              }`}
            >
              <Icon className="h-3.5 w-3.5 text-cyan-400" />
              <span>{item.label}</span>
              {item.badge && (
                <span className={`rounded px-1.5 py-0.2 font-mono text-[10px] ${item.badgeClass}`}>
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
