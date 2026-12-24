/**
 * Privacy-first verified human analytics beacon matching nick-chapman.co.uk (/api/e).
 * Zero cookies, zero PII. Requires real human interaction on a visible non-webdriver tab,
 * and fires `unique_visitor` at most once per browser per UTC day via localStorage date key.
 */

export function initSiteAnalytics() {
  if (typeof window === 'undefined' || navigator.webdriver) return;
  const host = location.hostname;
  if (host === 'localhost' || host === '127.0.0.1') return;

  const loadTime = Date.now();
  let sid = null;
  try {
    sid = sessionStorage.getItem('nc-sid');
    if (!sid) {
      sid = crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2);
      sessionStorage.setItem('nc-sid', sid);
    }
  } catch {
    // Ignore storage errors in restricted browsing modes
  }

  const device = window.innerWidth < 640 ? 'mobile' : window.innerWidth < 1024 ? 'tablet' : 'desktop';
  let refHost = null;
  if (document.referrer) {
    try {
      const r = new URL(document.referrer).hostname.toLowerCase();
      if (r && r !== 'nick-chapman.co.uk' && r !== 'www.nick-chapman.co.uk') {
        refHost = r;
      }
    } catch {
      // Ignore malformed referrers
    }
  }

  function send(eventType, extra = {}) {
    const payload = {
      event_type: eventType,
      path: location.pathname || '/projects/student-loan/',
      referrer_host: refHost,
      session_id: sid,
      device_type: device,
      ...extra,
    };
    const json = JSON.stringify(payload);
    try {
      if (navigator.sendBeacon && navigator.sendBeacon('/api/e', new Blob([json], { type: 'application/json' }))) {
        return;
      }
    } catch {
      // Fall back to keepalive fetch
    }
    fetch('/api/e', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: json,
      keepalive: true,
    }).catch(() => {});
  }

  let visitSent = false;
  let startX = null;
  let startY = null;

  function teardown() {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('scroll', onScroll);
    window.removeEventListener('keydown', onKey);
    window.removeEventListener('touchstart', onTouch);
    window.removeEventListener('click', onAnyClick);
  }

  function markHuman(kind) {
    if (visitSent || document.visibilityState !== 'visible') return;
    visitSent = true;
    teardown();
    const meta = { dwell_ms: Math.max(0, Date.now() - loadTime), interaction_kind: kind };
    send('human_visit', meta);
    try {
      const today = new Date().toISOString().slice(0, 10);
      if (localStorage.getItem('nc-seen-day') !== today) {
        localStorage.setItem('nc-seen-day', today);
        send('unique_visitor', meta);
      }
    } catch {
      // Ignore storage errors
    }
  }

  function onMove(e) {
    if (startX === null) {
      startX = e.clientX;
      startY = e.clientY;
      return;
    }
    if (Math.abs(e.clientX - startX) + Math.abs(e.clientY - startY) >= 12) {
      markHuman('pointer');
    }
  }
  function onScroll() {
    if (window.scrollY > 20) markHuman('scroll');
  }
  function onKey() {
    markHuman('key');
  }
  function onTouch() {
    markHuman('touch');
  }
  function onAnyClick() {
    markHuman('click');
  }

  window.addEventListener('pointermove', onMove, { passive: true });
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('keydown', onKey, { passive: true });
  window.addEventListener('touchstart', onTouch, { passive: true });
  window.addEventListener('click', onAnyClick, { passive: true });

  document.addEventListener(
    'click',
    (e) => {
      const el = e.target?.closest?.('a');
      if (!el) return;
      const href = el.getAttribute('href') || '';
      if (href.startsWith('http://') || href.startsWith('https://')) {
        try {
          const u = new URL(href);
          if (u.hostname !== host) {
            markHuman('click');
            send('outbound_click', { target: u.hostname.toLowerCase() });
          }
        } catch {
          // Ignore malformed URLs
        }
      }
    },
    { passive: true }
  );
}
