/**
 * Renders the main 3-regime pure-PAYE ECharts projection chart.
 */

import { mapSeries } from '../engine/summarize.js';
import { fmtGBP, getThemePalette } from '../state.js';
import { echarts, prefersReducedMotion } from './echarts-setup.js';

let mainChart = null;

export function renderBaselineChart(state, scenarios, sums, axisMonths, wipeKey, wipeLabel, isReal, paidSoFar) {
  document.getElementById('chart-title').textContent =
    state.metric === 'balance'
      ? `Projected Plan 2 Balance Until Debt Wipe (${wipeLabel})`
      : paidSoFar > 0
        ? `Cumulative Lifetime Repaid Until Debt Wipe (${wipeLabel})`
        : `Cumulative Future Repayments Until Debt Wipe (${wipeLabel})`;

  document.getElementById('chart-subtitle').textContent =
    'Standard 9% PAYE repayments only across 3 ONS macro regimes';

  const el = document.getElementById('chart-repayment');
  if (!el) return;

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
}

export function resizeBaselineChart() {
  mainChart?.resize();
}
