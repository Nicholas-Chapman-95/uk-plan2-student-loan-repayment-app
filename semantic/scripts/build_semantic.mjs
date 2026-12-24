import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Runtime } from '@malloydata/malloy';
import { DuckDBConnection } from '@malloydata/db-duckdb';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SEMANTIC_DIR = path.resolve(__dirname, '..');
const OUT_PATH = path.resolve(SEMANTIC_DIR, '..', 'web', 'public', 'data', 'malloy_manifest.json');

const QUERIES = [
  {
    id: 'middle_earner_trap_heatmap',
    title: 'Middle-Earner Trap Heatmap (£10k Overpay vs. 6.5% ISA)',
    file: 'plan2_cohorts.malloy',
    tableAlias: 'fct_plan2_cohort_simulations',
    malloyQuery: 'run: plan2_cohorts -> middle_earner_trap_heatmap',
    description:
      'Salary × Balance matrix showing clear rate, real lifetime repaid, and net wealth gain/loss from a £10k lump sum vs. investing in an ISA.',
  },
  {
    id: 'overpay_verdict_by_salary_band',
    title: 'Overpay vs. ISA Win Rate by Salary Band',
    file: 'plan2_cohorts.malloy',
    tableAlias: 'fct_plan2_cohort_simulations',
    malloyQuery: 'run: plan2_cohorts -> overpay_verdict_by_salary_band',
    description:
      'Governed comparison of £10k lump sum and £250/mo overpayments across UK salary bands under the Apr 2030 threshold freeze.',
  },
  {
    id: 'threshold_freeze_impact',
    title: 'Threshold Freeze Fiscal Drag Impact',
    file: 'plan2_cohorts.malloy',
    tableAlias: 'fct_plan2_cohort_simulations',
    malloyQuery: 'run: plan2_cohorts -> threshold_freeze_impact',
    description:
      'Quantifies extra real-terms repayments caused by freezing the £29,385 threshold vs. indexing from 2027.',
  },
  {
    id: 'salary_band_summary',
    title: 'Plan 2 Cohort Outcomes by Salary Band',
    file: 'plan2_cohorts.malloy',
    tableAlias: 'fct_plan2_cohort_simulations',
    malloyQuery: 'run: plan2_cohorts -> salary_band_summary',
    description:
      'Clear rate, write-off rate, real repayment multiple, and average years to clear across salary bands.',
  },
  {
    id: 'policy_by_tax_year',
    title: 'Historical Plan 2 Policy & PMR Cap Relief by Tax Year',
    file: 'plan2_policy.malloy',
    tableAlias: 'dim_plan2_policy_monthly',
    malloyQuery: 'run: plan2_policy_monthly -> by_tax_year',
    description:
      'Annual Plan 2 nominal & CPIH-real thresholds, interest ranges, and PMR cap savings.',
  },
  {
    id: 'policy_by_cap_regime',
    title: 'Months Spent Under PMR Cap Regimes (2012–2027)',
    file: 'plan2_policy.malloy',
    tableAlias: 'dim_plan2_policy_monthly',
    malloyQuery: 'run: plan2_policy_monthly -> by_cap_regime',
    description:
      'Breakdown of flat PMR cap vs. sliding-scale PMR cap vs. uncapped months since Plan 2 launched.',
  },
];

async function main() {
  const connection = new DuckDBConnection('duckdb', undefined, SEMANTIC_DIR);
  const urlReader = {
    readURL: async (url) => {
      const filePath = fileURLToPath(url);
      return fs.readFile(filePath, 'utf-8');
    },
  };
  const runtime = new Runtime({ urlReader, connection });

  const modelSources = {};
  for (const filename of ['plan2_policy.malloy', 'plan2_cohorts.malloy']) {
    modelSources[filename] = await fs.readFile(path.join(SEMANTIC_DIR, filename), 'utf-8');
  }

  const compiledQueries = [];
  for (const q of QUERIES) {
    const modelUrl = pathToFileURL(path.join(SEMANTIC_DIR, q.file));
    const modelMaterializer = runtime.loadModel(modelUrl);
    const runner = modelMaterializer.loadQuery(q.malloyQuery);
    const rawSql = await runner.getSQL();
    const result = await runner.run({ rowLimit: 500 });
    const rows = result.data.toObject();

    if (!rows.length) {
      throw new Error(`Malloy query ${q.id} returned 0 rows!`);
    }

    // Rewrite relative Parquet table path to the DuckDB-WASM registered view name
    const browserSql = rawSql.replace(
      /'\.\.\/web\/public\/data\/([a-z0-9_]+)\.parquet'/gi,
      '$1'
    );

    compiledQueries.push({
      id: q.id,
      title: q.title,
      file: q.file,
      description: q.description,
      malloyQuery: q.malloyQuery,
      compiledSql: browserSql,
      rowCount: rows.length,
      previewRows: rows.slice(0, 12),
    });
    console.log(`✓ Malloy validated: ${q.id} (${rows.length} rows)`);
  }

  const manifest = {
    generatedAtUtc: new Date().toISOString(),
    models: modelSources,
    queries: compiledQueries,
  };

  await fs.mkdir(path.dirname(OUT_PATH), { recursive: true });
  await fs.writeFile(OUT_PATH, JSON.stringify(manifest, null, 2) + '\n', 'utf-8');
  console.log(`Exported Malloy manifest → ${OUT_PATH}`);
  await connection.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
