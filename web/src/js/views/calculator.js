/**
 * Thin coordinator wiring scenario summaries into the 4 focused view modules:
 *   - baseline-cards.js   (top 3 PAYE cards + payment-trap diagnosis)
 *   - baseline-chart.js   (top 3-regime ECharts projection)
 *   - overpayment-cards.js (break-even strip, quick-test presets, overpayment cards)
 *   - overpayment-chart.js (auto-zoomed 2-line comparison chart)
 */

import { buildFullTimeline, summarize } from '../engine/summarize.js';
import { getCurrentMonthIso } from '../state.js';
import { renderBaselineCards, renderTrapDiagnosis } from './baseline-cards.js';
import { renderBaselineChart, resizeBaselineChart } from './baseline-chart.js';
import {
  buildRegimeEntries,
  renderBreakevenStrip,
  renderDynamicPresets,
  renderOverpaymentCards,
} from './overpayment-cards.js';
import { renderOverpaymentChart, resizeOverpaymentChart } from './overpayment-chart.js';

export function renderThreeBrackets(state, scenarios, meta, breakevens = null) {
  const isReal = state.basis === 'real';
  const paidSoFar = Math.max(0, Number(state.paidSoFar) || 0);
  const wipeYear = Math.round(Number(state.graduationYear) || 2020) + 31;
  const wipeKey = `${wipeYear}-04`;
  const wipeLabel = `Debt wiped Apr ${wipeYear}`;

  const sums = {
    worst: summarize(scenarios.worst, state.brackets.worst, isReal),
    base: summarize(scenarios.base, state.brackets.base, isReal),
    best: summarize(scenarios.best, state.brackets.best, isReal),
  };
  if (!sums.base) return;

  const startDate = scenarios.base?.[0]?.month_date || getCurrentMonthIso();
  const [sy, sm] = startDate.split('-').map(Number);
  const horizonYears = Math.max(0, ((wipeYear - sy) * 12 + (4 - sm)) / 12.0);
  const fullMonths = buildFullTimeline(startDate, wipeYear);
  const axisMonths = fullMonths.filter(
    (_, idx) => idx === 0 || idx === fullMonths.length - 1 || idx % 3 === 0
  );

  renderBaselineCards(state, sums, horizonYears, isReal, paidSoFar);
  renderTrapDiagnosis(state, sums, wipeYear, isReal);
  renderBaselineChart(state, scenarios, sums, axisMonths, wipeKey, wipeLabel, isReal, paidSoFar);

  const entries = buildRegimeEntries(sums);
  renderBreakevenStrip(state, entries, breakevens);
  renderDynamicPresets(state, meta);

  const hasOverpay = (Number(state.lumpSum) || 0) > 0 || (Number(state.monthlyOverpay) || 0) > 0;
  const resultsEl = document.getElementById('overpay-results');
  if (!hasOverpay || state.balance <= 0) {
    resultsEl?.classList.add('hidden');
    return;
  }
  resultsEl?.classList.remove('hidden');

  renderOverpaymentCards(state, entries, wipeYear, isReal);
  renderOverpaymentChart(state, scenarios, entries, fullMonths, axisMonths, wipeKey, wipeLabel, isReal);
}

export function resizeChart() {
  resizeBaselineChart();
  resizeOverpaymentChart();
}
