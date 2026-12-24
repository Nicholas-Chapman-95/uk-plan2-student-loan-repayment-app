/**
 * Pure scenario summary calculations, timeline generation, and chart series mapping.
 */

import { fmtGBP, fmtMonthYear } from '../state.js';

export function summarize(rows, br, isReal) {
  if (!rows || !rows.length) return null;
  const first = rows[0];
  const last = rows[rows.length - 1];

  const baseClearedRow =
    rows.find((r) => r.step_month > 0 && r.base_closing_balance <= 0.01 && !r.is_write_off_month) ||
    (first.base_closing_balance <= 0.01 ? first : null);
  const activeClearedRow =
    rows.find((r) => r.step_month > 0 && r.closing_balance <= 0.01 && !r.is_write_off_month) ||
    (first.closing_balance <= 0.01 ? first : null);

  const baseEnd = baseClearedRow || last;
  const activeEnd = activeClearedRow || last;

  const baseIsWiped =
    baseClearedRow === null && Boolean(last.is_write_off_month && last.base_written_off_amount > 0.01);
  const isWiped =
    activeClearedRow === null && Boolean(last.is_write_off_month && last.written_off_amount > 0.01);

  const cpihRate = (Number(br?.futureCpih) || 2.5) / 100.0;
  const baseDeflator = Math.pow(1 + cpihRate, baseEnd.step_month / 12.0);
  const activeDeflator = Math.pow(1 + cpihRate, activeEnd.step_month / 12.0);

  const baseRepaid = isReal ? last.base_cum_repaid_real : last.base_cum_repaid_nominal;
  const baseInterest = isReal
    ? (last.base_cum_interest_real ?? last.cum_interest_real)
    : (last.base_cum_interest_nominal ?? last.cum_interest_nominal);
  const baseWipedAmount = isReal ? last.base_written_off_amount_real : last.base_written_off_amount;

  const repaid = isReal ? last.cum_repaid_real : last.cum_repaid_nominal;
  const interest = isReal ? last.cum_interest_real : last.cum_interest_nominal;
  const voluntaryPaid = isReal ? last.cum_voluntary_real : last.cum_voluntary_nominal;
  const wipedAmount = isReal ? last.written_off_amount_real : last.written_off_amount;

  const netSaving = baseRepaid - repaid;
  const netSavingNominal = Number(last.base_cum_repaid_nominal) - Number(last.cum_repaid_nominal);
  const monthsFaster = Math.max(0, Number(baseEnd.step_month) - Number(activeEnd.step_month));

  return {
    baseIsWiped,
    baseEndLabel: fmtMonthYear(baseEnd.month_date),
    baseEndMonthKey: String(baseEnd.month_date || '').slice(0, 7),
    baseEndStep: Number(baseEnd.step_month || 0),
    baseYears: baseEnd.step_month / 12.0,
    baseRepaid,
    baseInterest,
    baseWipedAmount,
    baseFinalSalaryNominal: Number(baseEnd.annual_salary || 0),
    baseFinalSalaryReal: Number(baseEnd.annual_salary || 0) / (baseDeflator || 1),
    isWiped,
    endLabel: fmtMonthYear(activeEnd.month_date),
    endMonthKey: String(activeEnd.month_date || '').slice(0, 7),
    endStep: Number(activeEnd.step_month || 0),
    years: activeEnd.step_month / 12.0,
    repaid,
    interest,
    voluntaryPaid,
    wipedAmount,
    netSaving,
    netSavingNominal,
    monthsFaster,
    yearsFaster: monthsFaster / 12.0,
    finalSalaryNominal: Number(activeEnd.annual_salary || 0),
    finalSalaryReal: Number(activeEnd.annual_salary || 0) / (activeDeflator || 1),
    rows,
  };
}

export function buildFullTimeline(startDateStr, wipeYear) {
  const [sy, sm] = startDateStr.split('-').map(Number);
  const dates = [];
  let y = sy;
  let m = sm;
  while (y < wipeYear || (y === wipeYear && m <= 4)) {
    dates.push(`${y}-${String(m).padStart(2, '0')}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return dates;
}

export function mapSeries(rows, axisMonths, state, isReal, paidSoFar, useBase) {
  const byMonth = new Map();
  for (const r of rows) byMonth.set(r.month_date.slice(0, 7), r);
  const last = rows[rows.length - 1];
  return axisMonths.map((ym) => {
    const r = byMonth.get(ym);
    if (r) {
      if (state.metric === 'balance') {
        return Math.round(
          useBase
            ? (isReal ? r.base_closing_balance_real : r.base_closing_balance)
            : (isReal ? r.closing_balance_real : r.closing_balance)
        );
      }
      return Math.round(
        paidSoFar +
          (useBase
            ? (isReal ? r.base_cum_repaid_real : r.base_cum_repaid_nominal)
            : (isReal ? r.cum_repaid_real : r.cum_repaid_nominal))
      );
    }
    if (state.metric === 'balance') return 0;
    return Math.round(
      paidSoFar +
        (useBase
          ? (isReal ? last.base_cum_repaid_real : last.base_cum_repaid_nominal)
          : (isReal ? last.cum_repaid_real : last.cum_repaid_nominal))
    );
  });
}

export function fmtShortK(amount) {
  const n = Math.round(Number(amount) || 0);
  if (n >= 1000 && n % 1000 === 0) return `£${n / 1000}k`;
  if (n >= 1000 && n % 500 === 0) return `£${(n / 1000).toFixed(1)}k`;
  return fmtGBP(n);
}

export function fmtDurationDiff(totalMonths) {
  const m = Math.max(0, Math.round(Number(totalMonths) || 0));
  if (m === 0) return '0 mos';
  const yrs = Math.floor(m / 12);
  const rem = m % 12;
  if (yrs === 0) return `${rem} mo${rem === 1 ? '' : 's'}`;
  if (rem === 0) return `${yrs} yr${yrs === 1 ? '' : 's'}`;
  return `${yrs} yr${yrs === 1 ? '' : 's'} ${rem} mo${rem === 1 ? '' : 's'}`;
}
