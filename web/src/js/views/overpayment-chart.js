/**
 * Renders the auto-zoomed 2-line PAYE-only vs. With Overpayments ECharts comparison chart.
 */

import { fmtDurationDiff, mapSeries } from '../engine/summarize.js';
import { fmtGBP, getThemePalette } from '../state.js';
import { echarts, prefersReducedMotion } from './echarts-setup.js';

let overpayChart = null;

export function renderOverpaymentChart(state, scenarios, entries, fullMonths, axisMonths, wipeKey, wipeLabel, isReal) {
  const basisWord = isReal ? "today's £" : 'nominal';
  const selectedRegime = state.overpayChartRegime || 'base';
  const opMetric = state.overpayChartMetric || 'repaid';
  const selEntry = entries.find((e) => e.key === selectedRegime) || entries[1];
  const selRows = scenarios[selEntry.key];
  const selSum = selEntry.s;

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
  if (!el || !selRows) return;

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

export function resizeOverpaymentChart() {
  overpayChart?.resize();
}
