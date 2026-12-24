/**
 * Application state, presets, URL-hash sync, and scenario derivation.
 */

export const PRESETS = {
  recent_grad: {
    balance: 48000,
    salary: 32000,
    repaymentStartYear: 2025,
    lumpSum: 0,
    monthlyOverpay: 100,
    isaReturn: 6.5,
    salaryGrowth: 4.5,
    futureRpi: 3.5,
    futureCpih: 2.5,
    thresholdPolicy: 'frozen_to_2030',
    thresholdGrowth: 3.5,
  },
  mid_career: {
    balance: 40000,
    salary: 55000,
    repaymentStartYear: 2021,
    lumpSum: 5000,
    monthlyOverpay: 150,
    isaReturn: 6.5,
    salaryGrowth: 4.5,
    futureRpi: 3.5,
    futureCpih: 2.5,
    thresholdPolicy: 'frozen_to_2030',
    thresholdGrowth: 3.5,
  },
  high_earner: {
    balance: 35000,
    salary: 85000,
    repaymentStartYear: 2020,
    lumpSum: 10000,
    monthlyOverpay: 300,
    isaReturn: 6.5,
    salaryGrowth: 4.5,
    futureRpi: 3.5,
    futureCpih: 2.5,
    thresholdPolicy: 'frozen_to_2030',
    thresholdGrowth: 3.5,
  },
  trap_zone: {
    balance: 65000,
    salary: 48000,
    repaymentStartYear: 2022,
    lumpSum: 10000,
    monthlyOverpay: 200,
    isaReturn: 6.5,
    salaryGrowth: 4.0,
    futureRpi: 3.5,
    futureCpih: 2.5,
    thresholdPolicy: 'frozen_to_2030',
    thresholdGrowth: 3.5,
  },
};

export const DEFAULT_STATE = {
  ...PRESETS.mid_career,
  spreadSalary: 2.0,
  basis: 'real', // 'real' | 'nominal'
  showThreeScenarios: true,
  showBaseline: true,
  chartMode: 'balance', // 'balance' | 'repaid'
  activeTab: 'calculator',
};

export function loadStateFromHash() {
  const state = { ...DEFAULT_STATE };
  const hash = window.location.hash.replace(/^#/, '');
  if (!hash) return state;
  const params = new URLSearchParams(hash);

  const numericKeys = [
    'balance',
    'salary',
    'repaymentStartYear',
    'lumpSum',
    'monthlyOverpay',
    'isaReturn',
    'salaryGrowth',
    'futureRpi',
    'futureCpih',
    'thresholdGrowth',
    'spreadSalary',
  ];
  for (const key of numericKeys) {
    if (params.has(key)) {
      const n = Number(params.get(key));
      if (Number.isFinite(n)) state[key] = n;
    }
  }
  if (['frozen_to_2030', 'permanent_freeze', 'indexed_2027'].includes(params.get('thresholdPolicy'))) {
    state.thresholdPolicy = params.get('thresholdPolicy');
  }
  if (['real', 'nominal'].includes(params.get('basis'))) {
    state.basis = params.get('basis');
  }
  return state;
}

export function encodeStateToHash(state) {
  const params = new URLSearchParams();
  const keys = [
    'balance',
    'salary',
    'repaymentStartYear',
    'lumpSum',
    'monthlyOverpay',
    'isaReturn',
    'salaryGrowth',
    'futureRpi',
    'futureCpih',
    'thresholdPolicy',
    'thresholdGrowth',
    'basis',
  ];
  for (const k of keys) params.set(k, String(state[k]));
  return `#${params.toString()}`;
}

export function deriveScenarios(state) {
  const spread = Number(state.spreadSalary) || 2.0;
  return {
    downside: {
      label: 'Downside',
      salaryGrowth: Math.max(0, Number(state.salaryGrowth) - spread),
      futureRpi: Math.min(9.0, Number(state.futureRpi) + 1.5),
      futureCpih: Math.min(8.0, Number(state.futureCpih) + 1.0),
      thresholdPolicy: 'permanent_freeze',
      thresholdGrowth: Math.max(0, Number(state.thresholdGrowth) - 1.5),
      chip: `Pay +${Math.max(0, Number(state.salaryGrowth) - spread).toFixed(1)}% · RPI ${Math.min(9, Number(state.futureRpi) + 1.5).toFixed(1)}% · Frozen`,
    },
    base: {
      label: 'Your Base Case',
      salaryGrowth: Number(state.salaryGrowth),
      futureRpi: Number(state.futureRpi),
      futureCpih: Number(state.futureCpih),
      thresholdPolicy: state.thresholdPolicy,
      thresholdGrowth: Number(state.thresholdGrowth),
      chip: `Pay +${Number(state.salaryGrowth).toFixed(1)}% · RPI ${Number(state.futureRpi).toFixed(1)}% · ${policyShortLabel(state.thresholdPolicy)}`,
    },
    upside: {
      label: 'Upside',
      salaryGrowth: Number(state.salaryGrowth) + spread,
      futureRpi: Math.max(1.0, Number(state.futureRpi) - 1.0),
      futureCpih: Math.max(0.5, Number(state.futureCpih) - 0.5),
      thresholdPolicy: 'indexed_2027',
      thresholdGrowth: Number(state.thresholdGrowth) + 0.5,
      chip: `Pay +${(Number(state.salaryGrowth) + spread).toFixed(1)}% · RPI ${Math.max(1, Number(state.futureRpi) - 1.0).toFixed(1)}% · Indexed`,
    },
  };
}

export function policyShortLabel(policy) {
  if (policy === 'permanent_freeze') return 'Frozen';
  if (policy === 'indexed_2027') return 'Indexed';
  return 'Freeze→2030';
}

export function fmtGBP(value, signed = false) {
  const n = Number(value) || 0;
  const absStr = '£' + Math.round(Math.abs(n)).toLocaleString('en-GB');
  if (signed) {
    if (Math.round(n) > 0) return `+${absStr}`;
    if (Math.round(n) < 0) return `−${absStr}`;
  }
  return n < 0 ? `−${absStr}` : absStr;
}

export function fmtPct(value, decimals = 1) {
  return `${(Number(value) || 0).toFixed(decimals)}%`;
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
    downside: isDark ? '#94A3B8' : '#64748B',
    upside: isDark ? '#4ADE80' : '#15803D',
    baseline: isDark ? '#A1A1AA' : '#71717A',
    positive: isDark ? '#4ADE80' : '#15803D',
    negative: isDark ? '#F87171' : '#B91C1C',
  };
}
