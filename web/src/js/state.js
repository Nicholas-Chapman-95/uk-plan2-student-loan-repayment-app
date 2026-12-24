/**
 * Minimal state & formatting helpers for Pessimistic / Base / Optimistic Plan 2 projections.
 */

export const DEFAULT_STATE = {
  balance: 45000,
  graduationYear: 2020,
  salary: 50000,
  paidSoFar: 0,
  lumpSum: 0,
  monthlyOverpay: 0,
  thresholdPolicy: 'frozen_to_2030', // shared across all 3 lines; independent policy toggle
  metric: 'balance', // 'balance' | 'repaid'
  basis: 'real', // 'real' | 'nominal'
  overpayChartRegime: 'base', // 'worst' | 'base' | 'best'
  overpayChartMetric: 'repaid', // 'repaid' | 'balance'
  brackets: {
    worst: {
      label: 'Low Pay · High Inflation',
      salaryGrowth: 2.1,
      futureRpi: 4.5,
      futureCpih: 3.4,
    },
    base: {
      label: 'Average (ONS Median)',
      salaryGrowth: 3.1,
      futureRpi: 3.4,
      futureCpih: 2.5,
    },
    best: {
      label: 'Strong Pay · Low Inflation',
      salaryGrowth: 3.9,
      futureRpi: 2.5,
      futureCpih: 1.8,
    },
  },
};

export function policyReadableLabel(policy) {
  if (policy === 'permanent_freeze') return 'Frozen permanently';
  if (policy === 'indexed_2027') return 'Rises from Apr 2027';
  return 'Frozen to Apr 2030';
}

export function fmtGBP(value) {
  const n = Number(value) || 0;
  return (n < 0 ? '−£' : '£') + Math.round(Math.abs(n)).toLocaleString('en-GB');
}

export function getCurrentMonthIso() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}-01`;
}

export function fmtMonthYear(isoDate) {
  if (!isoDate) return '—';
  return new Date(`${isoDate}T00:00:00Z`).toLocaleString('en-GB', {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export function getThemePalette() {
  const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
  return {
    isDark,
    text: isDark ? '#F4F4F5' : '#18181B',
    muted: isDark ? '#9CA3AF' : '#6E6B66',
    grid: isDark ? '#27272A' : '#E7E4DD',
    surface: isDark ? '#181A1D' : '#FFFFFF',
    accent: isDark ? '#E06D4B' : '#B84A2B',
    worst: isDark ? '#94A3B8' : '#64748B',
    best: isDark ? '#4ADE80' : '#15803D',
    wipe: isDark ? '#F87171' : '#B91C1C',
  };
}
