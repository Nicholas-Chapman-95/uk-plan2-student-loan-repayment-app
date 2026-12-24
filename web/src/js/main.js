/**
 * Entrypoint for UK Plan 2 Student Loan Repayment Estimator.
 */

import '../styles/main.css';
import {
  dataUrl,
  findBreakevenMonthlyOverpay,
  initDuckDB,
  isDuckDBReady,
  runThreeBracketProjection,
} from './duckdb-client.js';
import { DEFAULT_STATE, fmtGBP, policyReadableLabel } from './state.js';
import { renderThreeBrackets, resizeChart } from './views/calculator.js';

let state = structuredClone(DEFAULT_STATE);
let pipelineMeta = null;
let lastScenarios = null;
let lastBreakevens = null;
let debounceTimer = null;
let runId = 0;

function showEngineError(show) {
  document.getElementById('engine-error')?.classList.toggle('hidden', !show);
}

function updateInputHints() {
  const grad = Math.min(2027, Math.max(2014, Math.round(Number(state.graduationYear) || 2020)));
  const writeOff = grad + 31;
  document.getElementById('hint-writeoff').textContent = `Debt wiped: Apr ${writeOff}`;

  const lower = pipelineMeta?.active_policy?.lower_threshold_gbp ?? 29385;
  const monthlyThresh = Math.floor(lower / 12);
  const monthlyPay = Math.max(0, Number(state.salary) || 0) / 12;
  const paye = Math.floor(0.09 * Math.max(0, monthlyPay - monthlyThresh));
  document.getElementById('hint-paye').textContent = `Today's 9% PAYE: ${fmtGBP(paye)}/mo`;

  if (pipelineMeta?.ons_window_20y) {
    const w = pipelineMeta.ons_window_20y;
    const polLabel = policyReadableLabel(state.thresholdPolicy);
    document.getElementById('assumptions-summary').textContent =
      `Thresholds: ${polLabel} · 20-year ONS scenarios (${w.start.slice(0, 4)}–${w.end.slice(0, 4)})`;
  }
}

function syncToggleGroup(selector, dataKey, currentVal) {
  document.querySelectorAll(selector).forEach((btn) => {
    const isActive = btn.dataset[dataKey] === currentVal;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-pressed', String(isActive));
  });
}

function syncInputs() {
  document.getElementById('input-balance').value = String(state.balance);
  document.getElementById('input-grad-year').value = String(state.graduationYear);
  document.getElementById('input-salary').value = String(state.salary);
  const paidInput = document.getElementById('input-paid-so-far');
  if (paidInput) paidInput.value = state.paidSoFar > 0 ? String(state.paidSoFar) : '';
  const lumpInput = document.getElementById('input-lump-sum');
  if (lumpInput) lumpInput.value = state.lumpSum > 0 ? String(state.lumpSum) : '';
  const monthlyInput = document.getElementById('input-monthly-overpay');
  if (monthlyInput) monthlyInput.value = state.monthlyOverpay > 0 ? String(state.monthlyOverpay) : '';

  for (const key of ['worst', 'base', 'best']) {
    const br = state.brackets[key];
    document.getElementById(`${key}-sal`).value = String(br.salaryGrowth);
    document.getElementById(`${key}-rpi`).value = String(br.futureRpi);
    document.getElementById(`${key}-cpih`).value = String(br.futureCpih);
  }

  syncToggleGroup('[data-policy]', 'policy', state.thresholdPolicy);
  syncToggleGroup('[data-metric]', 'metric', state.metric);
  syncToggleGroup('[data-basis]', 'basis', state.basis);
  syncToggleGroup('[data-op-metric]', 'opMetric', state.overpayChartMetric);
  updateInputHints();
}

function scheduleRun() {
  updateInputHints();
  clearTimeout(debounceTimer);
  debounceTimer = setTimeout(runLive, 120);
}

function computeBreakevens(scenarios) {
  const trapKeys = ['worst', 'base', 'best'].filter((k) => {
    const rows = scenarios?.[k];
    if (!rows || !rows.length) return false;
    const last = rows[rows.length - 1];
    const baseWiped = Boolean(last.is_write_off_month && last.base_written_off_amount > 0.01);
    return (
      baseWiped &&
      (last.base_cum_repaid_real > state.balance + 100 ||
        last.base_cum_repaid_nominal > state.balance + 100)
    );
  });
  return findBreakevenMonthlyOverpay(state, scenarios, trapKeys);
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
    lastBreakevens = computeBreakevens(lastScenarios);
    renderThreeBrackets(state, lastScenarios, pipelineMeta, lastBreakevens);
  } catch (err) {
    console.error('Plan 2 live recalculation failed:', err);
    showEngineError(true);
  }
}

function renderFooterSources(meta) {
  const list = document.getElementById('footer-sources-list');
  if (!list || !meta?.sources) return;
  list.innerHTML = Object.values(meta.sources)
    .map((src) => {
      const updated = (src.source_updated_at || '').slice(0, 10);
      return `<li><strong class="text-[var(--text-primary)]">${src.publisher}:</strong> <a href="${src.url}" target="_blank" rel="noreferrer" class="underline decoration-[var(--wire)] hover:text-[var(--accent-brand)]">${src.description}</a>${updated ? ` <span>(${updated})</span>` : ''}</li>`;
    })
    .join('');
}

function bindEvents() {
  const themeBtn = document.getElementById('theme-toggle');
  const syncTheme = () => {
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    themeBtn.textContent = isDark ? 'Light' : 'Dark';
    themeBtn.setAttribute('aria-label', isDark ? 'Switch to light theme' : 'Switch to dark theme');
  };
  syncTheme();
  themeBtn.addEventListener('click', () => {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    document.documentElement.classList.toggle('dark', next === 'dark');
    localStorage.setItem('nc-theme', next);
    syncTheme();
    if (lastScenarios) renderThreeBrackets(state, lastScenarios, pipelineMeta, lastBreakevens);
  });

  // Balance, salary, and voluntary overpayment inputs
  const numericInputs = [
    ['input-balance', 'balance'],
    ['input-salary', 'salary'],
    ['input-lump-sum', 'lumpSum'],
    ['input-monthly-overpay', 'monthlyOverpay'],
  ];
  for (const [id, key] of numericInputs) {
    document.getElementById(id)?.addEventListener('input', (e) => {
      const raw = e.target.value.trim();
      const val = raw === '' ? 0 : Number(raw);
      if (Number.isFinite(val)) {
        state[key] = Math.max(0, val);
        scheduleRun();
      }
    });
  }

  // Guard graduation year during typing (only commit valid Plan 2 graduation years 2014..2027)
  document.getElementById('input-grad-year')?.addEventListener('input', (e) => {
    const val = Math.round(Number(e.target.value));
    if (Number.isFinite(val) && val >= 2014 && val <= 2027) {
      state.graduationYear = val;
      scheduleRun();
    }
  });

  // Delegated click handler for dynamic quick-test presets & reset inside bottom section
  document.getElementById('overpay-presets')?.addEventListener('click', (e) => {
    const clearBtn = e.target.closest('[data-clear-overpay]');
    if (clearBtn) {
      state.lumpSum = 0;
      state.monthlyOverpay = 0;
      syncInputs();
      scheduleRun();
      return;
    }
    const btn = e.target.closest('[data-overpay-preset]');
    if (!btn) return;
    const [lump, monthly] = btn.dataset.overpayPreset.split(',').map(Number);
    state.lumpSum = Number.isFinite(lump) ? lump : 0;
    state.monthlyOverpay = Number.isFinite(monthly) ? monthly : 0;
    syncInputs();
    scheduleRun();
  });

  // Delegated click handler for "Try +£X/mo" break-even buttons
  document.getElementById('overpay-breakeven')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-try-monthly]');
    if (!btn) return;
    const val = Number(btn.dataset.tryMonthly);
    if (Number.isFinite(val) && val > 0) {
      state.monthlyOverpay = val;
      syncInputs();
      scheduleRun();
    }
  });

  // Optional paid-so-far updates cards & chart immediately without re-querying DuckDB
  document.getElementById('input-paid-so-far')?.addEventListener('input', (e) => {
    const val = Number(e.target.value);
    state.paidSoFar = Number.isFinite(val) && val > 0 ? val : 0;
    if (lastScenarios) renderThreeBrackets(state, lastScenarios, pipelineMeta, lastBreakevens);
  });

  // Shared government threshold policy toggle
  document.querySelectorAll('[data-policy]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.thresholdPolicy = btn.dataset.policy;
      syncInputs();
      scheduleRun();
    });
  });

  // Scenario assumption overrides inside collapsed drawer
  for (const key of ['worst', 'base', 'best']) {
    for (const [suffix, field] of [
      ['sal', 'salaryGrowth'],
      ['rpi', 'futureRpi'],
      ['cpih', 'futureCpih'],
    ]) {
      document.getElementById(`${key}-${suffix}`)?.addEventListener('input', (e) => {
        const val = Number(e.target.value);
        if (Number.isFinite(val)) {
          state.brackets[key][field] = val;
          scheduleRun();
        }
      });
    }
  }

  document.getElementById('btn-reset-ons')?.addEventListener('click', () => {
    if (pipelineMeta?.default_brackets) {
      state.brackets = structuredClone(pipelineMeta.default_brackets);
      state.thresholdPolicy = pipelineMeta.default_threshold_policy || 'frozen_to_2030';
      syncInputs();
      scheduleRun();
    }
  });

  document.querySelectorAll('[data-metric]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.metric = btn.dataset.metric;
      syncInputs();
      if (lastScenarios) renderThreeBrackets(state, lastScenarios, pipelineMeta, lastBreakevens);
    });
  });

  document.querySelectorAll('[data-basis]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.basis = btn.dataset.basis;
      syncInputs();
      if (lastScenarios) renderThreeBrackets(state, lastScenarios, pipelineMeta, lastBreakevens);
    });
  });

  document.querySelectorAll('[data-op-metric]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.overpayChartMetric = btn.dataset.opMetric;
      syncInputs();
      if (lastScenarios) renderThreeBrackets(state, lastScenarios, pipelineMeta, lastBreakevens);
    });
  });

  // Clicking any of the 3 native-button overpayment cards selects it for the 2-line chart below
  document.getElementById('overpay-cards')?.addEventListener('click', (e) => {
    const card = e.target.closest('[data-op-card]');
    if (!card) return;
    state.overpayChartRegime = card.dataset.opCard;
    if (lastScenarios) renderThreeBrackets(state, lastScenarios, pipelineMeta, lastBreakevens);
  });

  window.addEventListener('resize', resizeChart);
}

async function bootstrap() {
  bindEvents();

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

  syncInputs();
  renderFooterSources(pipelineMeta);

  lastScenarios = snap.scenarios;
  lastBreakevens = computeBreakevens(lastScenarios);
  renderThreeBrackets(state, lastScenarios, pipelineMeta, lastBreakevens);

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
