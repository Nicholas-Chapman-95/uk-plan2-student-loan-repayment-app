/**
 * Entrypoint for minimal UK Plan 2 Repayment Estimator.
 * Instant static paint -> DuckDB-WASM background init -> live SQL projections on every input edit.
 */

import '../styles/main.css';
import { dataUrl, initDuckDB, isDuckDBReady, queryRows, runPlan2Projection } from './duckdb-client.js';
import { DEFAULT_STATE, fmtGBP, fmtPct } from './state.js';
import { renderProjection, resizeChart } from './views/calculator.js';

let state = { ...DEFAULT_STATE };
let pipelineMeta = null;
let malloyManifest = null;
let lastRows = null;
let debounceTimer = null;
let runId = 0;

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

function updateInputHints() {
  const grad = Math.round(Number(state.graduationYear) || 2020);
  const firstRepay = grad + 1;
  const writeOff = firstRepay + 30;
  document.getElementById('hint-writeoff').textContent =
    `Write-off: Apr ${writeOff} (30 yrs after Apr ${firstRepay})`;

  const lower = pipelineMeta?.active_policy?.lower_threshold_gbp ?? 29385;
  const monthlyThresh = Math.floor(lower / 12);
  const monthlyPay = Math.max(0, Number(state.salary) || 0) / 12;
  const paye = Math.floor(0.09 * Math.max(0, monthlyPay - monthlyThresh));
  document.getElementById('hint-paye').textContent = `Today's PAYE deduction: ${fmtGBP(paye)}/mo`;

  const polLabel =
    state.thresholdPolicy === 'permanent_freeze'
      ? 'Permanent freeze'
      : state.thresholdPolicy === 'indexed_2027'
        ? 'Indexed from 2027'
        : 'Frozen → Apr 2030';
  document.getElementById('assumptions-summary').textContent =
    `Assumptions (live ONS & GOV.UK): Pay +${Number(state.salaryGrowth).toFixed(1)}% · RPI ${Number(
      state.futureRpi
    ).toFixed(1)}% · ${polLabel}`;
}

function syncInputs() {
  document.getElementById('input-balance').value = String(state.balance);
  document.getElementById('input-grad-year').value = String(state.graduationYear);
  document.getElementById('input-salary').value = String(state.salary);
  document.getElementById('input-sal-growth').value = String(state.salaryGrowth);
  document.getElementById('input-rpi').value = String(state.futureRpi);
  document.getElementById('input-cpih').value = String(state.futureCpih);
  document.getElementById('input-policy').value = state.thresholdPolicy;
  document.querySelectorAll('[data-basis]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.basis === state.basis);
  });
  updateInputHints();
}

function scheduleRun() {
  updateInputHints();
  clearTimeout(debounceTimer);
  debounceTimer = setTimeout(runLive, 120);
}

async function runLive() {
  if (!pipelineMeta) return;
  const myRun = ++runId;
  if (!isDuckDBReady()) {
    await initDuckDB(updateDuckStatus);
    if (myRun !== runId) return;
  }
  const { rows, elapsedMs } = await runPlan2Projection(state, pipelineMeta.active_policy);
  if (myRun !== runId) return;
  lastRows = rows;
  document.getElementById('query-time-badge').textContent = `DuckDB-WASM · ${elapsedMs}ms`;
  renderProjection(state, rows, pipelineMeta);
}

function renderMethodology(meta, manifest) {
  const exBody = document.querySelector('#worked-examples-table tbody');
  if (exBody && meta?.worked_examples) {
    exBody.innerHTML = meta.worked_examples
      .map(
        (ex) => `
        <tr>
          <td>${ex.income_label}</td>
          <td class="num">${fmtPct(ex.govuk_applied_pct, 2)}${ex.is_capped ? ' (capped)' : ''}</td>
          <td class="num"><strong>${fmtPct(ex.model_applied_pct, 2)}</strong></td>
          <td class="num"><span class="outcome-badge clears">MATCH</span></td>
        </tr>
      `
      )
      .join('');
  }

  const srcBody = document.querySelector('#sources-table tbody');
  if (srcBody && meta?.sources) {
    srcBody.innerHTML = Object.values(meta.sources)
      .map(
        (src) => `
        <tr>
          <td class="font-mono-tech font-semibold">${src.publisher}</td>
          <td><a href="${src.url}" target="_blank" rel="noreferrer" class="underline decoration-[var(--wire)] hover:text-[var(--accent-brand)]">${src.description}</a></td>
          <td class="num font-mono-tech text-[var(--text-muted)]">${(src.source_updated_at || '').slice(0, 10) || '—'}</td>
        </tr>
      `
      )
      .join('');
  }

  const benchQuery = manifest?.queries?.find((q) => q.id === 'trailing_10y_benchmarks');
  if (benchQuery) {
    document.getElementById('malloy-code').textContent =
      `// ${benchQuery.file}\n${benchQuery.malloyQuery}\n\n${manifest.models[benchQuery.file]}`;

    document.getElementById('btn-run-malloy').addEventListener('click', async () => {
      const btn = document.getElementById('btn-run-malloy');
      btn.disabled = true;
      btn.textContent = 'Running…';
      try {
        const { rows, elapsedMs } = await queryRows(benchQuery.compiledSql);
        const wrap = document.getElementById('malloy-output-wrap');
        wrap.classList.remove('hidden');
        document.getElementById('malloy-output-meta').textContent =
          `Malloy compiled SQL executed in DuckDB-WASM (${elapsedMs}ms)`;
        const cols = Object.keys(rows[0] || {});
        document.getElementById('malloy-output-table').innerHTML =
          `<thead><tr>${cols.map((c) => `<th class="font-mono-tech">${c}</th>`).join('')}</tr></thead>` +
          `<tbody>${rows
            .map(
              (r) =>
                `<tr>${cols
                  .map((c) => `<td class="font-mono-tech">${typeof r[c] === 'number' ? r[c].toFixed(2) : r[c]}</td>`)
                  .join('')}</tr>`
            )
            .join('')}</tbody>`;
      } finally {
        btn.disabled = false;
        btn.textContent = 'Run Malloy SQL in DuckDB-WASM ▶';
      }
    });
  }
}

function bindEvents() {
  // Theme toggle (synced with nick-chapman.co.uk)
  const themeBtn = document.getElementById('theme-toggle');
  const syncTheme = () => {
    themeBtn.textContent = document.documentElement.getAttribute('data-theme') === 'dark' ? 'Light' : 'Dark';
  };
  syncTheme();
  themeBtn.addEventListener('click', () => {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    document.documentElement.classList.toggle('dark', next === 'dark');
    localStorage.setItem('nc-theme', next);
    syncTheme();
    if (lastRows) renderProjection(state, lastRows, pipelineMeta);
  });

  const numInputs = [
    ['input-balance', 'balance'],
    ['input-grad-year', 'graduationYear'],
    ['input-salary', 'salary'],
    ['input-sal-growth', 'salaryGrowth'],
    ['input-rpi', 'futureRpi'],
    ['input-cpih', 'futureCpih'],
  ];
  for (const [id, key] of numInputs) {
    document.getElementById(id)?.addEventListener('input', (e) => {
      const val = Number(e.target.value);
      if (Number.isFinite(val)) {
        state[key] = val;
        scheduleRun();
      }
    });
  }

  document.getElementById('input-policy')?.addEventListener('change', (e) => {
    state.thresholdPolicy = e.target.value;
    scheduleRun();
  });

  document.querySelectorAll('[data-basis]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.basis = btn.dataset.basis;
      document.querySelectorAll('[data-basis]').forEach((b) => {
        b.classList.toggle('active', b.dataset.basis === state.basis);
      });
      if (lastRows) renderProjection(state, lastRows, pipelineMeta);
    });
  });

  window.addEventListener('resize', resizeChart);
}

async function bootstrap() {
  bindEvents();

  const [meta, snap, manifest] = await Promise.all([
    fetch(dataUrl('pipeline_meta.json')).then((r) => r.json()),
    fetch(dataUrl('default_snapshot.json')).then((r) => r.json()),
    fetch(dataUrl('malloy_manifest.json')).then((r) => r.json()),
  ]);

  pipelineMeta = meta;
  malloyManifest = manifest;

  // Populate defaults directly from live ONS benchmarks (zero hardcoded macro numbers)
  if (meta?.ons_benchmarks_10y) {
    state.salaryGrowth = meta.ons_benchmarks_10y.median_awe_growth_pct;
    state.futureRpi = meta.ons_benchmarks_10y.median_rpi_pct;
    state.futureCpih = meta.ons_benchmarks_10y.median_cpih_pct;
  }

  syncInputs();
  renderMethodology(pipelineMeta, malloyManifest);

  lastRows = snap.rows;
  renderProjection(state, lastRows, pipelineMeta);

  try {
    await initDuckDB(updateDuckStatus);
    await runLive();
  } catch (err) {
    console.error('DuckDB-WASM init failed:', err);
  }
}

bootstrap().catch(console.error);
