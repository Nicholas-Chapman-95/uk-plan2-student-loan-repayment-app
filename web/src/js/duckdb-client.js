/**
 * Minimal DuckDB-WASM client.
 * Registers dbt-exported real-data Parquet tables + sql/plan2_macros.sql
 * so browser repayment curves run on the exact same DuckDB SQL macros tested in dbt CI.
 */

import * as duckdb from '@duckdb/duckdb-wasm';

const BASE = import.meta.env.BASE_URL || '/';

export function dataUrl(filename) {
  return `${BASE}data/${filename}`;
}

const PARQUET_VIEWS = [
  'int_plan2_policy_intervals',
  'dim_plan2_policy_monthly',
  'stg_ons_macro_monthly',
  'stg_govuk_plan2_worked_examples',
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

export async function queryRows(sql) {
  const conn = await initDuckDB();
  const t0 = performance.now();
  const table = await conn.query(sql);
  return {
    rows: table.toArray().map((r) => convertRow(r.toJSON())),
    elapsedMs: Math.round(performance.now() - t0),
  };
}

function sqlStr(val) {
  return `'${String(val).replaceAll("'", "''")}'`;
}

export async function runPlan2Projection(state, activePolicy) {
  const conn = await initDuckDB();
  const t0 = performance.now();
  const capExpr =
    activePolicy.pmr_cap_pct !== null && activePolicy.pmr_cap_pct !== undefined
      ? Number(activePolicy.pmr_cap_pct)
      : 'NULL';

  const sql = `
    SELECT
      step_month,
      CAST(month_date AS VARCHAR) AS month_date,
      tax_year,
      annual_salary,
      lower_threshold,
      upper_threshold,
      annual_interest_rate_pct,
      opening_balance,
      interest_added,
      paye_repayment,
      closing_balance,
      closing_balance_real,
      cum_repaid_nominal,
      cum_repaid_real,
      cum_interest_nominal,
      cum_interest_real,
      written_off_amount,
      written_off_amount_real,
      is_write_off_month
    FROM simulate_plan2_monthly(
      ${Math.max(0, Number(state.balance) || 0)},
      ${Math.max(0, Number(state.salary) || 0)},
      ${Math.round(Number(state.graduationYear) || 2020)},
      DATE ${sqlStr(activePolicy.sim_start_date)},
      ${(Number(state.salaryGrowth) || 0) / 100.0},
      ${(Number(state.futureRpi) || 0) / 100.0},
      ${(Number(state.futureCpih) || 0) / 100.0},
      ${sqlStr(state.thresholdPolicy || 'frozen_to_2030')},
      ${(Number(state.salaryGrowth) || 0) / 100.0},
      ${Number(activePolicy.lower_threshold_gbp)},
      ${Number(activePolicy.upper_threshold_gbp)},
      ${Number(activePolicy.rpi_pct)},
      ${capExpr},
      DATE ${sqlStr(activePolicy.cap_end_date)}
    )
    ORDER BY step_month
  `;

  const table = await conn.query(sql);
  return {
    rows: table.toArray().map((r) => convertRow(r.toJSON())),
    elapsedMs: Math.round(performance.now() - t0),
  };
}
