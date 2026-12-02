import {
  CAMPUS_SUPPORT_BY_ID,
  EXTERNAL_COOLING_BY_ID,
  HALL_INFRA_BY_ID,
  INTERNAL_COOLING_BY_ID,
  POWER_FACILITY_BY_ID,
  RACK_CATALOG_BY_ID,
  ROBOT_CATALOG,
} from '../catalog';
import type {
  CreditRating,
  FinanceState,
  MonthlyCashflowRecord,
  SimulationState,
  SiteConfig,
} from '../types';
import { settleContractsMonthly } from './contracts';

const HOURS_PER_MONTH = 720; // 30 days * 24h

// Per-state checkpoints for accurate monthly deltas without mutating SimulationState schema
const lastMacroCarbonMap = new WeakMap<SimulationState, number>();
const lastMacroWaterMap = new WeakMap<SimulationState, number>();
const lastMacroPowerCostMap = new WeakMap<SimulationState, number>();
const lastMacroDrExportMap = new WeakMap<SimulationState, number>();

export interface LiveCashflowBreakdown {
  contractRevenueUsd: number;
  districtHeatingUsd: number;
  drAndExportUsd: number;
  totalInflowUsd: number;
  powerCostUsd: number;
  opexUsd: number;
  staffCostUsd: number;
  waterCostUsd: number;
  carbonTaxUsd: number;
  interestUsd: number;
  principalPaidUsd: number;
  penaltyUsd: number;
  totalOutflowUsd: number;
  netMonthlyCashflowUsd: number;
  netHourlyCashflowUsd: number;
  depreciatedAssetsUsd: number;
  totalDebtUsd: number;
  monthlyDebtServiceUsd: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function createInitialFinance(site: SiteConfig): FinanceState {
  return {
    cashUsd: site.startingCashUsd,
    creditRating: 'A',
    loans: [],
    monthlyRevenueUsd: 0,
    monthlyPowerCostUsd: 0,
    monthlyOpexUsd: 0,
    monthlyStaffCostUsd: 0,
    monthlyCarbonTaxUsd: 0,
    monthlyWaterCostUsd: 0,
    monthlyInterestUsd: 0,
    monthlyPenaltyUsd: 0,
    monthlyDrAndExportUsd: 0,
    netProfitPerHourUsd: 0,
    netWorthUsd: site.startingCashUsd,
    bankruptcyGraceDays: 0,
    isBankrupt: false,
    licenseRevoked: false,
    monthlyHistory: [],
  };
}

function getBuildingCapex(catalogId: string): number {
  return (
    POWER_FACILITY_BY_ID[catalogId]?.capexUsd ??
    EXTERNAL_COOLING_BY_ID[catalogId]?.capexUsd ??
    CAMPUS_SUPPORT_BY_ID[catalogId]?.capexUsd ??
    0
  );
}

function getBuildingMonthlyOpex(catalogId: string): number {
  return (
    POWER_FACILITY_BY_ID[catalogId]?.monthlyOpexUsd ??
    EXTERNAL_COOLING_BY_ID[catalogId]?.monthlyOpexUsd ??
    CAMPUS_SUPPORT_BY_ID[catalogId]?.monthlyOpexUsd ??
    0
  );
}

function getHallTileCapex(catalogId: string): number {
  return (
    RACK_CATALOG_BY_ID[catalogId]?.capexUsd ??
    INTERNAL_COOLING_BY_ID[catalogId]?.capexUsd ??
    HALL_INFRA_BY_ID[catalogId]?.capexUsd ??
    0
  );
}

function getHallTileMonthlyOpex(catalogId: string): number {
  return (
    RACK_CATALOG_BY_ID[catalogId]?.monthlyOpexUsd ??
    INTERNAL_COOLING_BY_ID[catalogId]?.monthlyOpexUsd ??
    HALL_INFRA_BY_ID[catalogId]?.monthlyOpexUsd ??
    0
  );
}

/**
 * Computes total depreciated book value of land, campus buildings, hall hardware, and robotics.
 */
function computeDepreciatedAssetValue(state: SimulationState): number {
  let assetValue = state.purchasedParcels * state.site.parcelCostUsd * 0.85;

  for (const b of state.buildings) {
    const capex = getBuildingCapex(b.catalogId);
    if (capex <= 0) continue;
    const ageFactor = Math.max(0.25, 1 - b.ageDays / (20 * 365));
    const healthFactor = clamp(b.health / 100, 0.15, 1);
    assetValue += capex * ageFactor * healthFactor;
  }

  for (const hall of Object.values(state.halls)) {
    for (const tile of hall.tiles) {
      const capex = getHallTileCapex(tile.catalogId);
      if (capex <= 0) continue;
      const rackSpec = RACK_CATALOG_BY_ID[tile.catalogId];
      const lifespanDays = (rackSpec?.lifespanYears ?? 10) * 365;
      const ageFactor = Math.max(0.1, 1 - tile.ageDays / lifespanDays);
      const healthFactor = clamp(tile.health / 100, 0.1, 1);
      assetValue += capex * ageFactor * healthFactor;
    }
  }

  for (const robot of state.robots) {
    const spec = ROBOT_CATALOG[robot.type];
    if (!spec) continue;
    assetValue += spec.capexUsd * clamp(robot.health / 100, 0.15, 1);
  }

  return assetValue;
}

function computeTotalLoanPrincipal(state: SimulationState): number {
  let total = 0;
  for (const loan of state.finance.loans) {
    total += Math.max(0, loan.remainingPrincipalUsd);
  }
  return total;
}

function computeMonthlyOpexUsd(state: SimulationState): number {
  let opex = 0;

  for (const b of state.buildings) {
    opex += getBuildingMonthlyOpex(b.catalogId);
  }

  for (const hall of Object.values(state.halls)) {
    for (const tile of hall.tiles) {
      opex += getHallTileMonthlyOpex(tile.catalogId);
    }
  }

  for (const robot of state.robots) {
    opex += ROBOT_CATALOG[robot.type]?.monthlyOpexUsd ?? 0;
  }

  return opex;
}

function computeMonthlyStaffCostUsd(state: SimulationState): number {
  let basePayroll = 0;
  for (const member of state.staff) {
    basePayroll += member.monthlySalaryUsd;
  }
  return basePayroll * state.site.laborCostMultiplier;
}

function computeDistrictHeatingMonthlyRevenue(state: SimulationState): number {
  let capacityKw = 0;
  let revenuePerMwh = 12;
  for (const b of state.buildings) {
    if (
      b.kind === 'district_heating' &&
      b.constructionRemainingDays <= 0 &&
      !b.isOffline &&
      !b.isTripped
    ) {
      const spec = EXTERNAL_COOLING_BY_ID[b.catalogId];
      capacityKw += spec?.heatRejectionKw ?? 5000;
      if (spec?.heatingRevenuePerMwhUsd) {
        revenuePerMwh = spec.heatingRevenuePerMwhUsd;
      }
    }
  }
  // Municipal district heating pact (from event or community grant) provides a 2MW tie-in
  // and boosts tariff slightly when paired with dedicated waste-heat stations.
  if (state.regulation.districtHeatingActive) {
    capacityKw += 2_000;
    revenuePerMwh = Math.max(revenuePerMwh, 15);
  }
  if (capacityKw <= 0 || state.totalItKw <= 0) return 0;
  const exportedHeatKw = Math.min(state.totalItKw, capacityKw);
  return ((exportedHeatKw * HOURS_PER_MONTH) / 1000) * revenuePerMwh;
}

function estimateMonthlyWaterLiters(state: SimulationState): number {
  if (state.campusWue > 0 && state.totalItKw > 0) {
    return state.totalItKw * HOURS_PER_MONTH * state.campusWue;
  }
  let liters = 0;
  for (const b of state.buildings) {
    if (b.constructionRemainingDays <= 0 && !b.isOffline && b.waterUseLPerKwh > 0) {
      liters += Math.max(0, b.currentLoadKw) * HOURS_PER_MONTH * b.waterUseLPerKwh;
    }
  }
  return liters;
}

function computeCreditRating(
  state: SimulationState,
  totalAssetsUsd: number,
  totalDebtUsd: number,
  netMonthlyProfitUsd: number,
  monthlyTotalExpenseUsd: number,
): CreditRating {
  const cash = state.finance.cashUsd;
  let score = 62;

  // Liquidity reserve check
  if (cash < 0) {
    score -= 28;
  } else if (cash >= Math.max(2_000_000, monthlyTotalExpenseUsd * 3)) {
    score += 16;
  } else if (cash >= monthlyTotalExpenseUsd) {
    score += 8;
  }

  // Profitability
  if (netMonthlyProfitUsd > 0) {
    score += 14;
  } else if (netMonthlyProfitUsd < -monthlyTotalExpenseUsd * 0.25) {
    score -= 16;
  } else if (netMonthlyProfitUsd < 0) {
    score -= 8;
  }

  // Leverage (Debt-to-Asset ratio)
  const debtRatio = totalDebtUsd / Math.max(1, totalAssetsUsd);
  if (debtRatio <= 0.15) {
    score += 10;
  } else if (debtRatio > 0.8) {
    score -= 28;
  } else if (debtRatio > 0.5) {
    score -= 14;
  }

  // Corporate reputation modifier
  score += (state.reputation - 50) * 0.2;

  if (score >= 90) return 'AAA';
  if (score >= 80) return 'AA';
  if (score >= 70) return 'A';
  if (score >= 58) return 'BBB';
  if (score >= 45) return 'BB';
  if (score >= 30) return 'B';
  return 'CCC';
}

/**
 * Daily Slow Tick financial valuation, rolling hourly profit estimate,
 * and 30-day bankruptcy grace countdown.
 */
export function stepFinanceSlowTick(state: SimulationState): void {
  const { finance } = state;

  const assetValue = computeDepreciatedAssetValue(state);
  const totalDebt = computeTotalLoanPrincipal(state);
  finance.netWorthUsd = finance.cashUsd + assetValue - totalDebt;

  // Compute live run-rate hourly net profit so HUD stays responsive every day
  let activeContractMonthlyRev = 0;
  for (const c of state.contracts) {
    if (c.isActive) activeContractMonthlyRev += c.monthlyRevenueUsd;
  }
  const districtHeatRev = computeDistrictHeatingMonthlyRevenue(state);
  const estMonthlyRev = activeContractMonthlyRev + districtHeatRev;
  const estMonthlyOpex = computeMonthlyOpexUsd(state);
  const estMonthlyStaff = computeMonthlyStaffCostUsd(state);

  let estMonthlyInterest = 0;
  for (const loan of finance.loans) {
    estMonthlyInterest += loan.remainingPrincipalUsd * (loan.annualInterestRate / 12);
  }

  const estMonthlyWaterCost =
    estimateMonthlyWaterLiters(state) * state.site.waterCostPerLiterUsd;

  // Use month-to-date power net cost rate when at least 1 day has elapsed, else instantaneous
  const elapsedHoursThisMonth = Math.max(0, (state.gameDay - 1) * 24 + state.gameHour);
  let netPowerCostPerHour: number;
  if (elapsedHoursThisMonth >= 12) {
    netPowerCostPerHour =
      (finance.monthlyPowerCostUsd - finance.monthlyDrAndExportUsd) /
      elapsedHoursThisMonth;
  } else {
    const pm = state.powerMarket;
    const spot = pm.currentSpotPricePerKwh;
    netPowerCostPerHour =
      pm.gridImportKw * spot - pm.gridExportKw * Math.max(0, spot);
  }

  const fixedNetPerHour =
    (estMonthlyRev -
      estMonthlyOpex -
      estMonthlyStaff -
      estMonthlyInterest -
      estMonthlyWaterCost) /
    HOURS_PER_MONTH;

  finance.netProfitPerHourUsd = fixedNetPerHour - netPowerCostPerHour;

  // Keep HUD estimates populated during Month 1 before first Macro Tick
  if (state.macroTickCount === 0) {
    finance.monthlyRevenueUsd = estMonthlyRev;
    finance.monthlyOpexUsd = estMonthlyOpex;
    finance.monthlyStaffCostUsd = estMonthlyStaff;
    finance.monthlyInterestUsd = estMonthlyInterest;
  }

  // Bankruptcy grace countdown: cashUsd < 0 for > 30 consecutive days triggers bankruptcy
  if (finance.cashUsd < 0) {
    finance.bankruptcyGraceDays += 1;
    if (finance.bankruptcyGraceDays > 30) {
      finance.isBankrupt = true;
      if (!state.certTracker.sandboxMode) {
        state.gameOver = true;
        state.gameOverReason = '파산: 현금 잔고 적자 상태가 30일을 초과했습니다.';
      }
    }
  } else {
    finance.bankruptcyGraceDays = 0;
  }
}

/**
 * Monthly Macro Tick financial settlement:
 * - Contract billing & SLA penalties (`settleContractsMonthly`)
 * - Building, rack, and robot OPEX
 * - Staff salaries scaled by `site.laborCostMultiplier`
 * - Loan interest & principal amortization
 * - Carbon tax (`monthlyCarbonTons * regulation.carbonTaxPerTon`)
 * - Water utility bill
 * - PPA term countdown & expiration
 * - Credit rating (`AAA..CCC`), bankruptcy & license revocation checks
 */
export function stepFinanceMacroTick(state: SimulationState): void {
  const { finance, regulation, powerMarket } = state;

  // 1. Monthly contract revenue, SLA penalties, churn & expirations
  const settlement = settleContractsMonthly(state);
  const districtHeatRevenue = computeDistrictHeatingMonthlyRevenue(state);
  const totalMonthlyRevenue = settlement.revenueUsd + districtHeatRevenue;

  // 2. Advance active PPA durations & clear monthly take-or-pay tracking
  for (const ppa of powerMarket.activePPAs) {
    ppa.remainingMonths = Math.max(0, ppa.remainingMonths - 1);
    ppa.monthlyPenaltyUsd = 0;
  }
  powerMarket.activePPAs = powerMarket.activePPAs.filter(
    (ppa) => ppa.remainingMonths > 0,
  );

  // 3. Monthly fixed OPEX & scaled staff payroll
  const monthlyOpex = computeMonthlyOpexUsd(state);
  const monthlyStaffCost = computeMonthlyStaffCostUsd(state);

  // 4. Loan interest & principal payments
  let monthlyInterest = 0;
  let monthlyPrincipalPaid = 0;

  for (const loan of finance.loans) {
    if (loan.remainingPrincipalUsd <= 0) continue;
    const interest = loan.remainingPrincipalUsd * (loan.annualInterestRate / 12);
    let principalPay =
      loan.remainingMonths <= 1
        ? loan.remainingPrincipalUsd
        : Math.min(
            loan.remainingPrincipalUsd,
            Math.max(0, loan.monthlyPaymentUsd - interest),
          );
    if (!Number.isFinite(principalPay)) {
      principalPay = loan.remainingPrincipalUsd / Math.max(1, loan.remainingMonths);
    }

    loan.remainingPrincipalUsd = Math.max(0, loan.remainingPrincipalUsd - principalPay);
    loan.remainingMonths = Math.max(0, loan.remainingMonths - 1);
    monthlyInterest += interest;
    monthlyPrincipalPaid += principalPay;
  }

  finance.loans = finance.loans.filter(
    (loan) => loan.remainingPrincipalUsd > 0.01 && loan.remainingMonths > 0,
  );

  // 5. Carbon tax on monthly emissions
  const prevCarbon = lastMacroCarbonMap.get(state);
  let monthlyCarbonTons: number;
  if (prevCarbon !== undefined && regulation.cumulativeCarbonTons >= prevCarbon) {
    monthlyCarbonTons = regulation.cumulativeCarbonTons - prevCarbon;
  } else if (state.macroTickCount === 0) {
    monthlyCarbonTons = Math.max(0, regulation.cumulativeCarbonTons);
  } else {
    // Fallback after deserialization mid-campaign
    monthlyCarbonTons = Math.max(
      0,
      ((powerMarket.gridImportKw * HOURS_PER_MONTH) / 1000) * 0.38,
    );
  }
  lastMacroCarbonMap.set(state, regulation.cumulativeCarbonTons);
  const monthlyCarbonTax = monthlyCarbonTons * Math.max(0, regulation.carbonTaxPerTon);

  // 6. Water utility bill
  const prevWater = lastMacroWaterMap.get(state);
  let monthlyWaterLiters: number;
  if (prevWater !== undefined && regulation.cumulativeWaterLiters > prevWater) {
    monthlyWaterLiters = regulation.cumulativeWaterLiters - prevWater;
  } else if (state.macroTickCount === 0 && regulation.cumulativeWaterLiters > 0) {
    monthlyWaterLiters = regulation.cumulativeWaterLiters;
  } else {
    monthlyWaterLiters = estimateMonthlyWaterLiters(state);
  }
  lastMacroWaterMap.set(state, regulation.cumulativeWaterLiters);
  const monthlyWaterCost = monthlyWaterLiters * state.site.waterCostPerLiterUsd;

  // 7. Apply non-market monthly cashflow (power spot/PPA/fuel/DR/export already settled live in market.ts)
  const nonMarketCashDelta =
    totalMonthlyRevenue -
    settlement.penaltyUsd -
    monthlyOpex -
    monthlyStaffCost -
    monthlyCarbonTax -
    monthlyWaterCost -
    monthlyInterest -
    monthlyPrincipalPaid;

  finance.cashUsd += nonMarketCashDelta;

  // 8. Record full monthly P&L figures
  finance.monthlyRevenueUsd = totalMonthlyRevenue;
  finance.monthlyPenaltyUsd = settlement.penaltyUsd;
  finance.monthlyOpexUsd = monthlyOpex;
  finance.monthlyStaffCostUsd = monthlyStaffCost;
  finance.monthlyCarbonTaxUsd = monthlyCarbonTax;
  finance.monthlyWaterCostUsd = monthlyWaterCost;
  finance.monthlyInterestUsd = monthlyInterest;

  const monthlyTotalExpense =
    finance.monthlyPowerCostUsd +
    monthlyOpex +
    monthlyStaffCost +
    monthlyCarbonTax +
    monthlyWaterCost +
    monthlyInterest +
    settlement.penaltyUsd;

  const netMonthlyProfit =
    totalMonthlyRevenue + finance.monthlyDrAndExportUsd - monthlyTotalExpense;

  finance.netProfitPerHourUsd = netMonthlyProfit / HOURS_PER_MONTH;

  // 9. Recalculate Net Worth & Credit Rating (AAA..CCC)
  const assetValue = computeDepreciatedAssetValue(state);
  const totalDebt = computeTotalLoanPrincipal(state);
  const totalAssets = Math.max(0, finance.cashUsd) + assetValue;
  finance.netWorthUsd = finance.cashUsd + assetValue - totalDebt;
  finance.creditRating = computeCreditRating(
    state,
    totalAssets,
    totalDebt,
    netMonthlyProfit,
    monthlyTotalExpense,
  );

  // 9b. Record monthly cashflow history snapshot (last 24 months)
  const prevPowerCost = lastMacroPowerCostMap.get(state) ?? 0;
  const prevDrExport = lastMacroDrExportMap.get(state) ?? 0;
  const periodPowerCost = Math.max(0, finance.monthlyPowerCostUsd - prevPowerCost);
  const periodDrExport = Math.max(0, finance.monthlyDrAndExportUsd - prevDrExport);
  lastMacroPowerCostMap.set(state, finance.monthlyPowerCostUsd);
  lastMacroDrExportMap.set(state, finance.monthlyDrAndExportUsd);

  const periodNetCashflow =
    settlement.revenueUsd +
    districtHeatRevenue +
    periodDrExport -
    (periodPowerCost +
      monthlyOpex +
      monthlyStaffCost +
      monthlyCarbonTax +
      monthlyWaterCost +
      monthlyInterest +
      monthlyPrincipalPaid +
      settlement.penaltyUsd);

  const history = finance.monthlyHistory ?? [];
  const label = `${state.gameYear}.${String(state.gameMonth).padStart(2, '0')}`;
  const record: MonthlyCashflowRecord = {
    monthIndex: state.macroTickCount + 1,
    label,
    revenueUsd: settlement.revenueUsd,
    districtHeatingUsd: districtHeatRevenue,
    drAndExportUsd: periodDrExport,
    powerCostUsd: periodPowerCost,
    opexUsd: monthlyOpex,
    staffCostUsd: monthlyStaffCost,
    carbonTaxUsd: monthlyCarbonTax,
    waterCostUsd: monthlyWaterCost,
    interestUsd: monthlyInterest,
    principalPaidUsd: monthlyPrincipalPaid,
    penaltyUsd: settlement.penaltyUsd,
    netCashflowUsd: periodNetCashflow,
    endingCashUsd: finance.cashUsd,
    netWorthUsd: finance.netWorthUsd,
  };
  history.push(record);
  if (history.length > 24) {
    history.splice(0, history.length - 24);
  }
  finance.monthlyHistory = history;

  // 10. Bankruptcy & License Revocation checks
  if (finance.cashUsd < 0 && finance.bankruptcyGraceDays > 30) {
    finance.isBankrupt = true;
    if (!state.certTracker.sandboxMode) {
      state.gameOver = true;
      state.gameOverReason = '파산: 장기 현금 적자로 채무불이행이 선언되었습니다.';
    }
  }

  if (regulation.communityTrust <= 5 && regulation.noiseViolationDays >= 90) {
    finance.licenseRevoked = true;
    if (!state.certTracker.sandboxMode) {
      state.gameOver = true;
      state.gameOverReason =
        '운영 허가 취소: 지역사회 신뢰도 붕괴 및 장기 소음 규제 위반으로 캠퍼스가 폐쇄되었습니다.';
    }
  }
}

/**
 * Computes a live monthly run-rate cashflow breakdown for UI display
 * without mutating SimulationState.
 */
export function computeLiveCashflowBreakdown(state: SimulationState): LiveCashflowBreakdown {
  const { finance, powerMarket, regulation } = state;

  let contractRevenueUsd = 0;
  for (const c of state.contracts) {
    if (c.isActive) contractRevenueUsd += c.monthlyRevenueUsd;
  }
  const districtHeatingUsd = computeDistrictHeatingMonthlyRevenue(state);

  const elapsedHoursThisMonth = Math.max(0, (state.gameDay - 1) * 24 + state.gameHour);
  const prevPowerCost = lastMacroPowerCostMap.get(state) ?? 0;
  const prevDrExport = lastMacroDrExportMap.get(state) ?? 0;
  const mtdPowerCost = Math.max(0, finance.monthlyPowerCostUsd - prevPowerCost);
  const mtdDrExport = Math.max(0, finance.monthlyDrAndExportUsd - prevDrExport);

  let powerCostUsd: number;
  let drAndExportUsd: number;
  if (elapsedHoursThisMonth >= 6 && (mtdPowerCost > 0 || mtdDrExport > 0)) {
    const scale = HOURS_PER_MONTH / elapsedHoursThisMonth;
    powerCostUsd = mtdPowerCost * scale;
    drAndExportUsd = mtdDrExport * scale;
  } else {
    const spot = powerMarket.currentSpotPricePerKwh;
    powerCostUsd = Math.max(0, powerMarket.gridImportKw * Math.max(0, spot) * HOURS_PER_MONTH);
    drAndExportUsd = Math.max(0, powerMarket.gridExportKw * Math.max(0, spot) * HOURS_PER_MONTH);
  }

  const opexUsd = computeMonthlyOpexUsd(state);
  const staffCostUsd = computeMonthlyStaffCostUsd(state);
  const waterCostUsd = estimateMonthlyWaterLiters(state) * state.site.waterCostPerLiterUsd;

  const estMonthlyCarbonTons =
    state.macroTickCount === 0 && regulation.cumulativeCarbonTons > 0 && elapsedHoursThisMonth >= 6
      ? (regulation.cumulativeCarbonTons / elapsedHoursThisMonth) * HOURS_PER_MONTH
      : Math.max(0, ((powerMarket.gridImportKw * HOURS_PER_MONTH) / 1000) * 0.38);
  const carbonTaxUsd = estMonthlyCarbonTons * Math.max(0, regulation.carbonTaxPerTon);

  let interestUsd = 0;
  let principalPaidUsd = 0;
  let monthlyDebtServiceUsd = 0;
  for (const loan of finance.loans) {
    if (loan.remainingPrincipalUsd <= 0) continue;
    const interest = loan.remainingPrincipalUsd * (loan.annualInterestRate / 12);
    const principal =
      loan.remainingMonths <= 1
        ? loan.remainingPrincipalUsd
        : Math.min(loan.remainingPrincipalUsd, Math.max(0, loan.monthlyPaymentUsd - interest));
    interestUsd += interest;
    principalPaidUsd += principal;
    monthlyDebtServiceUsd += interest + principal;
  }

  const penaltyUsd = finance.monthlyPenaltyUsd;
  const totalInflowUsd = contractRevenueUsd + districtHeatingUsd + drAndExportUsd;
  const totalOutflowUsd =
    powerCostUsd +
    opexUsd +
    staffCostUsd +
    waterCostUsd +
    carbonTaxUsd +
    interestUsd +
    principalPaidUsd +
    penaltyUsd;

  const netMonthlyCashflowUsd = totalInflowUsd - totalOutflowUsd;
  const netHourlyCashflowUsd = netMonthlyCashflowUsd / HOURS_PER_MONTH;

  return {
    contractRevenueUsd,
    districtHeatingUsd,
    drAndExportUsd,
    totalInflowUsd,
    powerCostUsd,
    opexUsd,
    staffCostUsd,
    waterCostUsd,
    carbonTaxUsd,
    interestUsd,
    principalPaidUsd,
    penaltyUsd,
    totalOutflowUsd,
    netMonthlyCashflowUsd,
    netHourlyCashflowUsd,
    depreciatedAssetsUsd: computeDepreciatedAssetValue(state),
    totalDebtUsd: computeTotalLoanPrincipal(state),
    monthlyDebtServiceUsd,
  };
}
