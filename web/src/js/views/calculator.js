/**
 * Tab 1: Calculator & Overpay vs. Invest View
 * Renders 3-scenario decision table, dynamic paradox callout, trajectory fan chart,
 * and apples-to-apples Overpay vs. Stocks & Shares ISA comparison.
 */

import * as echarts from 'echarts/core';
import { LineChart, BarChart } from 'echarts/charts';
import {
  GridComponent,
  TooltipComponent,
  LegendComponent,
  MarkLineComponent,
} from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import { fmtGBP, fmtPct, getThemePalette } from '../state.js';

echarts.use([
  LineChart,
  BarChart,
  GridComponent,
  TooltipComponent,
  LegendComponent,
  MarkLineComponent,
  CanvasRenderer,
]);

let trajectoryChart = null;
let overpayChart = null;

function summarizeSeries(rows) {
  if (!rows || !rows.length) return null;
  const last = rows[rows.length - 1];
  const clearedRow = rows.find((r) => r.step_month > 0 && r.closing_balance <= 0.01 && !r.is_write_off_month)
    || (rows[0].closing_balance <= 0.01 ? rows[0] : null);
  const baseClearedRow = rows.find((r) => r.step_month > 0 && r.base_closing_balance <= 0.01 && !r.is_write_off_month);

  const clears = clearedRow !== null;
  const resolveRow = clears ? clearedRow : last;
  const years = resolveRow.step_month / 12.0;
  const resolveYear = String(resolveRow.month_date).slice(0, 4);
  const resolveMonthName = new Date(`${resolveRow.month_date}T00:00:00Z`).toLocaleString('en-GB', {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });

  const lastDeflator =
    last.net_wealth_delta_real && Math.abs(last.net_wealth_delta_real) > 0.01
      ? last.net_wealth_delta_nominal / last.net_wealth_delta_real
      : last.cum_repaid_real > 0
        ? last.cum_repaid_nominal / last.cum_repaid_real
        : 1.0;

  return {
    clears,
    baseClears: baseClearedRow !== null,
    years,
    resolveYear,
    resolveMonthName,
    activeStartRatePct: rows[0].annual_interest_rate_pct,
    repaidNominal: last.cum_repaid_nominal,
    repaidReal: last.cum_repaid_real,
    interestNominal: last.cum_interest_nominal,
    interestReal: last.cum_interest_real,
    avgAnnualInterestNominal: years > 0 ? last.cum_interest_nominal / years : 0,
    avgAnnualInterestReal: years > 0 ? last.cum_interest_real / years : 0,
    writtenOffNominal: last.written_off_amount || 0,
    writtenOffReal: (last.written_off_amount || 0) / (lastDeflator || 1),
    overpayIsaNominal: last.overpay_strategy_isa,
    overpayIsaReal: last.overpay_strategy_isa / (lastDeflator || 1),
    investIsaNominal: last.invest_instead_isa,
    investIsaReal: last.invest_instead_isa / (lastDeflator || 1),
    wealthDeltaNominal: last.net_wealth_delta_nominal,
    wealthDeltaReal: last.net_wealth_delta_real,
    baseRepaidReal: last.base_cum_repaid_real,
    baseRepaidNominal: last.base_cum_repaid_nominal,
    rows,
  };
}

function outcomeBadgeHtml(summary) {
  if (summary.clears) {
    return `<span class="outcome-badge clears">Clears ${summary.resolveMonthName} (${summary.years.toFixed(1)}y)</span>`;
  }
  return `<span class="outcome-badge writeoff">Written off ${summary.resolveMonthName}</span>`;
}

export function renderCalculatorView(state, scenariosMeta, simResult, breakEven, meta) {
  const isReal = state.basis === 'real';
  const summaries = {
    downside: summarizeSeries(simResult.scenarios.downside),
    base: summarizeSeries(simResult.scenarios.base),
    upside: summarizeSeries(simResult.scenarios.upside),
  };
  if (!summaries.base) return;

  // 1. Active rate chip & column assumption chips
  const activeRateChip = document.getElementById('active-rate-chip');
  const capActive =
    meta?.active_policy?.pmr_cap_pct &&
    summaries.base.activeStartRatePct >= meta.active_policy.pmr_cap_pct - 0.01;
  activeRateChip.textContent = `Active Rate: ${fmtPct(summaries.base.activeStartRatePct, 2)}${
    capActive ? ' (PMR Capped)' : ''
  }`;

  document.getElementById('chip-downside').textContent = scenariosMeta.downside.chip;
  document.getElementById('chip-base').textContent = scenariosMeta.base.chip;
  document.getElementById('chip-upside').textContent = scenariosMeta.upside.chip;
  document.getElementById('table-basis-note').textContent = isReal
    ? "Values shown in CPIH inflation-adjusted today's pounds (purchasing power)."
    : 'Values shown in future nominal pounds (unadjusted for inflation).';

  // Toggle visibility of Downside / Upside columns
  document.querySelectorAll('.scenario-extra-col').forEach((el) => {
    el.classList.toggle('hidden', !state.showThreeScenarios);
  });

  // 2. Dynamic Verdict Banner (including Plan 2 Write-Off Paradox explanation!)
  const b = summaries.base;
  const d = summaries.downside;
  const u = summaries.upside;
  const hasExtra = Number(state.lumpSum) > 0 || Number(state.monthlyOverpay) > 0;
  const delta = isReal ? b.wealthDeltaReal : b.wealthDeltaNominal;
  const basisLabel = isReal ? "in today's money" : 'nominal';

  const headlineEl = document.getElementById('verdict-headline');
  const subcopyEl = document.getElementById('verdict-subcopy');

  if (b.clears) {
    headlineEl.textContent = `Base case clears in ${b.resolveMonthName} (${b.years.toFixed(1)} yrs), repaying ${fmtGBP(
      isReal ? b.repaidReal : b.repaidNominal
    )} ${basisLabel} (${fmtGBP(isReal ? b.interestReal : b.interestNominal)} interest).`;
  } else {
    headlineEl.textContent = `Base case hits the 30-year write-off in ${b.resolveMonthName}, repaying ${fmtGBP(
      isReal ? b.repaidReal : b.repaidNominal
    )} ${basisLabel} with ${fmtGBP(isReal ? b.writtenOffReal : b.writtenOffNominal)} cancelled.`;
  }

  const notes = [];
  if (hasExtra) {
    if (!b.baseClears && !b.clears) {
      notes.push(
        `Warning: Your voluntary overpayment still leaves a balance written off — investing that cash in an ISA instead leaves you ${fmtGBP(
          Math.abs(delta)
        )} richer ${basisLabel}.`
      );
    } else if (delta > 50) {
      notes.push(
        `Overpaying beats a ${fmtPct(state.isaReturn)} ISA by ${fmtGBP(delta)} ${basisLabel} (your effective loan interest exceeds the investment hurdle).`
      );
    } else if (delta < -50) {
      notes.push(
        `Investing in a ${fmtPct(state.isaReturn)} ISA beats overpaying by ${fmtGBP(Math.abs(delta))} ${basisLabel}.`
      );
    } else {
      notes.push(`Overpaying and investing at ${fmtPct(state.isaReturn)} are effectively break-even (${fmtGBP(delta, true)}).`);
    }
  } else {
    notes.push('Add a lump sum or monthly extra payment on the left to test Overpay vs. ISA investing.');
  }

  // Surface the Plan 2 paradox when Downside hits write-off while Upside pays more or clears
  if (state.showThreeScenarios && d && u) {
    const dRepaid = isReal ? d.repaidReal : d.repaidNominal;
    const uRepaid = isReal ? u.repaidReal : u.repaidNominal;
    if (!d.clears && uRepaid > dRepaid) {
      notes.push(
        `Plan 2 Paradox: Because Downside hits write-off, slower pay growth actually lowers total loan repayments (${fmtGBP(
          dRepaid
        )} vs. ${fmtGBP(uRepaid)} in Upside) — even though higher pay leaves you wealthier overall.`
      );
    }
  }
  subcopyEl.textContent = notes.join(' ');

  // 3. 3-Scenario Comparison Table
  const val = (s, realKey, nomKey) => (isReal ? s[realKey] : s[nomKey]);
  const rowsSpec = [
    {
      label: 'Loan Outcome & Resolution Date',
      render: (s) => outcomeBadgeHtml(s),
    },
    {
      label: `Total Repaid (${isReal ? "Today's £" : 'Nominal £'})`,
      render: (s) => `<strong>${fmtGBP(val(s, 'repaidReal', 'repaidNominal'))}</strong>`,
    },
    {
      label: `Total Interest Paid (${isReal ? "Today's £" : 'Nominal £'})`,
      render: (s) => fmtGBP(val(s, 'interestReal', 'interestNominal')),
    },
    {
      label: `Avg Interest Paid / Year`,
      render: (s) => `${fmtGBP(val(s, 'avgAnnualInterestReal', 'avgAnnualInterestNominal'))}/yr`,
    },
    {
      label: `Balance Written Off at 30 Years`,
      render: (s) =>
        s.clears
          ? '<span class="text-[var(--text-muted)]">£0 (Cleared)</span>'
          : fmtGBP(val(s, 'writtenOffReal', 'writtenOffNominal')),
    },
    {
      label: `Overpay vs. ${fmtPct(state.isaReturn)} ISA Net Wealth`,
      render: (s) => {
        if (!hasExtra) return '<span class="text-[var(--text-muted)]">—</span>';
        const wd = val(s, 'wealthDeltaReal', 'wealthDeltaNominal');
        const cls = wd >= 0 ? 'win' : 'lose';
        return `<span class="outcome-badge ${cls}">${fmtGBP(wd, true)}</span>`;
      },
    },
  ];

  const tbody = document.getElementById('scenario-table-body');
  tbody.innerHTML = rowsSpec
    .map(
      (r) => `
      <tr>
        <td>${r.label}</td>
        <td class="num scenario-extra-col ${state.showThreeScenarios ? '' : 'hidden'}">${r.render(d)}</td>
        <td class="num col-base">${r.render(b)}</td>
        <td class="num scenario-extra-col ${state.showThreeScenarios ? '' : 'hidden'}">${r.render(u)}</td>
      </tr>
    `
    )
    .join('');

  // 4. Overpay vs. Invest Card KPIs
  const badgeEl = document.getElementById('overpay-verdict-badge');
  if (!hasExtra) {
    badgeEl.className = 'outcome-badge writeoff';
    badgeEl.textContent = 'No Extra Payments Set';
  } else if (delta >= 0) {
    badgeEl.className = 'outcome-badge win';
    badgeEl.textContent = `Overpaying Wins by ${fmtGBP(delta)}`;
  } else {
    badgeEl.className = 'outcome-badge lose';
    badgeEl.textContent = `ISA Investing Wins by ${fmtGBP(Math.abs(delta))}`;
  }

  document.getElementById('kpi-isa-overpay').textContent = fmtGBP(
    isReal ? b.overpayIsaReal : b.overpayIsaNominal
  );
  document.getElementById('kpi-isa-invest').textContent = fmtGBP(
    isReal ? b.investIsaReal : b.investIsaNominal
  );
  const deltaEl = document.getElementById('kpi-wealth-delta');
  deltaEl.textContent = hasExtra ? fmtGBP(delta, true) : '£0';
  deltaEl.style.color = !hasExtra
    ? 'var(--text-primary)'
    : delta >= 0
      ? 'var(--positive)'
      : 'var(--negative)';

  const beEl = document.getElementById('kpi-breakeven');
  beEl.textContent = !hasExtra
    ? 'Set lump sum or monthly extra to compute break-even'
    : breakEven
      ? `Break-even ISA return: ${breakEven.label}`
      : 'Break-even ISA return: calculating…';

  // 5. Render ECharts Trajectory & Overpay Charts
  renderTrajectoryChart(state, summaries);
  renderOverpayChart(state, summaries.base);
}

function sampleAnnualPoints(rows) {
  // Pick month 0, every 6th month, and final month for crisp interactive hover
  return rows.filter((r, idx) => idx === 0 || idx === rows.length - 1 || r.step_month % 6 === 0);
}

function renderTrajectoryChart(state, summaries) {
  const el = document.getElementById('chart-trajectory');
  if (!trajectoryChart) trajectoryChart = echarts.init(el);

  const pal = getThemePalette();
  const isReal = state.basis === 'real';
  const mode = state.chartMode;
  const basePts = sampleAnnualPoints(summaries.base.rows);
  const dates = basePts.map((r) => r.month_date.slice(0, 7));

  const pickVal = (r) => {
    if (mode === 'balance') {
      return isReal ? Math.round(r.closing_balance / ((r.cum_repaid_nominal / (r.cum_repaid_real || 1)) || 1)) : Math.round(r.closing_balance);
    }
    return Math.round(isReal ? r.cum_repaid_real : r.cum_repaid_nominal);
  };
  const pickBasePaye = (r) => {
    if (mode === 'balance') {
      return isReal ? Math.round(r.base_closing_balance / ((r.cum_repaid_nominal / (r.cum_repaid_real || 1)) || 1)) : Math.round(r.base_closing_balance);
    }
    return Math.round(isReal ? r.base_cum_repaid_real : r.base_cum_repaid_nominal);
  };

  // Accurate CPIH deflation for balance series using step_month and base cpih
  const deflatorFor = (r, cpihPct) => Math.pow(1 + cpihPct / 100, r.step_month / 12);
  const extractSeries = (rows, cpihPct, useBase = false) =>
    sampleAnnualPoints(rows).map((r) => {
      if (mode === 'balance') {
        const raw = useBase ? r.base_closing_balance : r.closing_balance;
        return Math.round(isReal ? raw / deflatorFor(r, cpihPct) : raw);
      }
      if (useBase) return Math.round(isReal ? r.base_cum_repaid_real : r.base_cum_repaid_nominal);
      return Math.round(isReal ? r.cum_repaid_real : r.cum_repaid_nominal);
    });

  const series = [];
  if (state.showThreeScenarios) {
    series.push({
      name: 'Downside',
      type: 'line',
      smooth: 0.2,
      showSymbol: false,
      lineStyle: { width: 1.8, color: pal.downside, type: 'dotted' },
      itemStyle: { color: pal.downside },
      data: extractSeries(summaries.downside.rows, Math.min(8, state.futureCpih + 1.0)),
    });
  }

  series.push({
    name: 'Your Base Case',
    type: 'line',
    smooth: 0.2,
    showSymbol: false,
    lineStyle: { width: 3, color: pal.accent },
    itemStyle: { color: pal.accent },
    areaStyle: { color: pal.isDark ? 'rgba(224,109,75,0.12)' : 'rgba(184,74,43,0.09)' },
    data: extractSeries(summaries.base.rows, state.futureCpih),
  });

  if (state.showBaseline && (state.lumpSum > 0 || state.monthlyOverpay > 0)) {
    series.push({
      name: 'PAYE-Only Baseline',
      type: 'line',
      smooth: 0.2,
      showSymbol: false,
      lineStyle: { width: 2, color: pal.baseline, type: 'dashed' },
      itemStyle: { color: pal.baseline },
      data: extractSeries(summaries.base.rows, state.futureCpih, true),
    });
  }

  if (state.showThreeScenarios) {
    series.push({
      name: 'Upside',
      type: 'line',
      smooth: 0.2,
      showSymbol: false,
      lineStyle: { width: 1.8, color: pal.upside },
      itemStyle: { color: pal.upside },
      data: extractSeries(summaries.upside.rows, Math.max(0.5, state.futureCpih - 0.5)),
    });
  }

  trajectoryChart.setOption(
    {
      animationDuration: 280,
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
      grid: { left: 62, right: 20, top: 36, bottom: 28 },
      xAxis: {
        type: 'category',
        data: dates,
        axisLine: { lineStyle: { color: pal.grid } },
        axisLabel: { color: pal.muted, fontFamily: 'JetBrains Mono, monospace', fontSize: 11 },
      },
      yAxis: {
        type: 'value',
        splitLine: { lineStyle: { color: pal.grid } },
        axisLabel: {
          color: pal.muted,
          fontFamily: 'JetBrains Mono, monospace',
          fontSize: 11,
          formatter: (v) => `£${Math.round(v / 1000)}k`,
        },
      },
      series,
    },
    true
  );
}

function renderOverpayChart(state, baseSummary) {
  const el = document.getElementById('chart-overpay-vs-isa');
  if (!overpayChart) overpayChart = echarts.init(el);

  const pal = getThemePalette();
  const isReal = state.basis === 'real';
  const pts = sampleAnnualPoints(baseSummary.rows);
  const dates = pts.map((r) => r.month_date.slice(0, 7));
  const deflator = (r) => Math.pow(1 + state.futureCpih / 100, r.step_month / 12);

  const isaOverpay = pts.map((r) =>
    Math.round(isReal ? r.overpay_strategy_isa / deflator(r) : r.overpay_strategy_isa)
  );
  const isaInvest = pts.map((r) =>
    Math.round(isReal ? r.invest_instead_isa / deflator(r) : r.invest_instead_isa)
  );

  overpayChart.setOption(
    {
      animationDuration: 280,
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
      grid: { left: 62, right: 20, top: 34, bottom: 26 },
      xAxis: {
        type: 'category',
        data: dates,
        axisLine: { lineStyle: { color: pal.grid } },
        axisLabel: { color: pal.muted, fontFamily: 'JetBrains Mono, monospace', fontSize: 11 },
      },
      yAxis: {
        type: 'value',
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
          name: 'Strategy A: Overpay + Invest Freed PAYE',
          type: 'line',
          smooth: 0.2,
          showSymbol: false,
          lineStyle: { width: 2.5, color: pal.accent },
          itemStyle: { color: pal.accent },
          data: isaOverpay,
        },
        {
          name: 'Strategy B: PAYE Only + Invest Extra in ISA',
          type: 'line',
          smooth: 0.2,
          showSymbol: false,
          lineStyle: { width: 2.5, color: pal.positive },
          itemStyle: { color: pal.positive },
          data: isaInvest,
        },
      ],
    },
    true
  );
}

export function resizeCalculatorCharts() {
  trajectoryChart?.resize();
  overpayChart?.resize();
}
