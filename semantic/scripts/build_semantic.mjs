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
    id: 'trailing_10y_benchmarks',
    title: '10-Year ONS Macro Benchmarks (RPI, CPIH & UK Wage Growth)',
    file: 'plan2_policy.malloy',
    malloyQuery: 'run: ons_macro_monthly -> trailing_10y_benchmarks',
    description:
      'Governed 10-year UK macro averages computed from official ONS RPI (CZBH), CPIH (L55O), and Average Weekly Earnings (KAC3).',
  },
  {
    id: 'policy_by_tax_year',
    title: 'Plan 2 Thresholds & Interest Rates by UK Tax Year',
    file: 'plan2_policy.malloy',
    malloyQuery: 'run: plan2_policy_monthly -> by_tax_year',
    description:
      'Nominal vs. CPIH-real Plan 2 repayment thresholds, applied interest ranges, and PMR cap relief across UK tax years.',
  },
  {
    id: 'policy_by_cap_regime',
    title: 'Months Under PMR Interest Cap Regimes (2012–2027)',
    file: 'plan2_policy.malloy',
    malloyQuery: 'run: plan2_policy_monthly -> by_cap_regime',
    description:
      'Breakdown of flat PMR cap vs. sliding-scale PMR cap vs. uncapped periods since Plan 2 launched.',
  },
];

async function main() {
  const connection = new DuckDBConnection('duckdb', undefined, SEMANTIC_DIR);
  const urlReader = {
    readURL: async (url) => fs.readFile(fileURLToPath(url), 'utf-8'),
  };
  const runtime = new Runtime({ urlReader, connection });

  const modelSource = await fs.readFile(path.join(SEMANTIC_DIR, 'plan2_policy.malloy'), 'utf-8');
  const compiledQueries = [];

  for (const q of QUERIES) {
    const modelUrl = pathToFileURL(path.join(SEMANTIC_DIR, q.file));
    const runner = runtime.loadModel(modelUrl).loadQuery(q.malloyQuery);
    const rawSql = await runner.getSQL();
    const result = await runner.run({ rowLimit: 200 });
    const rows = result.data.toObject();
    if (!rows.length) throw new Error(`Malloy query ${q.id} returned 0 rows!`);

    const browserSql = rawSql.replace(/'\.\.\/web\/public\/data\/([a-z0-9_]+)\.parquet'/gi, '$1');
    compiledQueries.push({
      id: q.id,
      title: q.title,
      file: q.file,
      description: q.description,
      malloyQuery: q.malloyQuery,
      compiledSql: browserSql,
      rowCount: rows.length,
      rows,
    });
    console.log(`✓ Malloy validated: ${q.id} (${rows.length} rows)`);
  }

  const manifest = {
    models: { 'plan2_policy.malloy': modelSource },
    queries: compiledQueries,
  };

  await fs.mkdir(path.dirname(OUT_PATH), { recursive: true });
  await fs.writeFile(OUT_PATH, JSON.stringify(manifest, null, 2) + '\n', 'utf-8');
  console.log(`Exported clean Malloy manifest → ${OUT_PATH}`);
  await connection.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
