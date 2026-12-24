/**
 * Entrypoint for UK Plan 2 Student Loan Repayment Lab.
 * Strategy:
 *   1. Instant first paint (<100ms) from build-time default_snapshot.json & pipeline_meta.json.
 *   2. Silently initialize DuckDB-WASM Web Worker in background.
 *   3. Once warm, every slider/toggle runs live against the exact dbt DuckDB SQL macro & Parquet marts.
 */

import '../styles/main.css';
import {
  computeBreakEvenIsaReturn,
  dataUrl,
  initDuckDB,
  isDuckDBReady,
  runThreeScenarioSimulation,
} from './duckdb-client.js';
import {
  deriveScenarios,
  encodeStateToHash,
  fmtGBP,
  fmtPct,
  loadStateFromHash,
  PRESETS,
} from './state.js';
import { renderCalculatorView, resizeCalculatorCharts } from './views/calculator.js';
import { renderCohortExplorer, resizeCohortCharts } from './views/cohorts.js';
import {
  renderPolicyCharts,
  renderStaticPipelineMetadata,
  resizePolicyCharts,
} from './views/policy.js';

let state = loadStateFromHash();
let pipelineMeta = null;
let malloyManifest = null;
let lastSimResult = null;
let lastBreakEven = null;
let simDebounceTimer = null;
let runCounter = 0;

function updateDuckStatus(kind, text) {
  const dot = document.getElementById('duckdb-status-dot');
  const label = document.getElementById('duckdb-status-text');
  if (dot) {
    dot.classList.remove('ready', 'error');
    if (kind === 'ready') dot.classList.add('ready');
    if (kind === 'error') dot.classList.add('error');
  }
  if (label) label.textContent = text;
}

function syncInputsFromState() {
  const bindings = [
    ['input-balance', 'val-balance', state.balance, (v) => fmtGBP(v)],
    ['input-salary', 'val-salary', state.salary, (v) => fmtGBP(v)],
    ['input-rep-year', 'val-rep-year', state.repaymentStartYear, (v) => `Apr ${v}`],
    ['input-lump-sum', 'val-lump-sum', state.lumpSum, (v) => fmtGBP(v)],
    ['input-monthly-overpay', 'val-monthly-overpay', state.monthlyOverpay, (v) => `${fmtGBP(v)}/mo`],
    ['input-isa-return', 'val-isa-return', state.isaReturn, (v) => fmtPct(v, 1)],
    ['input-sal-growth', 'val-sal-growth', state.salaryGrowth, (v) => fmtPct(v, 1)],
    ['input-rpi', 'val-rpi', state.futureRpi, (v) => fmtPct(v, 2)],
    ['input-cpih', 'val-cpih', state.futureCpih, (v) => fmtPct(v, 2)],
    ['input-thresh-growth', 'val-thresh-growth', state.thresholdGrowth, (v) => fmtPct(v, 1)],
    ['input-spread-sal', 'val-spread-sal', state.spreadSalary, (v) => `±${Number(v).toFixed(1)}%`],
  ];

  for (const [inputId, labelId, value, formatter] of bindings) {
    const inp = document.getElementById(inputId);
    const lbl = document.getElementById(labelId);
    if (inp) inp.value = String(value);
    if (lbl) lbl.textContent = formatter(value);
  }

  const woEl = document.getElementById('val-writeoff-date');
  if (woEl) woEl.textContent = `Write-off: Apr ${Number(state.repaymentStartYear) + 30}`;

  document.querySelectorAll('[data-basis]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.basis === state.basis);
  });
  document.querySelectorAll('[data-policy]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.policy === state.thresholdPolicy);
  });
  document.querySelectorAll('[data-chart-mode]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.chartMode === state.chartMode);
  });
  const scToggle = document.getElementById('toggle-scenarios');
  if (scToggle) scToggle.checked = state.showThreeScenarios;
  const baseToggle = document.getElementById('toggle-baseline');
  if (baseToggle) baseToggle.checked = state.showBaseline;
}

function scheduleLiveSimulation() {
  window.history.replaceState(null, '', encodeStateToHash(state));
  clearTimeout(simDebounceTimer);
  simDebounceTimer = setTimeout(runLiveSimulation, 45);
}

async function runLiveSimulation() {
  if (!pipelineMeta) return;
  const myRun = ++runCounter;
  const scenarios = deriveScenarios(state);

  if (!isDuckDBReady()) {
    // Still warming — wait for init to resolve then re-run latest state
    await initDuckDB(updateDuckStatus);
    if (myRun !== runCounter) return;
  }

  const res = await runThreeScenarioSimulation(state, scenarios, pipelineMeta.active_policy);
  if (myRun !== runCounter) return;
  lastSimResult = res;
  lastBreakEven = computeBreakEvenIsaReturn(res.scenarios.base, state);

  document.getElementById('query-time-badge').textContent = `DuckDB-WASM · ${res.elapsedMs}ms`;
  renderCalculatorView(state, scenarios, lastSimResult, lastBreakEven, pipelineMeta);

  if (state.activeTab === 'cohorts') {
    renderCohortExplorer(state, malloyManifest).catch(console.error);
  }
}

function switchTab(tabId) {
  state.activeTab = tabId;
  document.querySelectorAll('[data-tab]').forEach((btn) => {
    const active = btn.dataset.tab === tabId;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  ['calculator', 'cohorts', 'policy'].forEach((id) => {
    document.getElementById(`panel-${id}`)?.classList.toggle('hidden', id !== tabId);
  });

  if (tabId === 'calculator') {
    setTimeout(resizeCalculatorCharts, 20);
  } else if (tabId === 'cohorts') {
    renderCohortExplorer(state, malloyManifest)
      .then(() => setTimeout(resizeCohortCharts, 20))
      .catch(console.error);
  } else if (tabId === 'policy') {
    renderPolicyCharts()
      .then(() => setTimeout(resizePolicyCharts, 20))
      .catch(console.error);
  }
}

function bindEvents() {
  // Theme toggle (synced with nick-chapman.co.uk nc-theme key)
  const themeBtn = document.getElementById('theme-toggle');
  const syncThemeLabel = () => {
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    themeBtn.textContent = isDark ? 'Light' : 'Dark';
  };
  syncThemeLabel();
  themeBtn.addEventListener('click', () => {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    document.documentElement.classList.toggle('dark', next === 'dark');
    localStorage.setItem('nc-theme', next);
    syncThemeLabel();
    if (lastSimResult) {
      renderCalculatorView(state, deriveScenarios(state), lastSimResult, lastBreakEven, pipelineMeta);
    }
    if (state.activeTab === 'cohorts') renderCohortExplorer(state, malloyManifest).catch(console.error);
    if (state.activeTab === 'policy') renderPolicyCharts().catch(console.error);
  });

  // Tabs
  document.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  // Sliders
  const sliderMap = [
    ['input-balance', 'balance'],
    ['input-salary', 'salary'],
    ['input-rep-year', 'repaymentStartYear'],
    ['input-lump-sum', 'lumpSum'],
    ['input-monthly-overpay', 'monthlyOverpay'],
    ['input-isa-return', 'isaReturn'],
    ['input-sal-growth', 'salaryGrowth'],
    ['input-rpi', 'futureRpi'],
    ['input-cpih', 'futureCpih'],
    ['input-thresh-growth', 'thresholdGrowth'],
    ['input-spread-sal', 'spreadSalary'],
  ];
  for (const [elId, stateKey] of sliderMap) {
    document.getElementById(elId)?.addEventListener('input', (e) => {
      state[stateKey] = Number(e.target.value);
      syncInputsFromState();
      scheduleLiveSimulation();
    });
  }

  // Presets
  document.querySelectorAll('[data-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const preset = PRESETS[btn.dataset.preset];
      if (!preset) return;
      state = { ...state, ...preset };
      syncInputsFromState();
      scheduleLiveSimulation();
    });
  });

  // Segmented toggles
  document.querySelectorAll('[data-basis]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.basis = btn.dataset.basis;
      syncInputsFromState();
      window.history.replaceState(null, '', encodeStateToHash(state));
      if (lastSimResult) {
        renderCalculatorView(state, deriveScenarios(state), lastSimResult, lastBreakEven, pipelineMeta);
      }
    });
  });

  document.querySelectorAll('[data-policy]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.thresholdPolicy = btn.dataset.policy;
      syncInputsFromState();
      scheduleLiveSimulation();
    });
  });

  document.querySelectorAll('[data-chart-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.chartMode = btn.dataset.chartMode;
      syncInputsFromState();
      if (lastSimResult) {
        renderCalculatorView(state, deriveScenarios(state), lastSimResult, lastBreakEven, pipelineMeta);
      }
    });
  });

  document.getElementById('toggle-scenarios')?.addEventListener('change', (e) => {
    state.showThreeScenarios = e.target.checked;
    if (lastSimResult) {
      renderCalculatorView(state, deriveScenarios(state), lastSimResult, lastBreakEven, pipelineMeta);
    }
  });

  document.getElementById('toggle-baseline')?.addEventListener('change', (e) => {
    state.showBaseline = e.target.checked;
    if (lastSimResult) {
      renderCalculatorView(state, deriveScenarios(state), lastSimResult, lastBreakEven, pipelineMeta);
    }
  });

  // Copy link button
  document.getElementById('btn-copy-link')?.addEventListener('click', async () => {
    const url = `${window.location.origin}${window.location.pathname}${encodeStateToHash(state)}`;
    await navigator.clipboard.writeText(url);
    const btn = document.getElementById('btn-copy-link');
    btn.textContent = 'Copied ✓';
    setTimeout(() => (btn.textContent = 'Copy Scenario Link'), 1800);
  });

  // Cohort Explorer live filters
  ['cohort-metric', 'cohort-strategy', 'cohort-policy', 'cohort-growth', 'cohort-year'].forEach((id) => {
    document.getElementById(id)?.addEventListener('change', () => {
      renderCohortExplorer(state, malloyManifest).catch(console.error);
    });
  });

  window.addEventListener('resize', () => {
    resizeCalculatorCharts();
    resizeCohortCharts();
    resizePolicyCharts();
  });
}

async function bootstrap() {
  syncInputsFromState();
  bindEvents();

  // 1. Load tiny static metadata + default snapshot + Malloy manifest for instant <100ms paint
  const [meta, defaultSnap, manifest] = await Promise.all([
    fetch(dataUrl('pipeline_meta.json')).then((r) => r.json()),
    fetch(dataUrl('default_snapshot.json')).then((r) => r.json()),
    fetch(dataUrl('malloy_manifest.json')).then((r) => r.json()),
  ]);

  pipelineMeta = meta;
  malloyManifest = manifest;

  const freshness = (meta.exported_at_utc || '').slice(0, 10);
  document.getElementById('data-freshness-chip').textContent = `GOV.UK + ONS · ${freshness}`;
  renderStaticPipelineMetadata(pipelineMeta, malloyManifest);

  // Instant initial paint using pre-computed snapshot
  lastSimResult = { scenarios: defaultSnap.scenarios, elapsedMs: 0 };
  lastBreakEven = computeBreakEvenIsaReturn(defaultSnap.scenarios.base, state);
  renderCalculatorView(state, deriveScenarios(state), lastSimResult, lastBreakEven, pipelineMeta);

  // 2. Warm DuckDB-WASM in background Web Worker, then run live query (including hash params & break-even)
  try {
    await initDuckDB(updateDuckStatus);
    await runLiveSimulation();
  } catch (err) {
    console.error('DuckDB-WASM init failed:', err);
  }
}

bootstrap().catch(console.error);
