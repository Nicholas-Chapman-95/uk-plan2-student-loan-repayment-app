import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Runtime } from '@malloydata/malloy';
import { DuckDBConnection } from '@malloydata/db-duckdb';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SEMANTIC_DIR = path.resolve(__dirname, '..');
const INDEX_FILE = path.join(SEMANTIC_DIR, 'index.malloy');
const OUT_PATH = path.join(SEMANTIC_DIR, 'dist', 'malloy_manifest.json');

const QUERIES = [
  {
    id: 'trailing_20y_benchmarks',
    malloyQuery: 'run: uk_macro__ons_macro_monthly -> trailing_20y_benchmarks',
  },
  {
    id: 'trailing_10y_benchmarks',
    malloyQuery: 'run: uk_macro__ons_macro_monthly -> trailing_10y_benchmarks',
  },
  {
    id: 'annual_macro_history',
    malloyQuery: 'run: uk_macro__ons_macro_monthly -> annual_macro_history',
  },
  {
    id: 'policy_by_tax_year',
    malloyQuery: 'run: plan2__policy_monthly -> by_tax_year',
  },
  {
    id: 'policy_by_cap_regime',
    malloyQuery: 'run: plan2__policy_monthly -> by_cap_regime',
  },
  {
    id: 'intervals_by_cap_regime',
    malloyQuery: 'run: plan2__policy_intervals -> by_cap_regime',
  },
  {
    id: 'active_policy_interval',
    malloyQuery: 'run: plan2__policy_intervals -> active_policy',
  },
];

async function main() {
  const connection = new DuckDBConnection('duckdb', undefined, SEMANTIC_DIR);
  const urlReader = {
    readURL: async (url) => fs.readFile(fileURLToPath(url), 'utf-8'),
  };
  const runtime = new Runtime({ urlReader, connection });
  const indexUrl = pathToFileURL(INDEX_FILE);
  const indexSource = await fs.readFile(INDEX_FILE, 'utf-8');
  const compiledQueries = [];

  for (const q of QUERIES) {
    const runner = runtime.loadModel(indexUrl).loadQuery(q.malloyQuery);
    const rawSql = await runner.getSQL();
    const result = await runner.run({ rowLimit: 200 });
    const rows = result.data.toObject();
    if (!rows.length) throw new Error(`Malloy query ${q.id} returned 0 rows!`);

    compiledQueries.push({
      id: q.id,
      file: 'index.malloy',
      malloyQuery: q.malloyQuery,
      compiledSql: rawSql,
      rowCount: rows.length,
      rows,
    });
    console.log(`✓ Malloy validated: ${q.id} (${rows.length} rows)`);
  }

  const manifest = {
    entrypoint: 'index.malloy',
    models: { 'index.malloy': indexSource },
    queries: compiledQueries,
  };

  await fs.mkdir(path.dirname(OUT_PATH), { recursive: true });
  await fs.writeFile(OUT_PATH, JSON.stringify(manifest, null, 2) + '\n', 'utf-8');
  console.log(`Exported validated Malloy manifest → ${OUT_PATH}`);
  await connection.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
