/**
 * Tab 2: Cohort Explorer ('Middle-Earner Trap' Heatmap + Malloy Governed Tables)
 * Queries fct_plan2_cohort_simulations.parquet live in DuckDB-WASM.
 */

import * as echarts from 'echarts/core';
import { HeatmapChart, ScatterChart } from 'echarts/charts';
import {
  GridComponent,
  TooltipComponent,
  VisualMapComponent,
} from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import { queryRows } from '../duckdb-client.js';
import { fmtGBP, fmtPct, getThemePalette } from '../state.js';

echarts.use([
  HeatmapChart,
  ScatterChart,
  GridComponent,
  TooltipComponent,
  VisualMapComponent,
  CanvasRenderer,
]);

let heatmapChart = null;
let malloyTablesLoaded = false;

const SALARIES = [25000, 30000, 35000, 40000, 45000, 50000, 55000, 60000, 70000, 80000, 95000, 110000];
const BALANCES = [15000, 25000, 35000, 45000, 55000, 65000, 75000, 85000];

function nearestIndex(arr, val) {
  let best = 0;
  let dist = Infinity;
  arr.forEach((x, idx) => {
    const d = Math.abs(x - val);
    if (d < dist) {
      dist = d;
      best = idx;
    }
  });
  return best;
}

export async function renderCohortExplorer(state, malloyManifest) {
  const metric = document.getElementById('cohort-metric').value;
  const strategy = document.getElementById('cohort-strategy').value;
  const policy = document.getElementById('cohort-policy').value;
  const growth = Number(document.getElementById('cohort-growth').value);
  const repYear = Number(document.getElementById('cohort-year').value);

  document.getElementById('cohort-user-pos').textContent = `${fmtGBP(state.salary)} salary / ${fmtGBP(
    state.balance
  )} balance`;

  // If user picks paye_only while viewing Overpay vs ISA delta, nudge strategy to lump_10k cleanly
  const effectiveStrategy =
    metric === 'net_wealth_delta_real_gbp' && strategy === 'paye_only' ? 'lump_10k' : strategy;
  if (effectiveStrategy !== strategy) {
    document.getElementById('cohort-strategy').value = effectiveStrategy;
  }

  const sql = `
    SELECT
      CAST(starting_salary_gbp AS INTEGER) AS salary,
      CAST(starting_balance_gbp AS INTEGER) AS balance,
      CASE WHEN clears_before_write_off THEN 100.0 ELSE 0.0 END AS clears_pct,
      total_repaid_real_gbp,
      years_to_resolution,
      net_wealth_delta_real_gbp,
      written_off_real_gbp
    FROM fct_plan2_cohort_simulations
    WHERE overpay_strategy = '${effectiveStrategy}'
      AND threshold_policy = '${policy}'
      AND ABS(salary_growth_pct - ${growth}) < 0.05
      AND repayment_start_year = ${repYear}
    ORDER BY salary, balance
  `;

  const { rows, elapsedMs } = await queryRows(sql);
  document.getElementById('cohort-query-ms').textContent = `DuckDB-WASM · ${elapsedMs}ms (${rows.length} cells)`;

  drawHeatmap(rows, metric, state);

  if (!malloyTablesLoaded && malloyManifest) {
    await renderMalloySummaryTables(malloyManifest);
    malloyTablesLoaded = true;
  }
}

function drawHeatmap(rows, metric, state) {
  const el = document.getElementById('chart-cohort-heatmap');
  if (!heatmapChart) heatmapChart = echarts.init(el);

  const pal = getThemePalette();
  const data = [];
  let minV = Infinity;
  let maxV = -Infinity;

  for (const r of rows) {
    const xi = SALARIES.indexOf(Number(r.salary));
    const yi = BALANCES.indexOf(Number(r.balance));
    if (xi < 0 || yi < 0) continue;
    const v = Number(r[metric]) || 0;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
    data.push({
      value: [xi, yi, Math.round(v * 10) / 10],
      meta: r,
    });
  }

  let colors = ['#F6EFE6', '#E9CBB8', '#D88362', '#B84A2B', '#7C2D12'];
  if (metric === 'net_wealth_delta_real_gbp') {
    const bound = Math.max(Math.abs(minV), Math.abs(maxV), 5000);
    minV = -bound;
    maxV = bound;
    colors = pal.isDark
      ? ['#991B1B', '#7F1D1D', '#27272A', '#166534', '#22C55E']
      : ['#B91C1C', '#FCA5A5', '#FAF8F3', '#86EFAC', '#15803D'];
  } else if (metric === 'clears_pct') {
    minV = 0;
    maxV = 100;
    colors = pal.isDark ? ['#27272A', '#E06D4B'] : ['#E7E4DD', '#B84A2B'];
  }

  const userX = nearestIndex(SALARIES, state.salary);
  const userY = nearestIndex(BALANCES, state.balance);

  const fmtCell = (val) => {
    if (metric === 'net_wealth_delta_real_gbp') {
      const k = val / 1000;
      return `${k >= 0 ? '+' : '−'}£${Math.abs(k).toFixed(0)}k`;
    }
    if (metric === 'total_repaid_real_gbp') return `£${Math.round(val / 1000)}k`;
    if (metric === 'clears_pct') return val >= 50 ? 'Clear' : 'W/O';
    return `${val.toFixed(0)}y`;
  };

  heatmapChart.setOption(
    {
      animationDuration: 240,
      tooltip: {
        position: 'top',
        backgroundColor: pal.surface,
        borderColor: pal.grid,
        textStyle: { color: pal.text, fontFamily: 'JetBrains Mono, monospace', fontSize: 11 },
        formatter: (p) => {
          if (p.seriesType === 'scatter') {
            return `<strong>Your Calculator Position</strong><br/>Salary: ${fmtGBP(state.salary)}<br/>Balance: ${fmtGBP(state.balance)}`;
          }
          const m = p.data.meta;
          return [
            `<strong>Salary ${fmtGBP(m.salary)} · Balance ${fmtGBP(m.balance)}</strong>`,
            `Outcome: ${m.clears_pct >= 50 ? 'Clears' : '30-Yr Write-Off'} (${Number(m.years_to_resolution).toFixed(1)} yrs)`,
            `Real Repaid: ${fmtGBP(m.total_repaid_real_gbp)}`,
            `Overpay vs ISA: ${fmtGBP(m.net_wealth_delta_real_gbp, true)}`,
          ].join('<br/>');
        },
      },
      grid: { left: 68, right: 24, top: 20, bottom: 72 },
      xAxis: {
        type: 'category',
        name: 'Starting Gross Salary',
        nameLocation: 'middle',
        nameGap: 32,
        nameTextStyle: { color: pal.muted, fontFamily: 'JetBrains Mono, monospace', fontSize: 11 },
        data: SALARIES.map((s) => `£${s / 1000}k`),
        axisLabel: { color: pal.muted, fontFamily: 'JetBrains Mono, monospace', fontSize: 10 },
        splitArea: { show: false },
      },
      yAxis: {
        type: 'category',
        name: 'Loan Balance',
        nameLocation: 'middle',
        nameGap: 48,
        nameTextStyle: { color: pal.muted, fontFamily: 'JetBrains Mono, monospace', fontSize: 11 },
        data: BALANCES.map((b) => `£${b / 1000}k`),
        axisLabel: { color: pal.muted, fontFamily: 'JetBrains Mono, monospace', fontSize: 10 },
      },
      visualMap: {
        seriesIndex: 0,
        min: minV,
        max: maxV,
        calculable: false,
        orient: 'horizontal',
        left: 'center',
        bottom: 0,
        itemWidth: 12,
        itemHeight: 160,
        textStyle: { color: pal.muted, fontFamily: 'JetBrains Mono, monospace', fontSize: 10 },
        inRange: { color: colors },
        formatter: (v) =>
          metric === 'years_to_resolution'
            ? `${Math.round(v)}y`
            : metric === 'clears_pct'
              ? `${Math.round(v)}%`
              : fmtGBP(v, metric === 'net_wealth_delta_real_gbp'),
      },
      series: [
        {
          name: 'Cohort Grid',
          type: 'heatmap',
          data,
          label: {
            show: true,
            fontFamily: 'JetBrains Mono, monospace',
            fontSize: 10,
            color: pal.isDark ? '#F4F4F5' : '#18181B',
            formatter: (p) => fmtCell(p.data.value[2]),
          },
          itemStyle: {
            borderColor: pal.surface,
            borderWidth: 1.5,
            borderRadius: 3,
          },
        },
        {
          name: 'Your Position',
          type: 'scatter',
          symbol: 'rect',
          symbolSize: [56, 34],
          z: 10,
          itemStyle: {
            color: 'transparent',
            borderColor: pal.accent,
            borderWidth: 3,
          },
          data: [[userX, userY]],
        },
      ],
    },
    true
  );
}

async function renderMalloySummaryTables(malloyManifest) {
  const overpayQ = malloyManifest.queries.find((q) => q.id === 'overpay_verdict_by_salary_band');
  const freezeQ = malloyManifest.queries.find((q) => q.id === 'threshold_freeze_impact');

  if (overpayQ) {
    const { rows } = await queryRows(overpayQ.compiledSql);
    const tbody = document.querySelector('#malloy-overpay-table tbody');
    tbody.innerHTML = rows
      .map((r) => {
        const winPct = Number(r.overpay_win_rate || 0) * 100;
        const delta = Number(r.avg_net_wealth_delta_real_gbp || 0);
        const stratLabel = r.overpay_strategy === 'lump_10k' ? '£10k Lump Sum' : '£250/mo Extra';
        return `
          <tr>
            <td class="text-xs font-medium">${r.salary_band}</td>
            <td class="font-mono-tech text-xs">${stratLabel}</td>
            <td class="num">${fmtPct(winPct, 0)}</td>
            <td class="num">
              <span class="outcome-badge ${delta >= 0 ? 'win' : 'lose'}">${fmtGBP(delta, true)}</span>
            </td>
          </tr>
        `;
      })
      .join('');
  }

  if (freezeQ) {
    const { rows } = await queryRows(freezeQ.compiledSql);
    const tbody = document.querySelector('#malloy-freeze-table tbody');
    const polNames = {
      frozen_to_2030: 'Frozen → 2030',
      permanent_freeze: 'Permanent Freeze',
      indexed_2027: 'Indexed 2027',
    };
    tbody.innerHTML = rows
      .map((r) => {
        const clr = Number(r.clear_rate || 0) * 100;
        return `
          <tr>
            <td class="text-xs font-medium">${r.salary_band}</td>
            <td class="font-mono-tech text-xs">${polNames[r.threshold_policy] || r.threshold_policy}</td>
            <td class="num">${fmtPct(clr, 0)}</td>
            <td class="num">${fmtGBP(r.avg_real_repaid_gbp)}</td>
          </tr>
        `;
      })
      .join('');
  }
}

export function resizeCohortCharts() {
  heatmapChart?.resize();
}
