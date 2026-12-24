/**
 * Renders the top 3 pure-PAYE scenario cards and the plain-English payment-trap diagnosis callout.
 */

import { fmtGBP } from '../state.js';

function renderAssumptionRows(br, s, isReal) {
  const salGrowth = Number(br.salaryGrowth);
  const rpi = Number(br.futureRpi);
  const cpih = Number(br.futureCpih);
  const realDiff = salGrowth - cpih;
  const realSign = realDiff >= 0 ? '+' : '−';
  const endYear = s.baseEndLabel.slice(-4);
  const rows = [
    {
      label: 'Salary growth',
      value: `+${salGrowth.toFixed(1)}%/yr`,
      sub: `${realSign}${Math.abs(realDiff).toFixed(1)}% after inflation`,
    },
    {
      label: 'RPI / CPIH',
      value: `${rpi.toFixed(1)}% / ${cpih.toFixed(1)}%`,
      sub: '',
    },
    {
      label: `Est. salary (${endYear})`,
      value: `${fmtGBP(s.baseFinalSalaryNominal)}/yr`,
      sub: isReal ? `${fmtGBP(s.baseFinalSalaryReal)} in today's £` : '',
    },
  ];
  return rows
    .map(
      ({ label, value, sub }) => `
      <div class="flex items-baseline justify-between gap-2">
        <dt class="text-[var(--text-muted)]">${label}</dt>
        <dd class="text-right">
          <div class="font-mono-tech font-medium text-[var(--text-primary)]">${value}</div>
          ${sub ? `<div class="text-[11px] text-[var(--text-muted)]">${sub}</div>` : ''}
        </dd>
      </div>
    `
    )
    .join('');
}

export function renderBaselineCards(state, sums, horizonYears, isReal, paidSoFar) {
  for (const key of ['worst', 'base', 'best']) {
    const s = sums[key];
    const badge = document.getElementById(`badge-${key}`);
    const repaidEl = document.getElementById(`repaid-${key}`);
    const lifetimeEl = document.getElementById(`lifetime-${key}`);
    const subEl = document.getElementById(`sub-${key}`);
    const assumpEl = document.getElementById(`assumptions-${key}`);

    const yrsBeforeWipe = Math.max(0, horizonYears - s.baseYears);
    const isTrap = s.baseIsWiped && s.baseRepaid > state.balance + 100;

    if (state.balance <= 0) {
      badge.className = 'outcome-badge clears';
      badge.textContent = 'Paid off';
      badge.title = 'Zero balance remaining.';
    } else if (!s.baseIsWiped) {
      badge.className = 'outcome-badge clears';
      badge.textContent = `Cleared ${yrsBeforeWipe.toFixed(1)} yrs early`;
      badge.title = 'Loan clears in full before the 30-year write-off.';
    } else if (isTrap) {
      badge.className = 'outcome-badge trap';
      badge.textContent = 'Payment trap';
      badge.title =
        "You repay more than today's balance yet interest still stops you clearing the loan before the 30-year write-off.";
    } else {
      badge.className = 'outcome-badge writeoff';
      badge.textContent = 'Graduate tax';
      badge.title =
        "Written off at 30 years having repaid less than today's balance. Behaves like a 9% graduate tax.";
    }

    repaidEl.textContent = fmtGBP(s.baseRepaid);

    if (paidSoFar > 0) {
      lifetimeEl.classList.remove('hidden');
      lifetimeEl.textContent = `Full lifetime total: ${fmtGBP(paidSoFar + s.baseRepaid)}`;
    } else {
      lifetimeEl.classList.add('hidden');
    }

    if (isTrap) {
      const overAmt = Math.max(0, s.baseRepaid - state.balance);
      subEl.textContent = `Pays ${fmtGBP(overAmt)} over balance · ${fmtGBP(s.baseWipedAmount)} still wiped`;
    } else if (s.baseIsWiped) {
      subEl.textContent = `${fmtGBP(s.baseWipedAmount)} wiped at 30-yr limit (${isReal ? "today's £" : 'nominal'})`;
    } else {
      const interestShown = isReal ? Math.max(0, s.baseRepaid - state.balance) : s.baseInterest;
      subEl.textContent = `Paid off ${s.baseEndLabel} · ${fmtGBP(interestShown)} ${isReal ? 'real' : 'future'} interest`;
    }

    assumpEl.innerHTML = renderAssumptionRows(state.brackets[key], s, isReal);
  }
}

export function renderTrapDiagnosis(state, sums, wipeYear, isReal) {
  const paradoxEl = document.getElementById('paradox-note');
  if (!paradoxEl) return;

  if (state.balance <= 0) {
    paradoxEl.classList.add('hidden');
    return;
  }

  const basisWord = isReal ? "in today's money" : 'nominal';
  const scenarioEntries = [
    ['Low Pay · High Inflation', sums.worst],
    ['Average', sums.base],
    ['Strong Pay · Low Inflation', sums.best],
  ];
  const trapEntries = scenarioEntries.filter(([, s]) => s.baseIsWiped && s.baseRepaid > state.balance + 100);
  const clearedEntries = scenarioEntries.filter(([, s]) => !s.baseIsWiped);
  const gradTaxEntries = scenarioEntries.filter(([, s]) => s.baseIsWiped && s.baseRepaid <= state.balance + 100);

  paradoxEl.classList.remove('hidden');
  if (trapEntries.length > 0) {
    const trapNames = trapEntries.map(([n]) => `<strong>${n}</strong>`).join(' &amp; ');
    const maxTrapRepaid = Math.max(...trapEntries.map(([, s]) => s.baseRepaid));
    paradoxEl.innerHTML =
      `<strong>Payment trap detected (${trapNames}):</strong> You end up repaying more than today's <strong>${fmtGBP(
        state.balance
      )}</strong> balance (up to <strong>${fmtGBP(
        maxTrapRepaid
      )}</strong> ${basisWord}), yet compounding interest still stops you clearing it before the <strong>Apr ${wipeYear}</strong> write-off. ` +
      `Test extra repayments below to see if a lump sum or monthly overpayment breaks you out early.`;
  } else if (clearedEntries.length === 3) {
    paradoxEl.innerHTML =
      `<strong>On track to clear in full across all 3 scenarios:</strong> Because you're projected to pay off your loan before <strong>Apr ${wipeYear}</strong> regardless of macro regime, voluntary overpayments directly cut future interest. Test an amount below to see your exact savings.`;
  } else if (gradTaxEntries.length === 3) {
    paradoxEl.innerHTML =
      `<strong>Graduate tax across all 3 scenarios:</strong> You're projected to repay less than today's <strong>${fmtGBP(
        state.balance
      )}</strong> balance (${basisWord}) before the <strong>Apr ${wipeYear}</strong> write-off. Voluntary overpayments would almost certainly cost you extra money with no benefit.`;
  } else {
    const clearNames = clearedEntries.map(([n]) => `<strong>${n}</strong>`).join(' &amp; ');
    const taxNames = gradTaxEntries.map(([n]) => `<strong>${n}</strong>`).join(' &amp; ');
    paradoxEl.innerHTML =
      `<strong>Borderline payoff zone:</strong> You clear early under ${clearNames}, but stay in the <strong>Graduate tax</strong> write-off bracket under ${taxNames}. ` +
      `Test extra repayments below to see the trade-off.`;
  }
}
