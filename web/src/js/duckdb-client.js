/**
 * Minimal DuckDB-WASM client.
 * Registers dbt-exported real-data Parquet tables + bundled dbt/macros/plan2/*.sql
 * and runs Worst / Base / Best Plan 2 projections in a single SQL query.
 */

import * as duckdb from '@duckdb/duckdb-wasm';
import { getCurrentMonthIso } from './state.js';

const BASE = import.meta.env.BASE_URL || '/';

export function dataUrl(filename) {
  return `${BASE}data/${filename}`;
}

const PARQUET_VIEWS = [
  'dim_plan2_policy_intervals',
  'dim_plan2_policy_monthly',
  'fct_ons_macro_monthly',
  'dim_ons_macro_regimes',
];

let dbInstance = null;
let connInstance = null;
let initPromise = null;

function convertRow(row) {
  const obj = {};
  for (const [k, v] of Object.entries(row)) {
    if (typeof v === 'bigint') obj[k] = Number(v);
    else if (v instanceof Date) obj[k] = v.toISOString().slice(0, 10);
    else obj[k] = v;
  }
  return obj;
}

export async function initDuckDB(onStatus) {
  if (connInstance) return connInstance;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const t0 = performance.now();
    onStatus?.('loading', 'DuckDB-WASM · Loading');

    const bundle = await duckdb.selectBundle(duckdb.getJsDelivrBundles());
    const workerUrl = URL.createObjectURL(
      new Blob([`importScripts("${bundle.mainWorker}");`], { type: 'text/javascript' })
    );
    const worker = new Worker(workerUrl);
    dbInstance = new duckdb.AsyncDuckDB(new duckdb.ConsoleLogger(duckdb.LogLevel.WARNING), worker);
    await dbInstance.instantiate(bundle.mainModule, bundle.pthreadWorker);
    URL.revokeObjectURL(workerUrl);

    connInstance = await dbInstance.connect();

    const [macroSql, ...parquets] = await Promise.all([
      fetch(dataUrl('plan2_macros.sql')).then((r) => r.text()),
      ...PARQUET_VIEWS.map((name) =>
        fetch(dataUrl(`${name}.parquet`))
          .then((r) => r.arrayBuffer())
          .then((buf) => ({ name, buf: new Uint8Array(buf) }))
      ),
    ]);

    for (const { name, buf } of parquets) {
      await dbInstance.registerFileBuffer(`${name}.parquet`, buf);
      await connInstance.query(
        `CREATE OR REPLACE VIEW ${name} AS SELECT * FROM read_parquet('${name}.parquet')`
      );
    }

    await connInstance.query(macroSql);
    onStatus?.('ready', `DuckDB-WASM · Ready (${Math.round(performance.now() - t0)}ms)`);
    return connInstance;
  })().catch((err) => {
    initPromise = null;
    onStatus?.('error', 'DuckDB-WASM · Error');
    throw err;
  });

  return initPromise;
}

export function isDuckDBReady() {
  return connInstance !== null;
}

function sqlStr(val) {
  return `'${String(val).replaceAll("'", "''")}'`;
}

export async function runThreeBracketProjection(state, activePolicy) {
  const conn = await initDuckDB();
  const t0 = performance.now();
  const capExpr =
    activePolicy.pmr_cap_pct !== null && activePolicy.pmr_cap_pct !== undefined
      ? Number(activePolicy.pmr_cap_pct)
      : 'NULL';

  const startDateIso = getCurrentMonthIso();
  const thresholdGrowthRate = (Number(state.brackets.base.salaryGrowth) || 3.1) / 100.0;
  const parts = ['worst', 'base', 'best'].map((key) => {
    const br = state.brackets[key];
    return `
      SELECT
        ${sqlStr(key)} AS scenario_key,
        step_month,
        CAST(month_date AS VARCHAR) AS month_date,
        tax_year,
        annual_salary,
        lower_threshold,
        upper_threshold,
        annual_interest_rate_pct,
        paye_repayment,
        voluntary_overpayment,
        closing_balance,
        closing_balance_real,
        cum_repaid_nominal,
        cum_repaid_real,
        cum_interest_nominal,
        cum_interest_real,
        cum_voluntary_nominal,
        cum_voluntary_real,
        written_off_amount,
        written_off_amount_real,
        base_closing_balance,
        base_closing_balance_real,
        base_cum_repaid_nominal,
        base_cum_repaid_real,
        base_cum_interest_nominal,
        base_cum_interest_real,
        base_written_off_amount,
        base_written_off_amount_real,
        is_write_off_month
      FROM simulate_plan2_monthly(
        ${Math.max(0, Number(state.balance) || 0)},
        ${Math.max(0, Number(state.salary) || 0)},
        ${Math.round(Number(state.graduationYear) || 2020)},
        DATE ${sqlStr(startDateIso)},
        ${(Number(br.salaryGrowth) || 0) / 100.0},
        ${(Number(br.futureRpi) || 0) / 100.0},
        ${(Number(br.futureCpih) || 0) / 100.0},
        ${sqlStr(state.thresholdPolicy || 'frozen_to_2030')},
        ${thresholdGrowthRate},
        ${Math.max(0, Number(state.lumpSum) || 0)},
        ${Math.max(0, Number(state.monthlyOverpay) || 0)},
        ${Number(activePolicy.lower_threshold_gbp)},
        ${Number(activePolicy.upper_threshold_gbp)},
        ${Number(activePolicy.rpi_pct)},
        ${capExpr},
        DATE ${sqlStr(activePolicy.cap_end_date)}
      )
    `;
  });

  const sql = `
    WITH combined AS (
      ${parts.join('\nUNION ALL\n')}
    )
    SELECT * FROM combined ORDER BY scenario_key, step_month
  `;

  const table = await conn.query(sql);
  const scenarios = { worst: [], base: [], best: [] };
  for (const row of table.toArray()) {
    const obj = convertRow(row.toJSON());
    scenarios[obj.scenario_key].push(obj);
  }

  return {
    scenarios,
    elapsedMs: Math.round(performance.now() - t0),
  };
}

/**
 * Finds the minimum extra monthly overpayment (in £25/mo increments, up to £5,000/mo)
 * needed for each Payment-trap scenario to bring total repayments strictly below PAYE-only,
 * holding the user's current one-off lump sum fixed.
 * Uses the exact monthly rate, threshold, and salary schedule already returned by DuckDB-WASM
 * so it completes in <1ms without blocking the WASM worker queue.
 */
export function findBreakevenMonthlyOverpay(state, scenarios, scenarioKeys) {
  const out = { real: {}, nominal: {} };
  const startBalance = Math.max(0, Number(state.balance) || 0);
  const lump = Math.max(0, Number(state.lumpSum) || 0);
  if (!scenarioKeys.length || startBalance <= 0) return out;

  const evalMonthly = (rows, futureCpihPct, monthlyExtra) => {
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
  };

  for (const key of scenarioKeys) {
    const rows = scenarios[key];
    if (!rows || !rows.length) continue;
    const last = rows[rows.length - 1];
    const cpihPct = state.brackets[key]?.futureCpih ?? 2.5;

    for (const basis of ['real', 'nominal']) {
      const baseRepaid = basis === 'real' ? Number(last.base_cum_repaid_real) : Number(last.base_cum_repaid_nominal);
      if (baseRepaid <= startBalance + 100) {
        out[basis][key] = null;
        continue;
      }

      // Binary search £0..£5,000 in £25 increments (8 iterations, <0.1ms)
      let lo = 0;
      let hi = 200;
      let best = null;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const m = mid * 25;
        const res = evalMonthly(rows, cpihPct, m);
        const repaid = basis === 'real' ? res.cumReal : res.cumNom;
        const saved = baseRepaid - repaid;
        if (saved > 1) {
          best = { monthly: m, saved };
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
