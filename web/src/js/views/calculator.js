/**
 * Plan 2 Projection & Voluntary Overpayment Savings Renderer:
 *   1. Top section: Pure 9% PAYE-only baseline across 3 coupled ONS macro regimes
 *      (Low Pay · High Inflation / Average / Strong Pay · Low Inflation) + 1 hero chart.
 *   2. Bottom section: Dedicated "Is it worth making extra repayments?" module comparing
 *      lump-sum and/or monthly overpayments against the PAYE-only baseline.
 */

import * as echarts from 'echarts/core';
import { LineChart } from 'echarts/charts';
import {
  GridComponent,
  TooltipComponent,
  LegendComponent,
  MarkLineComponent,
} from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import { fmtGBP, fmtMonthYear, getCurrentMonthIso, getThemePalette } from '../state.js';

echarts.use([
  LineChart,
  GridComponent,
  TooltipComponent,
  LegendComponent,
  MarkLineComponent,
  CanvasRenderer,
]);

let mainChart = null;
let overpayChart = null;

function prefersReducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function summarize(rows, br, isReal) {
  if (!rows || !rows.length) return null;
  const first = rows[0];
  const last = rows[rows.length - 1];

  const baseClearedRow =
    rows.find((r) => r.step_month > 0 && r.base_closing_balance <= 0.01 && !r.is_write_off_month)
    || (first.base_closing_balance <= 0.01 ? first : null);
  const activeClearedRow =
    rows.find((r) => r.step_month > 0 && r.closing_balance <= 0.01 && !r.is_write_off_month)
    || (first.closing_balance <= 0.01 ? first : null);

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

  const netSaving = baseRepaid - repaid; // positive = saves money vs PAYE-only; negative = costs extra
  const netSavingNominal = Number(last.base_cum_repaid_nominal) - Number(last.cum_repaid_nominal);
  const monthsFaster = Math.max(0, Number(baseEnd.step_month) - Number(activeEnd.step_month));
  const yearsFaster = monthsFaster / 12.0;

  return {
    // Pure PAYE-only baseline metrics (used by top half of page)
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
    // Overpayment strategy metrics (used by bottom "Is it worth extra repayments?" section)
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
    yearsFaster,
    finalSalaryNominal: Number(activeEnd.annual_salary || 0),
    finalSalaryReal: Number(activeEnd.annual_salary || 0) / (activeDeflator || 1),
    rows,
  };
}

function buildFullTimeline(startDateStr, wipeYear) {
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

function renderAssumptionRows(br, s, isReal) {
  const salGrowth = Number(br.salaryGrowth);
  const rpi = Number(br.futureRpi);
  const cpih = Number(br.futureCpih);
  const realDiff = salGrowth - cpih;
  const realSign = realDiff >= 0 ? '+' : '−';
  const endYear = s.baseEndLabel.slice(-4);
  const rows = [
    {
      label: 'Salary growth',
      value: `+${salGrowth.toFixed(1)}%/yr`,
      sub: `${realSign}${Math.abs(realDiff).toFixed(1)}% after inflation`,
    },
    {
      label: 'RPI / CPIH',
      value: `${rpi.toFixed(1)}% / ${cpih.toFixed(1)}%`,
      sub: '',
    },
    {
      label: `Est. salary (${endYear})`,
      value: `${fmtGBP(s.baseFinalSalaryNominal)}/yr`,
      sub: isReal ? `${fmtGBP(s.baseFinalSalaryReal)} in today's £` : '',
    },
  ];
  return rows
    .map(
      ({ label, value, sub }) => `
      <div class="flex items-baseline justify-between gap-2">
        <dt class="text-[var(--text-muted)]">${label}</dt>
        <dd class="text-right">
          <div class="font-mono-tech font-medium text-[var(--text-primary)]">${value}</div>
          ${sub ? `<div class="text-[11px] text-[var(--text-muted)]">${sub}</div>` : ''}
        </dd>
      </div>
    `
    )
    .join('');
}

function mapSeries(rows, axisMonths, state, isReal, paidSoFar, useBase) {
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

function renderBreakevenStrip(state, sums, breakevens) {
  const wrap = document.getElementById('overpay-breakeven');
  const heading = document.getElementById('breakeven-heading');
  if (!wrap) return;

  const isReal = state.basis === 'real';
  const basisWord = isReal ? "today's £" : 'nominal';
  const lump = Math.max(0, Number(state.lumpSum) || 0);
  if (heading) {
    heading.textContent =
      lump > 0
        ? `Minimum extra monthly payment (on top of ${fmtGBP(lump)} lump sum) to beat PAYE only (${basisWord})`
        : `Minimum extra monthly payment to bring total repayments down (${basisWord})`;
  }

  const entries = [
    { key: 'worst', label: 'Low Pay · High Inflation', accentClass: 'text-[var(--text-muted)]', s: sums.worst },
    { key: 'base', label: 'Average (ONS Median)', accentClass: 'text-[var(--accent-brand)]', s: sums.base },
    { key: 'best', label: 'Strong Pay · Low Inflation', accentClass: 'text-[var(--positive)]', s: sums.best },
  ];

  const beMap = breakevens?.[state.basis] || null;

  wrap.innerHTML = entries
    .map(({ key, label, accentClass, s }) => {
      let headline = '—';
      let headlineClass = 'text-[var(--text-primary)]';
      let detail = '';
      let actionBtn = '';

      if (state.balance <= 0) {
        headline = '£0/mo';
        detail = 'Balance is already cleared.';
      } else if (!s.baseIsWiped) {
        headline = 'Any extra (£1+/mo)';
        headlineClass = 'text-[var(--positive)]';
        detail = 'Already clears on PAYE. Every extra £1 cuts interest immediately.';
      } else if (s.baseRepaid <= state.balance + 100) {
        headline = "Can't beat PAYE";
        headlineClass = 'text-[var(--text-muted)]';
        detail = `PAYE total (${fmtGBP(s.baseRepaid)}) is already below your ${fmtGBP(state.balance)} balance.`;
      } else if (!beMap || beMap[key] === undefined) {
        headline = 'Calculating…';
        headlineClass = 'text-[var(--text-muted)]';
        detail = 'Checking break-even monthly amount.';
      } else {
        const be = beMap[key];
        if (be === null) {
          headline = '> £5,000/mo';
          headlineClass = 'text-[var(--negative)]';
          detail = 'Needs over £5k/mo to beat PAYE only.';
        } else if (be.monthly === 0) {
          headline = '£0/mo (lump sum enough)';
          headlineClass = 'text-[var(--positive)]';
          detail = `Your ${fmtGBP(lump)} lump sum already saves ${fmtGBP(be.saved)}.`;
        } else {
          headline = `At least +${fmtGBP(be.monthly)}/mo`;
          headlineClass = 'text-[var(--accent-brand)]';
          detail = `First £25 step below PAYE's ${fmtGBP(s.baseRepaid)}.`;
          actionBtn = `<button type="button" class="mt-2.5 btn-sm-outline font-mono-tech text-xs" data-try-monthly="${be.monthly}">Try +${fmtGBP(be.monthly)}/mo</button>`;
        }
      }

      return `
        <div class="editorial-card p-3.5 flex flex-col justify-between">
          <div>
            <div class="font-mono-tech text-xs uppercase font-semibold ${accentClass}">${label}</div>
            <div class="font-mono-tech text-sm font-bold mt-1 ${headlineClass}">${headline}</div>
            <p class="text-xs text-[var(--text-muted)] mt-1 leading-snug">${detail}</p>
          </div>
          ${actionBtn}
        </div>
      `;
    })
    .join('');
}

function fmtShortK(amount) {
  const n = Math.round(Number(amount) || 0);
  if (n >= 1000 && n % 1000 === 0) return `£${n / 1000}k`;
  if (n >= 1000 && n % 500 === 0) return `£${(n / 1000).toFixed(1)}k`;
  return fmtGBP(n);
}

function renderDynamicPresets(state, meta) {
  const wrap = document.getElementById('overpay-presets');
  if (!wrap) return;

  const bal = Math.max(0, Math.round(Number(state.balance) || 0));
  const hasOverpay = (Number(state.lumpSum) || 0) > 0 || (Number(state.monthlyOverpay) || 0) > 0;
  if (bal <= 0) {
    wrap.innerHTML = '';
    return;
  }

  const lower = meta?.active_policy?.lower_threshold_gbp ?? 29385;
  const currentPaye = Math.floor(
    0.09 * Math.max(0, (Math.max(0, Number(state.salary) || 0) / 12) - Math.floor(lower / 12))
  );
  // Match today's monthly PAYE (rounded to £25, min £50) so "2× PAYE" scales to actual income
  const monthlyMatch = currentPaye >= 50 ? Math.max(50, Math.round(currentPaye / 25) * 25) : 100;
  const monthlyTag = currentPaye >= 50 ? `+${fmtGBP(monthlyMatch)}/mo (2× PAYE)` : `+${fmtGBP(monthlyMatch)}/mo`;

  // 20% lump sum rounded cleanly to nearest £500/£1,000 (capped below full balance)
  const rawLump20 = bal * 0.2;
  const step = bal >= 15000 ? 1000 : 500;
  const lump20 = Math.min(bal, Math.max(step, Math.round(rawLump20 / step) * step));

  const presets = [
    { lump: 0, monthly: monthlyMatch, label: monthlyTag },
    ...(lump20 < bal ? [{ lump: lump20, monthly: 0, label: `${fmtShortK(lump20)} lump (20%)` }] : []),
    ...(lump20 < bal ? [{ lump: lump20, monthly: monthlyMatch, label: `${fmtShortK(lump20)} + ${fmtGBP(monthlyMatch)}/mo` }] : []),
    { lump: bal, monthly: 0, label: `Pay off today (${fmtShortK(bal)})` },
  ];

  const activeLump = Math.round(Number(state.lumpSum) || 0);
  const activeMonthly = Math.round(Number(state.monthlyOverpay) || 0);

  wrap.innerHTML =
    `<span class="text-[var(--text-muted)]">Quick test:</span>` +
    presets
      .map((p) => {
        const isActive = activeLump === p.lump && activeMonthly === p.monthly;
        const activeStyle = isActive
          ? 'border-[var(--accent-brand)] text-[var(--accent-brand)]'
          : '';
        return `<button type="button" class="btn-sm-outline font-mono-tech text-xs ${activeStyle}" data-overpay-preset="${p.lump},${p.monthly}">${p.label}</button>`;
      })
      .join('') +
    (hasOverpay
      ? `<button type="button" data-clear-overpay="1" class="text-xs font-mono-tech text-[var(--text-muted)] hover:text-[var(--accent-brand)] ml-auto cursor-pointer">Reset to £0</button>`
      : '');
}

function fmtDurationDiff(totalMonths) {
  const m = Math.max(0, Math.round(Number(totalMonths) || 0));
  if (m === 0) return '0 mos';
  const yrs = Math.floor(m / 12);
  const rem = m % 12;
  if (yrs === 0) return `${rem} mo${rem === 1 ? '' : 's'}`;
  if (rem === 0) return `${yrs} yr${yrs === 1 ? '' : 's'}`;
  return `${yrs} yr${yrs === 1 ? '' : 's'} ${rem} mo${rem === 1 ? '' : 's'}`;
}

function renderOverpaymentSection(state, scenarios, sums, fullMonths, axisMonths, wipeKey, wipeYear, wipeLabel, horizonYears, breakevens, meta) {
  renderBreakevenStrip(state, sums, breakevens);
  renderDynamicPresets(state, meta);

  const isReal = state.basis === 'real';
  const basisWord = isReal ? "today's £" : 'nominal';
  const hasOverpay = (Number(state.lumpSum) || 0) > 0 || (Number(state.monthlyOverpay) || 0) > 0;
  const resultsEl = document.getElementById('overpay-results');

  const entries = [
    { key: 'worst', label: 'Low Pay · High Inflation', accentClass: 'text-[var(--text-muted)]', s: sums.worst },
    { key: 'base', label: 'Average (ONS Median)', accentClass: 'text-[var(--accent-brand)]', s: sums.base },
    { key: 'best', label: 'Strong Pay · Low Inflation', accentClass: 'text-[var(--positive)]', s: sums.best },
  ];

  if (!hasOverpay || state.balance <= 0) {
    resultsEl?.classList.add('hidden');
    return;
  }

  resultsEl?.classList.remove('hidden');

  // 1. Render 3 Native-Button Overpayment Savings Cards (accessible, zero card-in-card nesting)
  const selectedRegime = state.overpayChartRegime || 'base';
  const cardsWrap = document.getElementById('overpay-cards');
  if (cardsWrap) {
    cardsWrap.innerHTML = entries
      .map(({ key, label, accentClass, s }) => {
        const wasTrap = s.baseIsWiped && s.baseRepaid > state.balance + 100;
        const escapedTrap = !s.isWiped && wasTrap;
        const isSelected = key === selectedRegime;

        let badgeClass = 'outcome-badge writeoff';
        let badgeText = 'Break-even';
        let timeHeadline = '0 mos earlier';
        let timeClass = 'text-[var(--text-muted)]';
        let moneyLine = `<span class="text-[var(--text-muted)]">£0 net change</span>`;

        if (!s.isWiped && s.monthsFaster >= 1) {
          timeHeadline = `${fmtDurationDiff(s.monthsFaster)} earlier`;
          timeClass = s.netSaving >= -100 ? 'text-[var(--text-primary)]' : 'text-[var(--negative)]';
        } else if (!s.isWiped) {
          timeHeadline = 'Cleared immediately';
          timeClass = s.netSaving >= -100 ? 'text-[var(--text-primary)]' : 'text-[var(--negative)]';
        } else {
          timeHeadline = '0 mos earlier';
          timeClass = 'text-[var(--negative)]';
        }

        const cashNote =
          isReal && Math.abs(s.netSavingNominal - s.netSaving) >= 50
            ? ` <span class="text-[var(--text-muted)] font-normal">(${
                s.netSavingNominal >= 0 ? `+${fmtGBP(s.netSavingNominal)}` : `−${fmtGBP(Math.abs(s.netSavingNominal))}`
              } cash)</span>`
            : '';

        if (s.netSaving > 100) {
          badgeClass = 'outcome-badge win';
          badgeText = escapedTrap ? 'Escapes trap' : 'Saves interest';
          moneyLine = `<span class="text-[var(--positive)] font-semibold">+${fmtGBP(s.netSaving)} saved</span>${cashNote}`;
        } else if (s.netSaving < -100) {
          badgeClass = 'outcome-badge lose';
          badgeText = !s.isWiped ? 'Costs more' : wasTrap ? "Didn't clear" : 'Lost to wipe';
          moneyLine = `<span class="text-[var(--negative)] font-semibold">−${fmtGBP(Math.abs(s.netSaving))} lost</span>${cashNote}`;
        }

        const debtFreeValue = s.isWiped
          ? `Wiped Apr ${wipeYear}`
          : s.baseIsWiped
            ? `${s.endLabel} (was wiped)`
            : `${s.endLabel} (was ${s.baseEndLabel})`;

        return `
          <button
            type="button"
            data-op-card="${key}"
            aria-pressed="${isSelected}"
            class="editorial-card text-left w-full cursor-pointer transition-colors p-4 ${
              isSelected ? 'border-[var(--accent-brand)] ring-1 ring-[var(--accent-soft)]' : 'hover:border-[var(--wire)]'
            } flex flex-col justify-between gap-3"
          >
            <div class="space-y-2 w-full">
              <div class="flex flex-wrap items-center justify-between gap-1.5">
                <span class="font-mono-tech text-xs uppercase font-semibold ${accentClass}">${label}</span>
                <span class="${badgeClass}">${badgeText}</span>
              </div>
              <div>
                <div class="text-xs text-[var(--text-muted)]">Debt-free sooner</div>
                <div class="font-mono-tech text-lg font-bold mt-0.5 whitespace-nowrap ${timeClass}">${timeHeadline}</div>
                <div class="font-mono-tech text-xs mt-0.5">${moneyLine}</div>
              </div>
            </div>
            <dl class="pt-2.5 border-t border-[var(--border-hairline)] space-y-1 text-xs w-full">
              <div class="flex items-center justify-between gap-2">
                <dt class="text-[var(--text-muted)] whitespace-nowrap">Debt-free</dt>
                <dd class="font-mono-tech font-medium text-[var(--text-primary)] text-right">${debtFreeValue}</dd>
              </div>
              <div class="flex items-center justify-between gap-2">
                <dt class="text-[var(--text-muted)] whitespace-nowrap">PAYE only</dt>
                <dd class="font-mono-tech text-[var(--text-primary)]">${fmtGBP(s.baseRepaid)}</dd>
              </div>
              <div class="flex items-center justify-between gap-2">
                <dt class="text-[var(--text-muted)] whitespace-nowrap">With overpay</dt>
                <dd class="font-mono-tech font-medium text-[var(--text-primary)]">${fmtGBP(s.repaid)}</dd>
              </div>
              <div class="flex items-center justify-between gap-2">
                <dt class="text-[var(--text-muted)] whitespace-nowrap">Extra paid in</dt>
                <dd class="font-mono-tech text-[var(--text-primary)]">${fmtGBP(s.voluntaryPaid)}</dd>
              </div>
            </dl>
          </button>
        `;
      })
      .join('');
  }

  // 2. Render Clean 2-Line Apples-to-Apples Comparison Chart (auto-zoomed when both clear early)
  const opMetric = state.overpayChartMetric || 'repaid';
  const selEntry = entries.find((e) => e.key === selectedRegime) || entries[1];
  const selRows = scenarios[selEntry.key];
  const selSum = selEntry.s;

  // Auto-zoom x-axis when PAYE-only clears well before the 30-yr write-off so curves aren't squashed left
  let opAxisMonths = axisMonths;
  if (!selSum.baseIsWiped && selSum.baseEndStep > 0) {
    const zoomEndIdx = Math.min(fullMonths.length - 1, selSum.baseEndStep + 6);
    const slice = fullMonths.slice(0, zoomEndIdx + 1);
    const stride = slice.length <= 96 ? 1 : 3;
    opAxisMonths = slice.filter(
      (ym, idx) =>
        idx === 0 ||
        idx === slice.length - 1 ||
        idx % stride === 0 ||
        ym === selSum.endMonthKey ||
        ym === selSum.baseEndMonthKey
    );
  }

  const chartLabelEl = document.getElementById('overpay-chart-label');
  const chartSubEl = document.getElementById('overpay-chart-sub');
  if (chartLabelEl) {
    chartLabelEl.textContent =
      opMetric === 'repaid'
        ? `${selEntry.label}: Cumulative Total Repaid (${basisWord})`
        : `${selEntry.label}: Remaining Balance (${basisWord})`;
  }
  if (chartSubEl) {
    const fasterPhrase =
      !selSum.isWiped && selSum.monthsFaster >= 1
        ? `Debt-free ${fmtDurationDiff(selSum.monthsFaster)} earlier (${selSum.endLabel}${
            selSum.baseIsWiped ? ' vs. write-off' : ` vs. ${selSum.baseEndLabel}`
          }). `
        : '';
    if (opMetric === 'repaid') {
      chartSubEl.textContent =
        selSum.netSaving > 100
          ? `${fasterPhrase}Lower final line wins. Saves ${fmtGBP(selSum.netSaving)} (${basisWord}). Select any card above to switch.`
          : selSum.netSaving < -100
            ? `${fasterPhrase}PAYE only finishes ${fmtGBP(Math.abs(selSum.netSaving))} cheaper. Select any card above to switch.`
            : `${fasterPhrase}Both paths finish at roughly the same total paid. Select any card above to switch.`;
    } else {
      chartSubEl.textContent = `${fasterPhrase}Remaining balance vs. PAYE only (dashed). Select any card above to switch.`;
    }
  }

  const el = document.getElementById('chart-overpay');
  if (el && selRows) {
    el.setAttribute(
      'aria-label',
      `${selEntry.label} comparison: PAYE only ${fmtGBP(selSum.baseRepaid)} vs with overpayments ${fmtGBP(selSum.repaid)}`
    );
    if (!overpayChart) overpayChart = echarts.init(el);
    const pal = getThemePalette();
    const chartState = { ...state, metric: opMetric };
    const activeColor =
      selSum.netSaving > 100 ? pal.best : selSum.netSaving < -100 ? pal.wipe : pal.accent;

    const markLines = [];
    if (!selSum.isWiped && opAxisMonths.includes(selSum.endMonthKey)) {
      markLines.push({
        xAxis: selSum.endMonthKey,
        lineStyle: { type: 'dashed', color: activeColor, width: 1.4 },
        label: {
          formatter: `Cleared ${selSum.endLabel}`,
          position: 'insideEndTop',
          fontFamily: 'JetBrains Mono, monospace',
          fontSize: 10,
          color: activeColor,
        },
      });
    }
    if (!selSum.baseIsWiped && opAxisMonths.includes(selSum.baseEndMonthKey)) {
      markLines.push({
        xAxis: selSum.baseEndMonthKey,
        lineStyle: { type: 'dotted', color: pal.muted, width: 1.4 },
        label: {
          formatter: `PAYE ${selSum.baseEndLabel}`,
          position: 'insideStartTop',
          fontFamily: 'JetBrains Mono, monospace',
          fontSize: 10,
          color: pal.muted,
        },
      });
    } else if (opAxisMonths.includes(wipeKey)) {
      markLines.push({
        xAxis: wipeKey,
        lineStyle: { type: 'dashed', color: pal.wipe, width: 1.5 },
        label: {
          formatter: wipeLabel,
          position: 'insideEndTop',
          fontFamily: 'JetBrains Mono, monospace',
          fontSize: 10,
          color: pal.wipe,
        },
      });
    }

    overpayChart.setOption(
      {
        animationDuration: prefersReducedMotion() ? 0 : 220,
        tooltip: {
          trigger: 'axis',
          backgroundColor: pal.surface,
          borderColor: pal.grid,
          textStyle: { color: pal.text, fontFamily: 'JetBrains Mono, monospace', fontSize: 11 },
          valueFormatter: (v) => fmtGBP(v),
        },
        legend: {
          top: 0,
          left: 'center',
          textStyle: { color: pal.muted, fontFamily: 'JetBrains Mono, monospace', fontSize: 11 },
        },
        grid: { left: 60, right: 24, top: 44, bottom: 26 },
        xAxis: {
          type: 'category',
          data: opAxisMonths,
          axisLine: { lineStyle: { color: pal.grid } },
          axisLabel: { color: pal.muted, fontFamily: 'JetBrains Mono, monospace', fontSize: 10 },
        },
        yAxis: {
          type: 'value',
          min: 0,
          splitLine: { lineStyle: { color: pal.grid } },
          axisLabel: {
            color: pal.muted,
            fontFamily: 'JetBrains Mono, monospace',
            fontSize: 10,
            formatter: (v) => `£${Math.round(v / 1000)}k`,
          },
        },
        series: [
          {
            name: `${selEntry.label} (PAYE only)`,
            type: 'line',
            smooth: 0.15,
            showSymbol: false,
            lineStyle: { width: 2.2, type: 'dashed', color: pal.muted },
            itemStyle: { color: pal.muted },
            data: mapSeries(selRows, opAxisMonths, chartState, isReal, 0, true),
          },
          {
            name: `${selEntry.label} (With overpayments)`,
            type: 'line',
            smooth: 0.15,
            showSymbol: false,
            lineStyle: { width: 3, color: activeColor },
            itemStyle: { color: activeColor },
            areaStyle: {
              color:
                selSum.netSaving > 100
                  ? pal.isDark ? 'rgba(74, 222, 128, 0.10)' : 'rgba(20, 108, 53, 0.08)'
                  : selSum.netSaving < -100
                    ? pal.isDark ? 'rgba(248, 113, 113, 0.10)' : 'rgba(153, 27, 27, 0.07)'
                    : pal.isDark ? 'rgba(224, 109, 75, 0.10)' : 'rgba(184, 74, 43, 0.08)',
            },
            data: mapSeries(selRows, opAxisMonths, chartState, isReal, 0, false),
            markLine: {
              silent: true,
              symbol: ['none', 'none'],
              data: markLines,
            },
          },
        ],
      },
      true
    );
    overpayChart.resize();
  }

  // 3. Concise non-redundant disclaimer (card numbers aren't repeated word-for-word)
  const verdictEl = document.getElementById('overpay-verdict');
  if (verdictEl) {
    verdictEl.textContent = `Voluntary repayments are non-refundable. Overpaying only saves money if you clear the full balance before Apr ${wipeYear}.`;
  }
}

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

  // 1. Populate the 3 Pure PAYE-Only Scenario Cards
  for (const key of ['worst', 'base', 'best']) {
    const s = sums[key];
    const badge = document.getElementById(`badge-${key}`);
    const repaidEl = document.getElementById(`repaid-${key}`);
    const lifetimeEl = document.getElementById(`lifetime-${key}`);
    const subEl = document.getElementById(`sub-${key}`);
    const assumpEl = document.getElementById(`assumptions-${key}`);

    const yrsBeforeWipe = Math.max(0, horizonYears - s.baseYears);
    const isTrap = s.baseIsWiped && s.baseRepaid > state.balance + 100;

    if (state.balance <= 0) {
      badge.className = 'outcome-badge clears';
      badge.textContent = 'Paid off';
      badge.title = 'Zero balance remaining.';
    } else if (!s.baseIsWiped) {
      badge.className = 'outcome-badge clears';
      badge.textContent = `Cleared ${yrsBeforeWipe.toFixed(1)} yrs early`;
      badge.title = 'Loan clears in full before the 30-year write-off.';
    } else if (isTrap) {
      badge.className = 'outcome-badge trap';
      badge.textContent = 'Payment trap';
      badge.title = "You repay more than today's balance yet interest still stops you clearing the loan before the 30-year write-off.";
    } else {
      badge.className = 'outcome-badge writeoff';
      badge.textContent = 'Graduate tax';
      badge.title = "Written off at 30 years having repaid less than today's balance. Behaves like a 9% graduate tax.";
    }

    repaidEl.textContent = fmtGBP(s.baseRepaid);

    if (paidSoFar > 0) {
      lifetimeEl.classList.remove('hidden');
      lifetimeEl.textContent = `Full lifetime total: ${fmtGBP(paidSoFar + s.baseRepaid)}`;
    } else {
      lifetimeEl.classList.add('hidden');
    }

    if (isTrap) {
      const overAmt = Math.max(0, s.baseRepaid - state.balance);
      subEl.textContent = `Pays ${fmtGBP(overAmt)} over balance · ${fmtGBP(s.baseWipedAmount)} still wiped`;
    } else if (s.baseIsWiped) {
      subEl.textContent = `${fmtGBP(s.baseWipedAmount)} wiped at 30-yr limit (${isReal ? "today's £" : 'nominal'})`;
    } else {
      const interestShown = isReal ? Math.max(0, s.baseRepaid - state.balance) : s.baseInterest;
      subEl.textContent = `Paid off ${s.baseEndLabel} · ${fmtGBP(interestShown)} ${isReal ? 'real' : 'future'} interest`;
    }

    assumpEl.innerHTML = renderAssumptionRows(state.brackets[key], s, isReal);
  }

  // 2. Plain-English Category Diagnosis Callout under Main Chart (Pure PAYE-Only)
  const paradoxEl = document.getElementById('paradox-note');
  const basisWord = isReal ? "in today's money" : 'nominal';
  const scenarioEntries = [
    ['Low Pay · High Inflation', sums.worst],
    ['Average', sums.base],
    ['Strong Pay · Low Inflation', sums.best],
  ];

  if (state.balance <= 0) {
    paradoxEl.classList.add('hidden');
  } else {
    const trapEntries = scenarioEntries.filter(([, s]) => s.baseIsWiped && s.baseRepaid > state.balance + 100);
    const clearedEntries = scenarioEntries.filter(([, s]) => !s.baseIsWiped);
    const gradTaxEntries = scenarioEntries.filter(([, s]) => s.baseIsWiped && s.baseRepaid <= state.balance + 100);

    paradoxEl.classList.remove('hidden');
    if (trapEntries.length > 0) {
      const trapNames = trapEntries.map(([n]) => `<strong>${n}</strong>`).join(' &amp; ');
      const maxTrapRepaid = Math.max(...trapEntries.map(([, s]) => s.baseRepaid));
      paradoxEl.innerHTML =
        `<strong>Payment trap detected (${trapNames}):</strong> You end up repaying more than today's <strong>${fmtGBP(
          state.balance
        )}</strong> balance (up to <strong>${fmtGBP(
          maxTrapRepaid
        )}</strong> ${basisWord}), yet compounding interest still stops you clearing it before the <strong>Apr ${wipeYear}</strong> write-off. ` +
        `Test extra repayments below to see if a lump sum or monthly overpayment breaks you out early.`;
    } else if (clearedEntries.length === 3) {
      paradoxEl.innerHTML =
        `<strong>On track to clear in full across all 3 scenarios:</strong> Because you're projected to pay off your loan before <strong>Apr ${wipeYear}</strong> regardless of macro regime, voluntary overpayments directly cut future interest. Test an amount below to see your exact savings.`;
    } else if (gradTaxEntries.length === 3) {
      paradoxEl.innerHTML =
        `<strong>Graduate tax across all 3 scenarios:</strong> You're projected to repay less than today's <strong>${fmtGBP(
          state.balance
        )}</strong> balance (${basisWord}) before the <strong>Apr ${wipeYear}</strong> write-off. Voluntary overpayments would almost certainly cost you extra money with no benefit.`;
    } else {
      const clearNames = clearedEntries.map(([n]) => `<strong>${n}</strong>`).join(' &amp; ');
      const taxNames = gradTaxEntries.map(([n]) => `<strong>${n}</strong>`).join(' &amp; ');
      paradoxEl.innerHTML =
        `<strong>Borderline payoff zone:</strong> You clear early under ${clearNames}, but stay in the <strong>Graduate tax</strong> write-off bracket under ${taxNames}. ` +
        `Test extra repayments below to see the trade-off.`;
    }
  }

  // 3. Main PAYE-Only Chart
  document.getElementById('chart-title').textContent =
    state.metric === 'balance'
      ? `Projected Plan 2 Balance Until Debt Wipe (${wipeLabel})`
      : paidSoFar > 0
        ? `Cumulative Lifetime Repaid Until Debt Wipe (${wipeLabel})`
        : `Cumulative Future Repayments Until Debt Wipe (${wipeLabel})`;

  document.getElementById('chart-subtitle').textContent =
    'Standard 9% PAYE repayments only across 3 ONS macro regimes';

  const fullMonths = buildFullTimeline(startDate, wipeYear);
  const axisMonths = fullMonths.filter(
    (_, idx) => idx === 0 || idx === fullMonths.length - 1 || idx % 3 === 0
  );

  const el = document.getElementById('chart-repayment');
  el.setAttribute(
    'aria-label',
    `Projected Plan 2 ${state.metric === 'balance' ? 'balance' : 'total repaid'} across Low Pay (${fmtGBP(sums.worst.baseRepaid)}), Average (${fmtGBP(sums.base.baseRepaid)}), and Strong Pay (${fmtGBP(sums.best.baseRepaid)})`
  );
  if (!mainChart) mainChart = echarts.init(el);
  const pal = getThemePalette();

  mainChart.setOption(
    {
      animationDuration: prefersReducedMotion() ? 0 : 240,
      tooltip: {
        trigger: 'axis',
        backgroundColor: pal.surface,
        borderColor: pal.grid,
        textStyle: { color: pal.text, fontFamily: 'JetBrains Mono, monospace', fontSize: 12 },
        valueFormatter: (v) => fmtGBP(v),
      },
      legend: {
        top: 0,
        textStyle: { color: pal.muted, fontFamily: 'JetBrains Mono, monospace', fontSize: 11 },
      },
      grid: { left: 64, right: 26, top: 48, bottom: 30 },
      xAxis: {
        type: 'category',
        data: axisMonths,
        axisLine: { lineStyle: { color: pal.grid } },
        axisLabel: { color: pal.muted, fontFamily: 'JetBrains Mono, monospace', fontSize: 11 },
      },
      yAxis: {
        type: 'value',
        min: 0,
        splitLine: { lineStyle: { color: pal.grid } },
        axisLabel: {
          color: pal.muted,
          fontFamily: 'JetBrains Mono, monospace',
          fontSize: 11,
          formatter: (v) => `£${Math.round(v / 1000)}k`,
        },
      },
      series: [
        {
          name: 'Low Pay · High Inflation',
          type: 'line',
          smooth: 0.15,
          showSymbol: false,
          lineStyle: { width: 2, type: 'dashed', color: pal.worst },
          itemStyle: { color: pal.worst },
          data: mapSeries(scenarios.worst, axisMonths, state, isReal, paidSoFar, true),
        },
        {
          name: 'Average (ONS Median)',
          type: 'line',
          smooth: 0.15,
          showSymbol: false,
          lineStyle: { width: 3, color: pal.accent },
          itemStyle: { color: pal.accent },
          areaStyle: {
            color: pal.isDark ? 'rgba(224, 109, 75, 0.12)' : 'rgba(184, 74, 43, 0.08)',
          },
          data: mapSeries(scenarios.base, axisMonths, state, isReal, paidSoFar, true),
          markLine: {
            silent: true,
            symbol: ['none', 'none'],
            lineStyle: { type: 'dashed', color: pal.wipe, width: 1.8 },
            label: {
              formatter: wipeLabel,
              position: 'insideEndTop',
              fontFamily: 'JetBrains Mono, monospace',
              fontSize: 11,
              color: pal.wipe,
            },
            data: [{ xAxis: axisMonths.includes(wipeKey) ? wipeKey : axisMonths[axisMonths.length - 1] }],
          },
        },
        {
          name: 'Strong Pay · Low Inflation',
          type: 'line',
          smooth: 0.15,
          showSymbol: false,
          lineStyle: { width: 2.2, color: pal.best },
          itemStyle: { color: pal.best },
          data: mapSeries(scenarios.best, axisMonths, state, isReal, paidSoFar, true),
        },
      ],
    },
    true
  );

  // 4. Render Dedicated Bottom "Is it worth making extra repayments?" Section
  renderOverpaymentSection(state, scenarios, sums, fullMonths, axisMonths, wipeKey, wipeYear, wipeLabel, horizonYears, breakevens, meta);
}

export function resizeChart() {
  mainChart?.resize();
  overpayChart?.resize();
}
