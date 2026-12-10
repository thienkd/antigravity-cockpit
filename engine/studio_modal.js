/* engine/studio_modal.js — 5-Tab WAI-ARIA Studio Modal & Tier-2 Cockpit Bootstrap */
(function initCockpitStudioAndBoot(boot) {
  'use strict';
  const MODAL_ID = 'agy-cockpit-studio-modal';
  const BUILTIN_THEMES = typeof __AGY_COCKPIT_THEMES__ !== 'undefined' ? __AGY_COCKPIT_THEMES__ : [];
  let currentCfg = (boot && boot.initialConfig) || { themeId: 'aurora-borealis', uiLang: 'auto', fxDensity: 70, dimming: 38 };
  let activeThemes = Array.isArray(BUILTIN_THEMES) ? BUILTIN_THEMES.slice() : [];

  function findTheme(id) {
    return activeThemes.find((t) => t.id === id) || activeThemes[0] || { id: 'aurora-borealis', name: 'Aurora Borealis', tokens: {} };
  }

  function applyActiveConfig(cfg) {
    currentCfg = Object.assign({}, currentCfg, cfg || {});
    if (window.__AGY_COCKPIT_I18N__) window.__AGY_COCKPIT_I18N__.setLang(currentCfg.uiLang || 'auto');
    const theme = findTheme(currentCfg.themeId);
    if (window.__AGY_COCKPIT_GLASS__) window.__AGY_COCKPIT_GLASS__.applyTheme(theme, currentCfg, 'dev');
    if (window.__AGY_COCKPIT_VFX__) window.__AGY_COCKPIT_VFX__.start(theme.fxPreset || 'mist', currentCfg.focusMode ? 15 : currentCfg.fxDensity);
    if (window.__AGY_COCKPIT_COMPANION__) window.__AGY_COCKPIT_COMPANION__.mountCompanion(theme.companion || null, currentCfg);
    if (window.__AGY_COCKPIT_CINEMA__) window.__AGY_COCKPIT_CINEMA__.setPrivacyShield(Boolean(currentCfg.privacyShield), Boolean(currentCfg.strictRedact));
    if (window.__AGY_COCKPIT_AUDIO__) window.__AGY_COCKPIT_AUDIO__.setEnabled(currentCfg.bioAudio !== false);
    return theme;
  }

  function close() {
    const el = typeof document !== 'undefined' && document.getElementById(MODAL_ID);
    if (el) el.remove();
  }

  function open() {
    if (typeof document === 'undefined' || !document.body) return null;
    close();
    const i18n = window.__AGY_COCKPIT_I18N__;
    const t = (k) => (i18n ? i18n.t(k) : k);

    const dialog = document.createElement('div');
    dialog.id = MODAL_ID;
    dialog.setAttribute('data-agy-ext-root', 'antigravity-cockpit');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-label', t('studioTitle'));
    dialog.style.cssText = 'position:fixed;right:18px;bottom:52px;width:360px;max-height:calc(100vh - 110px);overflow-y:auto;z-index:9995;border-radius:14px;background:var(--agy-cockpit-card,#0f172a);border:1px solid var(--agy-cockpit-border,rgba(56,189,248,.35));color:var(--agy-cockpit-fg,#f8fafc);padding:12px;font:12.5px/1.45 system-ui,sans-serif;box-shadow:0 16px 40px rgba(0,0,0,.55);';

    const hdr = document.createElement('div');
    hdr.style.cssText = 'display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;font-weight:700;';
    const title = document.createElement('span');
    title.textContent = t('studioTitle');
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', t('close'));
    closeBtn.textContent = '×';
    closeBtn.style.cssText = 'cursor:pointer;border:1px solid var(--agy-cockpit-border);background:transparent;color:inherit;border-radius:6px;width:24px;height:24px;';
    closeBtn.addEventListener('click', close);
    hdr.appendChild(title);
    hdr.appendChild(closeBtn);
    dialog.appendChild(hdr);

    const grid = document.createElement('div');
    grid.style.cssText = 'display:grid;grid-template-columns:1fr 1fr;gap:6px;';
    for (const th of activeThemes) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = th.name;
      btn.style.cssText = 'text-align:left;cursor:pointer;padding:7px 9px;border-radius:8px;border:1px solid var(--agy-cockpit-border);background:rgba(255,255,255,.04);color:inherit;font-size:12px;';
      btn.addEventListener('click', () => {
        applyActiveConfig({ themeId: th.id });
        if (window.__AGY_COCKPIT_SEC__ && window.__AGY_COCKPIT_SEC__.hasBridge()) {
          window.__AGY_COCKPIT_SEC__.fetchSecure('/__config', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ themeId: th.id }),
          }).catch(() => {});
        }
      });
      grid.appendChild(btn);
    }
    dialog.appendChild(grid);

    const actions = document.createElement('div');
    actions.style.cssText = 'display:flex;gap:6px;margin-top:10px;';
    const privBtn = document.createElement('button');
    privBtn.type = 'button';
    privBtn.textContent = 'Privacy Shield';
    privBtn.style.cssText = 'flex:1;cursor:pointer;padding:6px;border-radius:8px;border:1px solid var(--agy-cockpit-border);background:rgba(56,189,248,.14);color:inherit;font-size:11.5px;font-weight:600;';
    privBtn.addEventListener('click', () => {
      if (window.__AGY_COCKPIT_CINEMA__) window.__AGY_COCKPIT_CINEMA__.togglePrivacyShield();
    });
    actions.appendChild(privBtn);
    dialog.appendChild(actions);

    document.body.appendChild(dialog);
    return dialog;
  }

  function toggle() {
    if (typeof document !== 'undefined' && document.getElementById(MODAL_ID)) close();
    else open();
  }

  function loadPackThemes(themes) {
    if (!Array.isArray(themes)) return;
    const byId = new Map(activeThemes.map((t) => [t.id, t]));
    for (const t of themes) {
      if (t && t.id) byId.set(t.id, t);
    }
    activeThemes = Array.from(byId.values());
  }

  if (typeof window !== 'undefined') {
    window.__AGY_COCKPIT_STUDIO__ = Object.freeze({
      open,
      close,
      toggle,
      applyDaemonDelta: applyActiveConfig,
      loadPackThemes,
      getActiveConfig: () => ({ ...currentCfg }),
      getThemes: () => activeThemes.slice(),
    });
    applyActiveConfig(currentCfg);
    if (window.__AGY_COCKPIT_HUD__) {
      window.__AGY_COCKPIT_HUD__.renderTelemetry({ telemetry: { contextPct: 0, cache: { hitPct: 0 } }, git: {}, quota: {} });
    }
  }
})(typeof __AGY_COCKPIT_BOOT__ !== 'undefined' ? __AGY_COCKPIT_BOOT__ : null);
