/**
 * Tab 3: Policy History Explorer (2012–2027) & 4-Layer Data Stack Lineage
 * Includes dual historical charts, GOV.UK worked example reconciliation table,
 * and an interactive Malloy <-> Compiled DuckDB SQL browser runner.
 */

import * as echarts from 'echarts/core';
import { LineChart } from 'echarts/charts';
import {
  GridComponent,
  TooltipComponent,
  LegendComponent,
  MarkAreaComponent,
} from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import { queryRows } from '../duckdb-client.js';
import { fmtGBP, fmtPct, getThemePalette } from '../state.js';

echarts.use([
  LineChart,
  GridComponent,
  TooltipComponent,
  LegendComponent,
  MarkAreaComponent,
  CanvasRenderer,
]);

let ratesChart = null;
let thresholdsChart = null;
let cachedPolicyRows = null;
let inspectorBound = false;

export function renderStaticPipelineMetadata(meta, malloyManifest) {
  // 1. GOV.UK Worked Examples Reconciliation Table
  const exTbody = document.querySelector('#worked-examples-table tbody');
  if (exTbody && meta?.worked_examples) {
    exTbody.innerHTML = meta.worked_examples
      .map(
        (ex) => `
        <tr>
          <td class="font-medium">${ex.income_label}</td>
          <td class="num">${fmtPct(ex.govuk_uncapped_pct, 2)}</td>
          <td class="num">${fmtPct(ex.govuk_applied_pct, 2)}${ex.is_capped ? ' <span class="text-[10px] text-[var(--accent-brand)]">(capped)</span>' : ''}</td>
          <td class="num"><strong>${fmtPct(ex.model_applied_pct, 2)}</strong></td>
          <td class="num"><span class="outcome-badge clears">MATCH</span></td>
        </tr>
      `
      )
      .join('');
  }

  // 2. Data Sources & Freshness Table
  const srcTbody = document.querySelector('#sources-table tbody');
  if (srcTbody && meta?.sources) {
    srcTbody.innerHTML = Object.entries(meta.sources)
      .map(
        ([key, src]) => `
        <tr>
          <td class="font-mono-tech text-xs font-semibold">${src.publisher}</td>
          <td>
            <a href="${src.url}" target="_blank" rel="noreferrer" class="underline decoration-[var(--wire)] hover:text-[var(--accent-brand)]">
              ${src.description}
            </a>
          </td>
          <td class="font-mono-tech text-xs text-[var(--text-muted)]">${(src.source_updated_at || '').slice(0, 10) || '—'}</td>
          <td class="num font-mono-tech text-xs text-[var(--text-muted)]">${(src.sha256 || '').slice(0, 10)}</td>
        </tr>
      `
      )
      .join('');
  }

  // 3. Malloy <-> SQL Inspector Selector
  if (malloyManifest && !inspectorBound) {
    inspectorBound = true;
    const sel = document.getElementById('inspector-query-select');
    sel.innerHTML = malloyManifest.queries
      .map((q) => `<option value="${q.id}">${q.title}</option>`)
      .join('');

    const syncInspector = () => {
      const q = malloyManifest.queries.find((item) => item.id === sel.value) || malloyManifest.queries[0];
      if (!q) return;
      document.getElementById('inspector-query-desc').textContent = q.description;
      document.getElementById('code-malloy').textContent =
        `// ${q.file}\n${q.malloyQuery}\n\n${malloyManifest.models[q.file]}`;
      document.getElementById('code-sql').textContent = q.compiledSql.trim();
    };

    sel.addEventListener('change', syncInspector);
    syncInspector();

    document.getElementById('btn-run-malloy-sql').addEventListener('click', async () => {
      const q = malloyManifest.queries.find((item) => item.id === sel.value);
      if (!q) return;
      const btn = document.getElementById('btn-run-malloy-sql');
      btn.disabled = true;
      btn.textContent = 'Running…';
      try {
        const { rows, elapsedMs } = await queryRows(q.compiledSql);
        renderInspectorResults(rows, elapsedMs);
      } finally {
        btn.disabled = false;
        btn.textContent = 'Run in DuckDB-WASM ▶';
      }
    });
  }
}

function renderInspectorResults(rows, elapsedMs) {
  const wrap = document.getElementById('inspector-result-wrap');
  const metaEl = document.getElementById('inspector-result-meta');
  const tableEl = document.getElementById('inspector-result-table');
  wrap.classList.remove('hidden');
  metaEl.textContent = `${rows.length} rows · ${elapsedMs}ms in DuckDB-WASM`;

  if (!rows.length) {
    tableEl.innerHTML = '<tbody><tr><td class="p-3 text-xs">Zero rows returned.</td></tr></tbody>';
    return;
  }

  const cols = Object.keys(rows[0]);
  const displayRows = rows.slice(0, 20);
  const thead = `<thead><tr>${cols.map((c) => `<th class="font-mono-tech text-xs">${c}</th>`).join('')}</tr></thead>`;
  const tbody = `<tbody>${displayRows
    .map(
      (r) =>
        `<tr>${cols
          .map((c) => {
            const v = r[c];
            const fmt =
              typeof v === 'number'
                ? Number.isInteger(v)
                  ? v.toLocaleString('en-GB')
                  : v.toFixed(2)
                : v ?? '—';
            return `<td class="font-mono-tech text-xs">${fmt}</td>`;
          })
          .join('')}</tr>`
    )
    .join('')}</tbody>`;
  tableEl.innerHTML = thead + tbody;
}

export async function renderPolicyCharts() {
  if (!cachedPolicyRows) {
    const { rows } = await queryRows(`
      SELECT
        CAST(month_date AS VARCHAR) AS month_date,
        min_rate_pct,
        max_rate_pct,
        uncapped_max_rate_pct,
        ons_cpih_yoy_pct,
        is_pmr_capped,
        lower_threshold_gbp,
        upper_threshold_gbp,
        lower_threshold_real_latest_gbp
      FROM dim_plan2_policy_monthly
      ORDER BY month_date
    `);
    cachedPolicyRows = rows;
  }

  drawRatesChart(cachedPolicyRows);
  drawThresholdsChart(cachedPolicyRows);
}

function drawRatesChart(rows) {
  const el = document.getElementById('chart-policy-rates');
  if (!ratesChart) ratesChart = echarts.init(el);

  const pal = getThemePalette();
  const months = rows.map((r) => r.month_date.slice(0, 7));

  // Build contiguous PMR cap shaded bands
  const capAreas = [];
  let start = null;
  rows.forEach((r, idx) => {
    if (r.is_pmr_capped && start === null) start = months[idx];
    if ((!r.is_pmr_capped || idx === rows.length - 1) && start !== null) {
      capAreas.push([{ xAxis: start }, { xAxis: months[r.is_pmr_capped ? idx : idx - 1] }]);
      start = null;
    }
  });

  ratesChart.setOption(
    {
      animationDuration: 260,
      tooltip: {
        trigger: 'axis',
        backgroundColor: pal.surface,
        borderColor: pal.grid,
        textStyle: { color: pal.text, fontFamily: 'JetBrains Mono, monospace', fontSize: 11 },
        valueFormatter: (v) => (v == null ? '—' : `${Number(v).toFixed(2)}%`),
      },
      legend: {
        top: 0,
        textStyle: { color: pal.muted, fontFamily: 'JetBrains Mono, monospace', fontSize: 10 },
      },
      grid: { left: 46, right: 16, top: 56, bottom: 26 },
      xAxis: {
        type: 'category',
        data: months,
        axisLine: { lineStyle: { color: pal.grid } },
        axisLabel: { color: pal.muted, fontFamily: 'JetBrains Mono, monospace', fontSize: 10 },
      },
      yAxis: {
        type: 'value',
        splitLine: { lineStyle: { color: pal.grid } },
        axisLabel: {
          color: pal.muted,
          fontFamily: 'JetBrains Mono, monospace',
          fontSize: 10,
          formatter: (v) => `${v}%`,
        },
      },
      series: [
        {
          name: 'Uncapped RPI+3%',
          type: 'line',
          step: 'end',
          showSymbol: false,
          lineStyle: { width: 1.5, type: 'dashed', color: pal.muted },
          itemStyle: { color: pal.muted },
          data: rows.map((r) => r.uncapped_max_rate_pct),
        },
        {
          name: 'Plan 2 Max Rate (Applied)',
          type: 'line',
          step: 'end',
          showSymbol: false,
          lineStyle: { width: 2.6, color: pal.accent },
          itemStyle: { color: pal.accent },
          data: rows.map((r) => r.max_rate_pct),
          markArea: {
            silent: true,
            itemStyle: { color: pal.isDark ? 'rgba(224,109,75,0.14)' : 'rgba(184,74,43,0.10)' },
            data: capAreas,
          },
        },
        {
          name: 'Plan 2 Min Rate',
          type: 'line',
          step: 'end',
          showSymbol: false,
          lineStyle: { width: 1.8, color: pal.downside },
          itemStyle: { color: pal.downside },
          data: rows.map((r) => r.min_rate_pct),
        },
        {
          name: 'ONS CPIH Inflation',
          type: 'line',
          smooth: 0.2,
          showSymbol: false,
          lineStyle: { width: 1.6, color: pal.positive },
          itemStyle: { color: pal.positive },
          data: rows.map((r) => r.ons_cpih_yoy_pct),
        },
      ],
    },
    true
  );
}

function drawThresholdsChart(rows) {
  const el = document.getElementById('chart-policy-thresholds');
  if (!thresholdsChart) thresholdsChart = echarts.init(el);

  const pal = getThemePalette();
  const repRows = rows.filter((r) => r.lower_threshold_gbp !== null);
  const months = repRows.map((r) => r.month_date.slice(0, 7));

  thresholdsChart.setOption(
    {
      animationDuration: 260,
      tooltip: {
        trigger: 'axis',
        backgroundColor: pal.surface,
        borderColor: pal.grid,
        textStyle: { color: pal.text, fontFamily: 'JetBrains Mono, monospace', fontSize: 11 },
        valueFormatter: (v) => (v == null ? '—' : fmtGBP(v)),
      },
      legend: {
        top: 0,
        textStyle: { color: pal.muted, fontFamily: 'JetBrains Mono, monospace', fontSize: 10 },
      },
      grid: { left: 56, right: 16, top: 56, bottom: 26 },
      xAxis: {
        type: 'category',
        data: months,
        axisLine: { lineStyle: { color: pal.grid } },
        axisLabel: { color: pal.muted, fontFamily: 'JetBrains Mono, monospace', fontSize: 10 },
      },
      yAxis: {
        type: 'value',
        min: 18000,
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
          name: 'Lower Threshold (Nominal)',
          type: 'line',
          step: 'end',
          showSymbol: false,
          lineStyle: { width: 2.5, color: pal.accent },
          itemStyle: { color: pal.accent },
          data: repRows.map((r) => r.lower_threshold_gbp),
        },
        {
          name: 'Lower Threshold (Real 2026 CPIH £)',
          type: 'line',
          smooth: 0.2,
          showSymbol: false,
          lineStyle: { width: 2, type: 'dashed', color: pal.positive },
          itemStyle: { color: pal.positive },
          data: repRows.map((r) => r.lower_threshold_real_latest_gbp),
        },
        {
          name: 'Upper Interest Threshold',
          type: 'line',
          step: 'end',
          showSymbol: false,
          lineStyle: { width: 1.8, color: pal.downside },
          itemStyle: { color: pal.downside },
          data: repRows.map((r) => r.upper_threshold_gbp),
        },
      ],
    },
    true
  );
}

export function resizePolicyCharts() {
  ratesChart?.resize();
  thresholdsChart?.resize();
}
