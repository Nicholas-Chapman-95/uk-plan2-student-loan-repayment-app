import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig(({ command }) => {
  const isProd = command === 'build';
  return {
    base: isProd ? '/projects/student-loan/' : '/',
    plugins: [tailwindcss()],
    build: {
      // Output under dist/projects/student-loan/ so Cloudflare Workers Static Assets
      // resolves https://nick-chapman.co.uk/projects/student-loan/* natively with zero Worker invocations
      outDir: 'dist/projects/student-loan',
      emptyOutDir: true,
      target: 'es2022',
    },
    optimizeDeps: {
      exclude: ['@duckdb/duckdb-wasm'],
    },
    server: {
      port: 4322,
      headers: {
        'Cross-Origin-Opener-Policy': 'same-origin',
        'Cross-Origin-Embedder-Policy': 'credentialless',
      },
    },
  };
});
