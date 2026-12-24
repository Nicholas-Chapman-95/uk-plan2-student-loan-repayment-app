/**
 * DOM input synchronization, live hints, and event listeners for calculator controls.
 */

import { fmtGBP, policyReadableLabel } from '../state.js';

function syncToggleGroup(selector, dataKey, currentVal) {
  document.querySelectorAll(selector).forEach((btn) => {
    const isActive = btn.dataset[dataKey] === currentVal;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-pressed', String(isActive));
  });
}

export function updateInputHints(state, pipelineMeta) {
  const grad = Math.min(2027, Math.max(2014, Math.round(Number(state.graduationYear) || 2020)));
  document.getElementById('hint-writeoff').textContent = `Debt wiped: Apr ${grad + 31}`;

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

export function syncInputs(state, pipelineMeta) {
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
  updateInputHints(state, pipelineMeta);
}

export function bindCalculatorControls({ state, getMeta, onRecompute, onRerender, onResize }) {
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
        onRecompute();
      }
    });
  }

  document.getElementById('input-grad-year')?.addEventListener('input', (e) => {
    const val = Math.round(Number(e.target.value));
    if (Number.isFinite(val) && val >= 2014 && val <= 2027) {
      state.graduationYear = val;
      onRecompute();
    }
  });

  document.getElementById('overpay-presets')?.addEventListener('click', (e) => {
    const clearBtn = e.target.closest('[data-clear-overpay]');
    if (clearBtn) {
      state.lumpSum = 0;
      state.monthlyOverpay = 0;
      syncInputs(state, getMeta());
      onRecompute();
      return;
    }
    const btn = e.target.closest('[data-overpay-preset]');
    if (!btn) return;
    const [lump, monthly] = btn.dataset.overpayPreset.split(',').map(Number);
    state.lumpSum = Number.isFinite(lump) ? lump : 0;
    state.monthlyOverpay = Number.isFinite(monthly) ? monthly : 0;
    syncInputs(state, getMeta());
    onRecompute();
  });

  document.getElementById('overpay-breakeven')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-try-monthly]');
    if (!btn) return;
    const val = Number(btn.dataset.tryMonthly);
    if (Number.isFinite(val) && val > 0) {
      state.monthlyOverpay = val;
      syncInputs(state, getMeta());
      onRecompute();
    }
  });

  document.getElementById('input-paid-so-far')?.addEventListener('input', (e) => {
    const val = Number(e.target.value);
    state.paidSoFar = Number.isFinite(val) && val > 0 ? val : 0;
    onRerender();
  });

  document.querySelectorAll('[data-policy]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.thresholdPolicy = btn.dataset.policy;
      syncInputs(state, getMeta());
      onRecompute();
    });
  });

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
          onRecompute();
        }
      });
    }
  }

  document.getElementById('btn-reset-ons')?.addEventListener('click', () => {
    const meta = getMeta();
    if (meta?.default_brackets) {
      state.brackets = structuredClone(meta.default_brackets);
      state.thresholdPolicy = meta.default_threshold_policy || 'frozen_to_2030';
      syncInputs(state, meta);
      onRecompute();
    }
  });

  for (const [selector, dataKey, stateKey] of [
    ['[data-metric]', 'metric', 'metric'],
    ['[data-basis]', 'basis', 'basis'],
    ['[data-op-metric]', 'opMetric', 'overpayChartMetric'],
  ]) {
    document.querySelectorAll(selector).forEach((btn) => {
      btn.addEventListener('click', () => {
        state[stateKey] = btn.dataset[dataKey];
        syncInputs(state, getMeta());
        onRerender();
      });
    });
  }

  document.getElementById('overpay-cards')?.addEventListener('click', (e) => {
    const card = e.target.closest('[data-op-card]');
    if (!card) return;
    state.overpayChartRegime = card.dataset.opCard;
    onRerender();
  });

  window.addEventListener('resize', onResize);
}
