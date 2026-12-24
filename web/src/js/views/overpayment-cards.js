/**
 * Renders the Voluntary Overpayments workbench cards:
 *   1. Minimum extra monthly payment break-even strip
 *   2. Dynamic situational quick-test presets
 *   3. Three native-button overpayment outcome cards + non-refundable disclaimer
 */

import { fmtDurationDiff, fmtShortK } from '../engine/summarize.js';
import { fmtGBP } from '../state.js';

export function buildRegimeEntries(sums) {
  return [
    { key: 'worst', label: 'Low Pay · High Inflation', accentClass: 'text-[var(--text-muted)]', s: sums.worst },
    { key: 'base', label: 'Average (ONS Median)', accentClass: 'text-[var(--accent-brand)]', s: sums.base },
    { key: 'best', label: 'Strong Pay · Low Inflation', accentClass: 'text-[var(--positive)]', s: sums.best },
  ];
}

export function renderBreakevenStrip(state, entries, breakevens) {
  const wrap = document.getElementById('overpay-breakeven');
  const heading = document.getElementById('breakeven-heading');
  if (!wrap) return;

  const isReal = state.basis === 'real';
  const basisWord = isReal ? "today's £" : 'nominal';
  const lump = Math.max(0, Number(state.lumpSum) || 0);
  if (heading) {
    heading.textContent =
      lump > 0
        ? `Minimum extra monthly payment (on top of ${fmtGBP(lump)} lump sum) to beat PAYE only (${basisWord})`
        : `Minimum extra monthly payment to bring total repayments down (${basisWord})`;
  }

  const beMap = breakevens?.[state.basis] || null;

  wrap.innerHTML = entries
    .map(({ key, label, accentClass, s }) => {
      let headline = '—';
      let headlineClass = 'text-[var(--text-primary)]';
      let detail = '';
      let actionBtn = '';

      if (state.balance <= 0) {
        headline = '£0/mo';
        detail = 'Balance is already cleared.';
      } else if (!s.baseIsWiped) {
        headline = 'Any extra (£1+/mo)';
        headlineClass = 'text-[var(--positive)]';
        detail = 'Already clears on PAYE. Every extra £1 cuts interest immediately.';
      } else if (s.baseRepaid <= state.balance + 100) {
        headline = "Can't beat PAYE";
        headlineClass = 'text-[var(--text-muted)]';
        detail = `PAYE total (${fmtGBP(s.baseRepaid)}) is already below your ${fmtGBP(state.balance)} balance.`;
      } else if (!beMap || beMap[key] === undefined) {
        headline = 'Calculating…';
        headlineClass = 'text-[var(--text-muted)]';
        detail = 'Checking break-even monthly amount.';
      } else {
        const be = beMap[key];
        if (be === null) {
          headline = '> £5,000/mo';
          headlineClass = 'text-[var(--negative)]';
          detail = 'Needs over £5k/mo to beat PAYE only.';
        } else if (be.monthly === 0) {
          headline = '£0/mo (lump sum enough)';
          headlineClass = 'text-[var(--positive)]';
          detail = `Your ${fmtGBP(lump)} lump sum already saves ${fmtGBP(be.saved)}.`;
        } else {
          headline = `At least +${fmtGBP(be.monthly)}/mo`;
          headlineClass = 'text-[var(--accent-brand)]';
          detail = `First £25 step below PAYE's ${fmtGBP(s.baseRepaid)}.`;
          actionBtn = `<button type="button" class="mt-2.5 btn-sm-outline font-mono-tech text-xs" data-try-monthly="${be.monthly}">Try +${fmtGBP(be.monthly)}/mo</button>`;
        }
      }

      return `
        <div class="editorial-card p-3.5 flex flex-col justify-between">
          <div>
            <div class="font-mono-tech text-xs uppercase font-semibold ${accentClass}">${label}</div>
            <div class="font-mono-tech text-sm font-bold mt-1 ${headlineClass}">${headline}</div>
            <p class="text-xs text-[var(--text-muted)] mt-1 leading-snug">${detail}</p>
          </div>
          ${actionBtn}
        </div>
      `;
    })
    .join('');
}

export function renderDynamicPresets(state, meta) {
  const wrap = document.getElementById('overpay-presets');
  if (!wrap) return;

  const bal = Math.max(0, Math.round(Number(state.balance) || 0));
  const hasOverpay = (Number(state.lumpSum) || 0) > 0 || (Number(state.monthlyOverpay) || 0) > 0;
  if (bal <= 0) {
    wrap.innerHTML = '';
    return;
  }

  const lower = meta?.active_policy?.lower_threshold_gbp ?? 29385;
  const currentPaye = Math.floor(
    0.09 * Math.max(0, Math.max(0, Number(state.salary) || 0) / 12 - Math.floor(lower / 12))
  );
  const monthlyMatch = currentPaye >= 50 ? Math.max(50, Math.round(currentPaye / 25) * 25) : 100;
  const monthlyTag = currentPaye >= 50 ? `+${fmtGBP(monthlyMatch)}/mo (2× PAYE)` : `+${fmtGBP(monthlyMatch)}/mo`;

  const rawLump20 = bal * 0.2;
  const step = bal >= 15000 ? 1000 : 500;
  const lump20 = Math.min(bal, Math.max(step, Math.round(rawLump20 / step) * step));

  const presets = [
    { lump: 0, monthly: monthlyMatch, label: monthlyTag },
    ...(lump20 < bal ? [{ lump: lump20, monthly: 0, label: `${fmtShortK(lump20)} lump (20%)` }] : []),
    ...(lump20 < bal ? [{ lump: lump20, monthly: monthlyMatch, label: `${fmtShortK(lump20)} + ${fmtGBP(monthlyMatch)}/mo` }] : []),
    { lump: bal, monthly: 0, label: `Pay off today (${fmtShortK(bal)})` },
  ];

  const activeLump = Math.round(Number(state.lumpSum) || 0);
  const activeMonthly = Math.round(Number(state.monthlyOverpay) || 0);

  wrap.innerHTML =
    `<span class="text-[var(--text-muted)]">Quick test:</span>` +
    presets
      .map((p) => {
        const isActive = activeLump === p.lump && activeMonthly === p.monthly;
        const activeStyle = isActive ? 'border-[var(--accent-brand)] text-[var(--accent-brand)]' : '';
        return `<button type="button" class="btn-sm-outline font-mono-tech text-xs ${activeStyle}" data-overpay-preset="${p.lump},${p.monthly}">${p.label}</button>`;
      })
      .join('') +
    (hasOverpay
      ? `<button type="button" data-clear-overpay="1" class="text-xs font-mono-tech text-[var(--text-muted)] hover:text-[var(--accent-brand)] ml-auto cursor-pointer">Reset to £0</button>`
      : '');
}

export function renderOverpaymentCards(state, entries, wipeYear, isReal) {
  const selectedRegime = state.overpayChartRegime || 'base';
  const cardsWrap = document.getElementById('overpay-cards');
  if (cardsWrap) {
    cardsWrap.innerHTML = entries
      .map(({ key, label, accentClass, s }) => {
        const wasTrap = s.baseIsWiped && s.baseRepaid > state.balance + 100;
        const escapedTrap = !s.isWiped && wasTrap;
        const isSelected = key === selectedRegime;

        let badgeClass = 'outcome-badge writeoff';
        let badgeText = 'Break-even';
        let timeHeadline = '0 mos earlier';
        let timeClass = 'text-[var(--text-muted)]';
        let moneyLine = `<span class="text-[var(--text-muted)]">£0 net change</span>`;

        if (!s.isWiped && s.monthsFaster >= 1) {
          timeHeadline = `${fmtDurationDiff(s.monthsFaster)} earlier`;
          timeClass = s.netSaving >= -100 ? 'text-[var(--text-primary)]' : 'text-[var(--negative)]';
        } else if (!s.isWiped) {
          timeHeadline = 'Cleared immediately';
          timeClass = s.netSaving >= -100 ? 'text-[var(--text-primary)]' : 'text-[var(--negative)]';
        } else {
          timeHeadline = '0 mos earlier';
          timeClass = 'text-[var(--negative)]';
        }

        const cashNote =
          isReal && Math.abs(s.netSavingNominal - s.netSaving) >= 50
            ? ` <span class="text-[var(--text-muted)] font-normal">(${
                s.netSavingNominal >= 0 ? `+${fmtGBP(s.netSavingNominal)}` : `−${fmtGBP(Math.abs(s.netSavingNominal))}`
              } cash)</span>`
            : '';

        if (s.netSaving > 100) {
          badgeClass = 'outcome-badge win';
          badgeText = escapedTrap ? 'Escapes trap' : 'Saves interest';
          moneyLine = `<span class="text-[var(--positive)] font-semibold">+${fmtGBP(s.netSaving)} saved</span>${cashNote}`;
        } else if (s.netSaving < -100) {
          badgeClass = 'outcome-badge lose';
          badgeText = !s.isWiped ? 'Costs more' : wasTrap ? "Didn't clear" : 'Lost to wipe';
          moneyLine = `<span class="text-[var(--negative)] font-semibold">−${fmtGBP(Math.abs(s.netSaving))} lost</span>${cashNote}`;
        }

        const debtFreeValue = s.isWiped
          ? `Wiped Apr ${wipeYear}`
          : s.baseIsWiped
            ? `${s.endLabel} (was wiped)`
            : `${s.endLabel} (was ${s.baseEndLabel})`;

        return `
          <button
            type="button"
            data-op-card="${key}"
            aria-pressed="${isSelected}"
            class="editorial-card text-left w-full cursor-pointer transition-colors p-4 ${
              isSelected ? 'border-[var(--accent-brand)] ring-1 ring-[var(--accent-soft)]' : 'hover:border-[var(--wire)]'
            } flex flex-col justify-between gap-3"
          >
            <div class="space-y-2 w-full">
              <div class="flex flex-wrap items-center justify-between gap-1.5">
                <span class="font-mono-tech text-xs uppercase font-semibold ${accentClass}">${label}</span>
                <span class="${badgeClass}">${badgeText}</span>
              </div>
              <div>
                <div class="text-xs text-[var(--text-muted)]">Debt-free sooner</div>
                <div class="font-mono-tech text-lg font-bold mt-0.5 whitespace-nowrap ${timeClass}">${timeHeadline}</div>
                <div class="font-mono-tech text-xs mt-0.5">${moneyLine}</div>
              </div>
            </div>
            <dl class="pt-2.5 border-t border-[var(--border-hairline)] space-y-1 text-xs w-full">
              <div class="flex items-center justify-between gap-2">
                <dt class="text-[var(--text-muted)] whitespace-nowrap">Debt-free</dt>
                <dd class="font-mono-tech font-medium text-[var(--text-primary)] text-right">${debtFreeValue}</dd>
              </div>
              <div class="flex items-center justify-between gap-2">
                <dt class="text-[var(--text-muted)] whitespace-nowrap">PAYE only</dt>
                <dd class="font-mono-tech text-[var(--text-primary)]">${fmtGBP(s.baseRepaid)}</dd>
              </div>
              <div class="flex items-center justify-between gap-2">
                <dt class="text-[var(--text-muted)] whitespace-nowrap">With overpay</dt>
                <dd class="font-mono-tech font-medium text-[var(--text-primary)]">${fmtGBP(s.repaid)}</dd>
              </div>
              <div class="flex items-center justify-between gap-2">
                <dt class="text-[var(--text-muted)] whitespace-nowrap">Extra paid in</dt>
                <dd class="font-mono-tech text-[var(--text-primary)]">${fmtGBP(s.voluntaryPaid)}</dd>
              </div>
            </dl>
          </button>
        `;
      })
      .join('');
  }

  const verdictEl = document.getElementById('overpay-verdict');
  if (verdictEl) {
    verdictEl.textContent = `Voluntary repayments are non-refundable. Overpaying only saves money if you clear the full balance before Apr ${wipeYear}.`;
  }
}
