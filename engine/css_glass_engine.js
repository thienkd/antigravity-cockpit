/* engine/css_glass_engine.js — Zero-Live-Blur L-Glass, Env Guard & Working Border Beam */
(function initCockpitGlassEngine() {
  'use strict';
  const STYLE_ID = 'agy-cockpit-glass-style';

  function buildThemeCss(theme, cfg, envType) {
    const sec = window.__AGY_COCKPIT_SEC__;
    const tok = (theme && theme.tokens) || {};
    const safe = (v, fb) => (sec ? sec.sanitizeCssValue(v) : String(v || '')) || fb;
    const primary = safe(tok.primary, '#38bdf8');
    const secondary = safe(tok.secondary, '#818cf8');
    const bg = safe(tok.bg, 'rgba(11, 15, 25, 0.88)');
    const cardBg = safe(tok.cardBg, 'rgba(17, 24, 39, 0.82)');
    const borderColor = safe(tok.borderColor, 'rgba(56, 189, 248, 0.28)');
    const textMain = safe(tok.textMain, '#f8fafc');
    const textMuted = safe(tok.textMuted, '#94a3b8');
    const glow = safe(tok.glow, 'rgba(56, 189, 248, 0.24)');
    const wpUrl = sec && theme && theme.wallpaper ? sec.sanitizeCssUrl(theme.wallpaper) : '';

    const envAccent = envType === 'prod' ? '#ef4444' : envType === 'staging' ? '#f59e0b' : primary;
    const beamEnabled = !cfg || cfg.composerBeam !== false;
    const pulseEnabled = !cfg || cfg.sidebarPulse !== false;

    // ZERO backdrop-filter: blur() anywhere — guarantees 120fps scrolling on Electron!
    return [
      `:root{--agy-cockpit-primary:${primary};--agy-cockpit-secondary:${secondary};--agy-cockpit-bg:${bg};--agy-cockpit-card:${cardBg};--agy-cockpit-border:${borderColor};--agy-cockpit-fg:${textMain};--agy-cockpit-muted:${textMuted};--agy-cockpit-glow:${glow};--agy-cockpit-env:${envAccent};}`,
      wpUrl ? `.agy-shell{background-image:linear-gradient(rgba(9,12,20,${((cfg && cfg.dimming) || 40) / 100}),rgba(9,12,20,${((cfg && cfg.dimming) || 40) / 100})),url("${wpUrl}");background-size:cover;background-position:center;}` : '',
      /* Protect sibling plugin management pages */
      `[data-agy-management-page]{visibility:visible!important;opacity:1!important;}`,
      /* Working Composer Activity Border Beam (0% GPU when idle!) */
      beamEnabled
        ? `@keyframes agyCockpitBeam{0%{box-shadow:0 0 0 1px var(--agy-cockpit-primary),0 0 12px var(--agy-cockpit-glow)}50%{box-shadow:0 0 0 1.5px var(--agy-cockpit-secondary),0 0 20px var(--agy-cockpit-glow)}100%{box-shadow:0 0 0 1px var(--agy-cockpit-primary),0 0 12px var(--agy-cockpit-glow)}}` +
          `body[data-agy-cockpit-working="1"] .surface-composer{animation:agyCockpitBeam 2.2s ease-in-out infinite;}`
        : '',
      /* Active Sidebar Running Session Pulse */
      pulseEnabled
        ? `@keyframes agyCockpitPulse{0%,100%{border-left-color:var(--agy-cockpit-primary)}50%{border-left-color:var(--agy-cockpit-secondary)}}` +
          `body[data-agy-cockpit-working="1"] [data-testid="sidebar-split"] [aria-current="page"]{border-left:2px solid var(--agy-cockpit-primary);animation:agyCockpitPulse 2s ease-in-out infinite;}`
        : '',
      /* Environment Safety Top Rail (prod/staging) */
      envType === 'prod' || envType === 'staging'
        ? `body[data-agy-cockpit-env="${envType}"]::before{content:"";position:fixed;top:0;left:0;right:0;height:2px;background:${envAccent};z-index:99990;pointer-events:none;}`
        : '',
      /* Privacy Shield Non-Destructive Redaction (Alt+Shift+P) */
      `body[data-agy-cockpit-privacy="1"] [data-testid="sidebar-split"] a,body[data-agy-cockpit-privacy="1"] [data-testid="breadcrumb"],body[data-agy-cockpit-privacy="1"] .agy-cockpit-git-branch{filter:blur(6px)!important;user-select:none!important;}`,
      `body[data-agy-cockpit-privacy="1"][data-agy-cockpit-strict="1"] pre,body[data-agy-cockpit-privacy="1"][data-agy-cockpit-strict="1"] code{filter:blur(5px)!important;}`,
    ].join('\n');
  }

  function applyTheme(theme, cfg, envType) {
    if (typeof document === 'undefined') return '';
    const css = buildThemeCss(theme, cfg, envType || 'dev');
    let styleEl = document.getElementById(STYLE_ID);
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = STYLE_ID;
      styleEl.setAttribute('data-agy-ext-root', 'antigravity-cockpit');
      document.head.appendChild(styleEl);
    }
    styleEl.textContent = css;
    if (document.body) {
      document.body.setAttribute('data-agy-cockpit-theme', (theme && theme.id) || 'aurora-borealis');
      document.body.setAttribute('data-agy-cockpit-env', envType || 'dev');
    }
    return css;
  }

  function setWorkingState(isWorking) {
    if (typeof document !== 'undefined' && document.body) {
      document.body.setAttribute('data-agy-cockpit-working', isWorking ? '1' : '0');
    }
  }

  if (typeof window !== 'undefined') {
    window.__AGY_COCKPIT_GLASS__ = Object.freeze({ buildThemeCss, applyTheme, setWorkingState });
  }
})();
