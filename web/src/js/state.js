/**
 * Minimal state & formatting helpers.
 */

export const DEFAULT_STATE = {
  balance: 45000,
  graduationYear: 2020,
  salary: 45000,
  salaryGrowth: 4.4,
  futureRpi: 3.6,
  futureCpih: 2.8,
  thresholdPolicy: 'frozen_to_2030',
  basis: 'nominal', // 'nominal' | 'real'
};

export function fmtGBP(value) {
  const n = Number(value) || 0;
  return (n < 0 ? '−£' : '£') + Math.round(Math.abs(n)).toLocaleString('en-GB');
}

export function fmtPct(value, decimals = 2) {
  return `${(Number(value) || 0).toFixed(decimals)}%`;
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
    positive: isDark ? '#4ADE80' : '#15803D',
  };
}
