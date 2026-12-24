/**
 * Entrypoint for UK Plan 2 Student Loan Repayment Estimator.
 * Bootstraps instant snapshot paint, wires UI modules, and hydrates DuckDB-WASM live queries.
 */

import '../styles/main.css';
import { findBreakevenMonthlyOverpay } from './engine/breakeven-solver.js';
import {
  dataUrl,
  initDuckDB,
  isDuckDBReady,
  runThreeBracketProjection,
} from './engine/duckdb-client.js';
import { DEFAULT_STATE } from './state.js';
import { initSiteAnalytics } from './ui/analytics.js';
import { bindThemeToggle, renderFooterSources, showEngineError } from './ui/chrome.js';
import { bindCalculatorControls, syncInputs, updateInputHints } from './ui/controls.js';
import { renderThreeBrackets, resizeChart } from './views/calculator.js';

const state = structuredClone(DEFAULT_STATE);
let pipelineMeta = null;
let lastScenarios = null;
let lastBreakevens = null;
let debounceTimer = null;
let runId = 0;

function rerender() {
  if (lastScenarios) {
    renderThreeBrackets(state, lastScenarios, pipelineMeta, lastBreakevens);
  }
}

function scheduleRun() {
  updateInputHints(state, pipelineMeta);
  clearTimeout(debounceTimer);
  debounceTimer = setTimeout(runLive, 120);
}

async function runLive() {
  if (!pipelineMeta) return;
  const myRun = ++runId;
  try {
    if (!isDuckDBReady()) {
      await initDuckDB();
      if (myRun !== runId) return;
    }
    const { scenarios } = await runThreeBracketProjection(state, pipelineMeta.active_policy);
    if (myRun !== runId) return;
    showEngineError(false);
    lastScenarios = scenarios;
    lastBreakevens = findBreakevenMonthlyOverpay(state, lastScenarios);
    rerender();
  } catch (err) {
    console.error('Plan 2 live recalculation failed:', err);
    showEngineError(true);
  }
}

async function bootstrap() {
  initSiteAnalytics();
  bindThemeToggle(rerender);
  bindCalculatorControls({
    state,
    getMeta: () => pipelineMeta,
    onRecompute: scheduleRun,
    onRerender: rerender,
    onResize: resizeChart,
  });

  const [meta, snap] = await Promise.all([
    fetch(dataUrl('pipeline_meta.json')).then((r) => r.json()),
    fetch(dataUrl('default_snapshot.json')).then((r) => r.json()),
  ]);

  pipelineMeta = meta;
  if (meta?.default_brackets) {
    state.brackets = structuredClone(meta.default_brackets);
  }
  if (snap?.inputs) {
    state.balance = snap.inputs.balance;
    state.graduationYear = snap.inputs.graduationYear;
    state.salary = snap.inputs.salary;
  }

  syncInputs(state, pipelineMeta);
  renderFooterSources(pipelineMeta);

  lastScenarios = snap.scenarios;
  lastBreakevens = findBreakevenMonthlyOverpay(state, lastScenarios);
  rerender();

  try {
    await initDuckDB();
    await runLive();
  } catch (err) {
    console.error('DuckDB-WASM init failed:', err);
    showEngineError(true);
  }
}

bootstrap().catch((err) => {
  console.error(err);
  showEngineError(true);
});
