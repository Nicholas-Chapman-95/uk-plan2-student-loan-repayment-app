/**
 * Synchronous break-even monthly overpayment solver (<1ms).
 * Binary-searches £0..£5,000/mo in £25 steps over the exact monthly schedule
 * already returned by DuckDB-WASM so payment-trap scenarios show the exact
 * minimum monthly top-up needed to beat PAYE only.
 */

function evaluateMonthlyExtra(rows, startBalance, lump, futureCpihPct, monthlyExtra) {
  const lumpApplied = Math.min(startBalance, lump);
  let bal = Math.max(0, startBalance - lumpApplied);
  let cumNom = lumpApplied;
  let cumReal = lumpApplied;
  const cpihRate = (Number(futureCpihPct) || 2.5) / 100.0;

  for (let i = 1; i < rows.length; i += 1) {
    if (bal <= 0.01) break;
    const r = rows[i];
    const schedPaye = Math.floor(
      0.09 * Math.max(0, Number(r.annual_salary) / 12.0 - Math.floor(Number(r.lower_threshold) / 12.0))
    );
    const due = bal * (1.0 + Number(r.annual_interest_rate_pct) / 1200.0);
    const paid = Math.min(due, schedPaye + monthlyExtra);
    const deflator = Math.pow(1.0 + cpihRate, Number(r.step_month) / 12.0);
    cumNom += paid;
    cumReal += paid / deflator;
    bal = r.is_write_off_month ? 0.0 : Math.max(0.0, due - paid);
  }
  return { cumNom, cumReal };
}

export function findBreakevenMonthlyOverpay(state, scenarios) {
  const out = { real: {}, nominal: {} };
  const startBalance = Math.max(0, Number(state.balance) || 0);
  const lump = Math.max(0, Number(state.lumpSum) || 0);
  if (startBalance <= 0) return out;

  const trapKeys = ['worst', 'base', 'best'].filter((k) => {
    const rows = scenarios?.[k];
    if (!rows || !rows.length) return false;
    const last = rows[rows.length - 1];
    const baseWiped = Boolean(last.is_write_off_month && last.base_written_off_amount > 0.01);
    return (
      baseWiped &&
      (last.base_cum_repaid_real > startBalance + 100 ||
        last.base_cum_repaid_nominal > startBalance + 100)
    );
  });

  for (const key of trapKeys) {
    const rows = scenarios[key];
    const last = rows[rows.length - 1];
    const cpihPct = state.brackets[key]?.futureCpih ?? 2.5;

    for (const basis of ['real', 'nominal']) {
      const baseRepaid =
        basis === 'real' ? Number(last.base_cum_repaid_real) : Number(last.base_cum_repaid_nominal);
      if (baseRepaid <= startBalance + 100) {
        out[basis][key] = null;
        continue;
      }

      let lo = 0;
      let hi = 200;
      let best = null;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const monthly = mid * 25;
        const res = evaluateMonthlyExtra(rows, startBalance, lump, cpihPct, monthly);
        const repaid = basis === 'real' ? res.cumReal : res.cumNom;
        const saved = baseRepaid - repaid;
        if (saved > 1) {
          best = { monthly, saved };
          hi = mid - 1;
        } else {
          lo = mid + 1;
        }
      }
      out[basis][key] = best;
    }
  }
  return out;
}
