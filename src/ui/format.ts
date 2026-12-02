import {
  CAMPUS_SUPPORT_BY_ID,
  EXTERNAL_COOLING_BY_ID,
  HALL_INFRA_BY_ID,
  INTERNAL_COOLING_BY_ID,
  POWER_FACILITY_BY_ID,
  RACK_CATALOG_BY_ID,
} from '@/core/catalog';
import type {
  ClientType,
  EraId,
  OverlayMode,
  SeasonId,
  SimulationState,
  TierLevel,
  WeatherState,
} from '@/core/types';

export function formatUsd(amount: number, compact = true): string {
  const sign = amount < 0 ? '-' : '';
  const abs = Math.abs(amount);
  if (compact) {
    if (abs >= 1_000_000_000) return `${sign}$${(abs / 1_000_000_000).toFixed(2)}B`;
    if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
    if (abs >= 10_000) return `${sign}$${(abs / 1_000).toFixed(1)}k`;
  }
  return `${sign}$${Math.round(abs).toLocaleString('en-US')}`;
}

export function formatUsdSigned(amount: number, compact = true): string {
  if (amount > 0) return `+${formatUsd(amount, compact)}`;
  return formatUsd(amount, compact);
}

export function formatPowerKw(kw: number): string {
  const abs = Math.abs(kw);
  if (abs >= 1_000) {
    return `${(kw / 1_000).toFixed(2)} MW`;
  }
  return `${Math.round(kw).toLocaleString('en-US')} kW`;
}

export function formatPowerMw(mw: number): string {
  if (Math.abs(mw) >= 100) return `${mw.toFixed(1)} MW`;
  if (Math.abs(mw) >= 10) return `${mw.toFixed(2)} MW`;
  return `${mw.toFixed(2)} MW`;
}

export function formatGameDateTime(state: SimulationState): string {
  const y = state.gameYear;
  const m = String(state.gameMonth).padStart(2, '0');
  const d = String(state.gameDay).padStart(2, '0');
  const h = String(state.gameHour).padStart(2, '0');
  const min = String(state.gameMinute).padStart(2, '0');
  return `${y}.${m}.${d} ${h}:${min}`;
}

export function formatUptimePct(uptime: number): string {
  return `${(uptime * 100).toFixed(3)}%`;
}

export const ERA_LABELS: Record<EraId, { badge: string; nameKo: string; colorClass: string }> = {
  1: {
    badge: 'ERA 1',
    nameKo: '초기 코로케이션',
    colorClass: 'bg-slate-700/80 text-slate-200 border-slate-500/60',
  },
  2: {
    badge: 'ERA 2',
    nameKo: '클라우드 & PPA',
    colorClass: 'bg-sky-500/20 text-sky-300 border-sky-400/50',
  },
  3: {
    badge: 'ERA 3',
    nameKo: 'AI 팩토리 & VPP',
    colorClass: 'bg-violet-500/20 text-violet-300 border-violet-400/50',
  },
  4: {
    badge: 'ERA 4',
    nameKo: 'Lights-Out & SMR',
    colorClass: 'bg-emerald-500/20 text-emerald-300 border-emerald-400/50',
  },
};

export const TIER_LABELS: Record<TierLevel, string> = {
  1: 'Tier I',
  2: 'Tier II',
  3: 'Tier III',
  4: 'Tier IV',
};

export const CLIENT_TYPE_LABELS: Record<ClientType, { nameKo: string; badgeClass: string }> = {
  COLOCATION: {
    nameKo: '코로케이션',
    badgeClass: 'bg-slate-700/70 text-slate-200 border-slate-500/50',
  },
  CLOUD_IAAS: {
    nameKo: '클라우드 IaaS',
    badgeClass: 'bg-sky-500/20 text-sky-300 border-sky-500/40',
  },
  HFT_FINANCE: {
    nameKo: '금융 HFT',
    badgeClass: 'bg-amber-500/20 text-amber-300 border-amber-500/40',
  },
  AI_TRAINING: {
    nameKo: 'AI 학습 클러스터',
    badgeClass: 'bg-fuchsia-500/20 text-fuchsia-300 border-fuchsia-500/40',
  },
  AI_INFERENCE: {
    nameKo: 'AI 추론 API',
    badgeClass: 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40',
  },
};

export const SEASON_LABELS: Record<SeasonId, string> = {
  spring: '봄',
  summer: '여름',
  autumn: '가을',
  winter: '겨울',
};

export function getWeatherSummary(weather: WeatherState): { icon: string; labelKo: string; accent: string } {
  if (weather.heatDomeActive) {
    return { icon: '🔥', labelKo: '폭염 돔', accent: 'text-rose-400' };
  }
  if (weather.polarVortexActive) {
    return { icon: '❄️', labelKo: '극한 한파', accent: 'text-sky-300' };
  }
  if (weather.droughtActive) {
    return { icon: '🏜️', labelKo: '가뭄 경보', accent: 'text-amber-400' };
  }
  const isNight = weather.hourOfDay < 6 || weather.hourOfDay >= 19;
  if (isNight) {
    return { icon: '🌙', labelKo: SEASON_LABELS[weather.season], accent: 'text-indigo-300' };
  }
  if (weather.solarIrradiance >= 0.6) {
    return { icon: '☀️', labelKo: SEASON_LABELS[weather.season], accent: 'text-amber-300' };
  }
  return { icon: '⛅', labelKo: SEASON_LABELS[weather.season], accent: 'text-slate-300' };
}

export interface OverlayMeta {
  mode: OverlayMode;
  keyLabel: string;
  nameKo: string;
  shortEn: string;
  accentClass: string;
  legend: { label: string; color: string }[];
  descKo: string;
}

export const OVERLAY_LIST: OverlayMeta[] = [
  {
    mode: 'thermal',
    keyLabel: 'F1',
    nameKo: '열화상',
    shortEn: 'Thermal',
    accentClass: 'text-rose-400 border-rose-500/60 bg-rose-500/15',
    legend: [
      { label: '15°C', color: '#3b82f6' },
      { label: '24°C', color: '#22c55e' },
      { label: '32°C', color: '#eab308' },
      { label: '45°C+', color: '#ef4444' },
    ],
    descKo: '타일 온도 분포 + 기류 화살표',
  },
  {
    mode: 'power',
    keyLabel: 'F2',
    nameKo: '전력 계통',
    shortEn: 'Power',
    accentClass: 'text-cyan-300 border-cyan-500/60 bg-cyan-500/15',
    legend: [
      { label: 'Bus A', color: '#06b6d4' },
      { label: 'Bus B', color: '#f97316' },
      { label: '과부하', color: '#ef4444' },
    ],
    descKo: '2N A/B 계통 경로 + 부하율·역송전',
  },
  {
    mode: 'water',
    keyLabel: 'F3',
    nameKo: '냉각수/물',
    shortEn: 'Water',
    accentClass: 'text-sky-300 border-sky-500/60 bg-sky-500/15',
    legend: [
      { label: '공급 15°C', color: '#38bdf8' },
      { label: '환수 45°C+', color: '#ec4899' },
      { label: '누수', color: '#ef4444' },
    ],
    descKo: '냉각수 유량·온도 및 누수 위치',
  },
  {
    mode: 'network',
    keyLabel: 'F4',
    nameKo: '네트워크',
    shortEn: 'Net',
    accentClass: 'text-emerald-300 border-emerald-500/60 bg-emerald-500/15',
    legend: [
      { label: '여유', color: '#22c55e' },
      { label: '70%+', color: '#eab308' },
      { label: '포화', color: '#ef4444' },
    ],
    descKo: '광패브릭 대역폭 및 지연시간(ms)',
  },
  {
    mode: 'noise',
    keyLabel: 'F5',
    nameKo: '소음/민원',
    shortEn: 'Noise',
    accentClass: 'text-amber-300 border-amber-500/60 bg-amber-500/15',
    legend: [
      { label: '50dB', color: '#22c55e' },
      { label: '65dB', color: '#eab308' },
      { label: '75dB+', color: '#ef4444' },
    ],
    descKo: '캠퍼스 소음 등고선 및 경계선 규제',
  },
  {
    mode: 'autonomy',
    keyLabel: 'F6',
    nameKo: '자율화/로봇',
    shortEn: 'Auto',
    accentClass: 'text-violet-300 border-violet-500/60 bg-violet-500/15',
    legend: [
      { label: '완전커버', color: '#38bdf8' },
      { label: '사각지대', color: '#64748b' },
      { label: '로봇/직원', color: '#a855f7' },
    ],
    descKo: 'DCIM 센서·로봇 커버리지 및 이동 궤적',
  },
  {
    mode: 'profit',
    keyLabel: 'F7',
    nameKo: '수익성',
    shortEn: 'Profit',
    accentClass: 'text-emerald-400 border-emerald-500/60 bg-emerald-500/15',
    legend: [
      { label: '고수익', color: '#10b981' },
      { label: '손익분기', color: '#64748b' },
      { label: '적자', color: '#ef4444' },
    ],
    descKo: '랙·동별 실시간 순수익 마진 히트맵',
  },
];

export function lookupCatalogNameKo(catalogId: string): string {
  return (
    RACK_CATALOG_BY_ID[catalogId]?.nameKo ??
    INTERNAL_COOLING_BY_ID[catalogId]?.nameKo ??
    HALL_INFRA_BY_ID[catalogId]?.nameKo ??
    POWER_FACILITY_BY_ID[catalogId]?.nameKo ??
    EXTERNAL_COOLING_BY_ID[catalogId]?.nameKo ??
    CAMPUS_SUPPORT_BY_ID[catalogId]?.nameKo ??
    catalogId
  );
}
