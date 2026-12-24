/**
 * DuckDB-WASM Web Worker client.
 * Registers dbt-exported ZSTD Parquet marts and the EXACT sql/plan2_macros.sql
 * used in dbt CI so browser simulations and warehouse marts share one SQL engine.
 */

import * as duckdb from '@duckdb/duckdb-wasm';

const BASE = import.meta.env.BASE_URL || '/';

export function dataUrl(filename) {
  return `${BASE}data/${filename}`;
}

const PARQUET_VIEWS = [
  'int_plan2_policy_intervals',
  'dim_plan2_policy_monthly',
  'fct_plan2_cohort_simulations',
  'stg_govuk_plan2_worked_examples',
];

let dbInstance = null;
let connInstance = null;
let initPromise = null;

function convertArrowRow(row) {
  const obj = {};
  for (const [k, v] of Object.entries(row)) {
    if (typeof v === 'bigint') {
      obj[k] = Number(v);
    } else if (v instanceof Date) {
      obj[k] = v.toISOString().slice(0, 10);
    } else {
      obj[k] = v;
    }
  }
  return obj;
}

export async function initDuckDB(onStatus) {
  if (connInstance) return connInstance;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const t0 = performance.now();
    onStatus?.('loading', 'DuckDB-WASM · Loading');

    const bundles = duckdb.getJsDelivrBundles();
    const bundle = await duckdb.selectBundle(bundles);

    const workerBlob = new Blob([`importScripts("${bundle.mainWorker}");`], {
      type: 'text/javascript',
    });
    const workerUrl = URL.createObjectURL(workerBlob);
    const worker = new Worker(workerUrl);
    const logger = new duckdb.ConsoleLogger(duckdb.LogLevel.WARNING);

    dbInstance = new duckdb.AsyncDuckDB(logger, worker);
    await dbInstance.instantiate(bundle.mainModule, bundle.pthreadWorker);
    URL.revokeObjectURL(workerUrl);

    connInstance = await dbInstance.connect();

    // Fetch Parquet marts + shared SQL macro in parallel
    const [macroSql, ...parquetBuffers] = await Promise.all([
      fetch(dataUrl('plan2_macros.sql')).then((r) => {
        if (!r.ok) throw new Error(`Failed to fetch plan2_macros.sql (${r.status})`);
        return r.text();
      }),
      ...PARQUET_VIEWS.map((name) =>
        fetch(dataUrl(`${name}.parquet`))
          .then((r) => {
            if (!r.ok) throw new Error(`Failed to fetch ${name}.parquet (${r.status})`);
            return r.arrayBuffer();
          })
          .then((buf) => ({ name, buf: new Uint8Array(buf) }))
      ),
    ]);

    for (const { name, buf } of parquetBuffers) {
      await dbInstance.registerFileBuffer(`${name}.parquet`, buf);
      await connInstance.query(
        `CREATE OR REPLACE VIEW ${name} AS SELECT * FROM read_parquet('${name}.parquet')`
      );
    }

    // Register the exact same DuckDB macros used in dbt
    await connInstance.query(macroSql);

    const elapsed = Math.round(performance.now() - t0);
    onStatus?.('ready', `DuckDB-WASM · Ready (${elapsed}ms)`);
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
  const rows = table.toArray().map((r) => convertArrowRow(r.toJSON()));
  return { rows, elapsedMs: Math.round(performance.now() - t0) };
}

function sqlStr(val) {
  return `'${String(val).replaceAll("'", "''")}'`;
}

/**
 * Runs 3 Plan 2 scenarios (Downside, Base, Upside) in a single DuckDB-WASM SQL query
 * via simulate_plan2_monthly() from sql/plan2_macros.sql.
 */
export async function runThreeScenarioSimulation(inputs, scenarios, activePolicy) {
  const conn = await initDuckDB();
  const t0 = performance.now();

  const capExpr =
    activePolicy.pmr_cap_pct !== null && activePolicy.pmr_cap_pct !== undefined
      ? Number(activePolicy.pmr_cap_pct)
      : 'NULL';

  const parts = Object.entries(scenarios).map(([key, sc]) => {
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
        closing_balance,
        base_closing_balance,
        paye_repayment,
        voluntary_overpayment,
        base_paye_repayment,
        cum_repaid_nominal,
        cum_repaid_real,
        cum_interest_nominal,
        cum_interest_real,
        base_cum_repaid_nominal,
        base_cum_repaid_real,
        overpay_strategy_isa,
        invest_instead_isa,
        net_wealth_delta_nominal,
        net_wealth_delta_real,
        written_off_amount,
        base_written_off_amount,
        is_write_off_month
      FROM simulate_plan2_monthly(
        ${Number(inputs.balance)},
        ${Number(inputs.salary)},
        ${Math.round(Number(inputs.repaymentStartYear))},
        DATE ${sqlStr(activePolicy.sim_start_date)},
        ${Number(sc.salaryGrowth) / 100.0},
        ${Number(sc.futureRpi) / 100.0},
        ${Number(sc.futureCpih) / 100.0},
        ${sqlStr(sc.thresholdPolicy)},
        ${Number(sc.thresholdGrowth) / 100.0},
        ${Number(inputs.lumpSum)},
        ${Number(inputs.monthlyOverpay)},
        ${Number(inputs.isaReturn) / 100.0},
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
  const grouped = { downside: [], base: [], upside: [] };
  for (const row of table.toArray()) {
    const obj = convertArrowRow(row.toJSON());
    grouped[obj.scenario_key].push(obj);
  }

  return {
    scenarios: grouped,
    elapsedMs: Math.round(performance.now() - t0),
  };
}

/**
 * Computes exact break-even nominal ISA return directly from the DuckDB-WASM
 * Base Case monthly cash-flow rows (0.05ms, exact parity with simulate_plan2_monthly).
 */
export function computeBreakEvenIsaReturn(baseRows, inputs) {
  const lump = Math.max(0, Number(inputs.lumpSum) || 0);
  const monthlyExtra = Math.max(0, Number(inputs.monthlyOverpay) || 0);
  if (lump <= 0 && monthlyExtra <= 0) return null;
  if (!baseRows || baseRows.length < 2) return null;

  const evalDeltaAtRate = (annualReturn) => {
    const rm = Math.pow(1 + annualReturn, 1 / 12) - 1;
    let overpayIsa = 0;
    let investIsa = Math.min(Number(inputs.balance) || 0, lump);

    for (let i = 1; i < baseRows.length; i++) {
      const prev = baseRows[i - 1];
      const curr = baseRows[i];
      const freedPaye = Math.max(0, (curr.base_paye_repayment || 0) - (curr.paye_repayment || 0));
      const unspentBudget =
        (curr.voluntary_overpayment || 0) < monthlyExtra && (prev.base_closing_balance || 0) > 0
          ? monthlyExtra - (curr.voluntary_overpayment || 0)
          : 0;

      overpayIsa = overpayIsa * (1 + rm) + freedPaye + unspentBudget;
      investIsa =
        investIsa * (1 + rm) + ((prev.base_closing_balance || 0) > 0 ? monthlyExtra : 0);
    }
    return overpayIsa - investIsa;
  };

  if (evalDeltaAtRate(0.0) <= 0) {
    return { status: 'never', label: 'Never (< 0% — write-off burns overpayment)' };
  }
  if (evalDeltaAtRate(0.18) >= 0) {
    return { status: 'always', label: '> 18.0% nominal' };
  }

  let lo = 0.0;
  let hi = 0.18;
  for (let iter = 0; iter < 30; iter++) {
    const mid = (lo + hi) / 2;
    if (evalDeltaAtRate(mid) > 0) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  const pct = ((lo + hi) / 2) * 100;
  return { status: 'exact', value: pct, label: `${pct.toFixed(1)}% nominal` };
}
