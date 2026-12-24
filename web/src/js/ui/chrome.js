/**
 * Site-chrome helpers: theme toggle, footer official data sources list, and engine error banner.
 */

export function showEngineError(show) {
  document.getElementById('engine-error')?.classList.toggle('hidden', !show);
}

export function bindThemeToggle(onThemeChange) {
  const themeBtn = document.getElementById('theme-toggle');
  if (!themeBtn) return;

  const syncTheme = () => {
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    themeBtn.textContent = isDark ? 'Light' : 'Dark';
    themeBtn.setAttribute('aria-label', isDark ? 'Switch to light theme' : 'Switch to dark theme');
  };

  syncTheme();
  themeBtn.addEventListener('click', () => {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    document.documentElement.classList.toggle('dark', next === 'dark');
    localStorage.setItem('nc-theme', next);
    syncTheme();
    onThemeChange?.();
  });
}

export function renderFooterSources(meta) {
  const list = document.getElementById('footer-sources-list');
  if (!list || !meta?.sources) return;
  list.innerHTML = Object.values(meta.sources)
    .map((src) => {
      const updated = (src.source_updated_at || '').slice(0, 10);
      return `<li><strong class="text-[var(--text-primary)]">${src.publisher}:</strong> <a href="${src.url}" target="_blank" rel="noreferrer" class="underline decoration-[var(--wire)] hover:text-[var(--accent-brand)]">${src.description}</a>${updated ? ` <span>(${updated})</span>` : ''}</li>`;
    })
    .join('');
}
