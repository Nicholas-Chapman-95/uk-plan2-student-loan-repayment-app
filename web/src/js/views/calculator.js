/**
 * Single focused chart & KPI renderer: "When will you repay your student loan?"
 */

import * as echarts from 'echarts/core';
import { LineChart } from 'echarts/charts';
import {
  GridComponent,
  TooltipComponent,
  MarkLineComponent,
} from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import { fmtGBP, fmtMonthYear, fmtPct, getThemePalette } from '../state.js';

echarts.use([LineChart, GridComponent, TooltipComponent, MarkLineComponent, CanvasRenderer]);

let chartInstance = null;

export function renderProjection(state, rows, meta) {
  if (!rows || !rows.length) return;
  const isReal = state.basis === 'real';
  const first = rows[0];
  const last = rows[rows.length - 1];

  const isWrittenOff = Boolean(last.is_write_off_month && last.written_off_amount > 0.01);
  const years = last.step_month / 12.0;
  const endLabel = fmtMonthYear(last.month_date);

  const totalRepaid = isReal ? last.cum_repaid_real : last.cum_repaid_nominal;
  const totalInterest = isReal ? last.cum_interest_real : last.cum_interest_nominal;
  const writtenOff = isReal ? last.written_off_amount_real : last.written_off_amount;

  // 1. KPI 1: Projected Outcome
  const outcomeEl = document.getElementById('kpi-outcome');
  const outcomeSubEl = document.getElementById('kpi-outcome-sub');
  if (state.balance <= 0) {
    outcomeEl.textContent = 'Paid off';
    outcomeEl.style.color = 'var(--positive)';
    outcomeSubEl.textContent = '£0 balance remaining';
  } else if (isWrittenOff) {
    outcomeEl.textContent = `Written off ${endLabel}`;
    outcomeEl.style.color = 'var(--text-primary)';
    outcomeSubEl.textContent = `${fmtGBP(writtenOff)} cancelled after 30 years`;
  } else {
    outcomeEl.textContent = `Paid off ${endLabel}`;
    outcomeEl.style.color = 'var(--positive)';
    outcomeSubEl.textContent = `${years.toFixed(1)} years from now`;
  }

  // 2. KPI 2: Total Repaid
  document.getElementById('kpi-repaid').textContent = fmtGBP(totalRepaid);
  document.getElementById('kpi-repaid-sub').textContent = isReal
    ? `${fmtGBP(totalInterest)} interest (in today's CPIH £)`
    : `${fmtGBP(totalInterest)} interest added (nominal)`;

  // 3. KPI 3: Active Plan 2 Rate
  const activeRate = Number(first.annual_interest_rate_pct || 0);
  const cap = meta?.active_policy?.pmr_cap_pct;
  const isCapped = cap !== null && cap !== undefined && activeRate >= Number(cap) - 0.01;
  document.getElementById('kpi-rate').textContent = fmtPct(activeRate, 2);
  document.getElementById('kpi-rate-sub').textContent = isCapped
    ? `PMR capped at ${fmtPct(cap, 1)} until Aug 2027`
    : `Live GOV.UK sliding scale (RPI ${fmtPct(meta?.active_policy?.rpi_pct ?? 4.1, 1)})`;

  // 4. Hero Apache ECharts Balance Curve
  const el = document.getElementById('chart-repayment');
  if (!chartInstance) chartInstance = echarts.init(el);
  const pal = getThemePalette();

  // Sample cleanly: month 0, every 3rd month, and final month
  const sampled = rows.filter((r, i) => i === 0 || i === rows.length - 1 || r.step_month % 3 === 0);
  const dates = sampled.map((r) => r.month_date.slice(0, 7));
  const balances = sampled.map((r) => Math.round(isReal ? r.closing_balance_real : r.closing_balance));

  const endDateKey = dates[dates.length - 1];
  const markerLabel = isWrittenOff ? `Write-off (${endLabel})` : `Paid off (${endLabel})`;

  chartInstance.setOption(
    {
      animationDuration: 240,
      tooltip: {
        trigger: 'axis',
        backgroundColor: pal.surface,
        borderColor: pal.grid,
        textStyle: { color: pal.text, fontFamily: 'JetBrains Mono, monospace', fontSize: 12 },
        formatter: (params) => {
          const idx = params[0]?.dataIndex ?? 0;
          const r = sampled[idx];
          if (!r) return '';
          const bal = isReal ? r.closing_balance_real : r.closing_balance;
          const cum = isReal ? r.cum_repaid_real : r.cum_repaid_nominal;
          return [
            `<strong>${fmtMonthYear(r.month_date)}</strong>`,
            `Balance: <strong>${fmtGBP(bal)}</strong>${isReal ? " (today's £)" : ''}`,
            `Cumulative repaid: ${fmtGBP(cum)}`,
            `Est. salary: ${fmtGBP(r.annual_salary)}/yr`,
            `PAYE deduction: ${fmtGBP(r.paye_repayment)}/mo`,
            `Interest rate: ${fmtPct(r.annual_interest_rate_pct, 2)}`,
          ].join('<br/>');
        },
      },
      grid: { left: 64, right: 24, top: 28, bottom: 30 },
      xAxis: {
        type: 'category',
        data: dates,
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
          name: 'Loan Balance',
          type: 'line',
          smooth: 0.15,
          showSymbol: false,
          lineStyle: { width: 3, color: pal.accent },
          itemStyle: { color: pal.accent },
          areaStyle: {
            color: pal.isDark ? 'rgba(224, 109, 75, 0.14)' : 'rgba(184, 74, 43, 0.10)',
          },
          data: balances,
          markLine: {
            silent: true,
            symbol: ['none', 'none'],
            lineStyle: { type: 'dashed', color: isWrittenOff ? pal.muted : pal.positive, width: 1.5 },
            label: {
              formatter: markerLabel,
              position: 'insideEndTop',
              fontFamily: 'JetBrains Mono, monospace',
              fontSize: 11,
              color: isWrittenOff ? pal.muted : pal.positive,
            },
            data: [{ xAxis: endDateKey }],
          },
        },
      ],
    },
    true
  );
}

export function resizeChart() {
  chartInstance?.resize();
}
