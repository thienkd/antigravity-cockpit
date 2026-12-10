/* engine/cockpit_hud.js — Compact Context 4-Bucket, Cache Hit %, tok/s, 7d Pace, Git & Swarm HUD */
(function initCockpitHud() {
  'use strict';
  const HUD_ID = 'agy-cockpit-hud-bar';

  function ensureHudElement() {
    if (typeof document === 'undefined' || !document.body) return null;
    let el = document.getElementById(HUD_ID);
    if (el) return el;
    el = document.createElement('div');
    el.id = HUD_ID;
    el.setAttribute('data-agy-ext-root', 'antigravity-cockpit');
    el.setAttribute('role', 'region');
    el.setAttribute('aria-label', 'Cockpit Telemetry Bar');
    el.style.cssText = 'position:fixed;bottom:10px;right:14px;z-index:9990;display:flex;align-items:center;gap:8px;padding:5px 10px;border-radius:999px;background:var(--agy-cockpit-card,rgba(15,23,42,.92));border:1px solid var(--agy-cockpit-border,rgba(56,189,248,.3));color:var(--agy-cockpit-fg,#f8fafc);font:11.5px/1.2 system-ui,sans-serif;box-shadow:0 6px 20px rgba(0,0,0,.35);';
    document.body.appendChild(el);
    return el;
  }

  function renderTelemetry(snapshot) {
    const el = ensureHudElement();
    if (!el || !snapshot) return;
    const tel = snapshot.telemetry || snapshot;
    const git = snapshot.git || {};
    const quota = snapshot.quota || {};
    const i18n = window.__AGY_COCKPIT_I18N__;
    const t = (k) => (i18n ? i18n.t(k) : k);

    el.textContent = '';

    const addPill = (text, cls) => {
      const sp = document.createElement('span');
      if (cls) sp.className = cls;
      sp.textContent = text;
      el.appendChild(sp);
    };

    addPill(`${t('ctxLabel')} ${tel.contextPct || 0}%`);
    addPill(`${t('cacheLabel')} ${(tel.cache && tel.cache.hitPct) || 0}%${tel.cache && tel.cache.cacheDropAlert ? '!' : ''}`);
    if (tel.speed && tel.speed.avgTokPerSec > 0) {
      addPill(`${tel.speed.avgTokPerSec} tok/s`);
    }
    if (quota.weeklyPacing && quota.weeklyPacing.available) {
      addPill(`${t('paceLabel')} ${quota.weeklyPacing.remainingPct}% (${quota.weeklyPacing.status})`);
    }
    if (git.branch) {
      addPill(`git:${git.branch}`, 'agy-cockpit-git-branch');
    }
    if (tel.swarm && tel.swarm.active && Array.isArray(tel.swarm.workers)) {
      addPill(`Swarm ${tel.swarm.workers.length} (${tel.swarm.progressPct}%)`);
    }

    const studioBtn = document.createElement('button');
    studioBtn.type = 'button';
    studioBtn.textContent = 'Studio';
    studioBtn.style.cssText = 'cursor:pointer;border:1px solid var(--agy-cockpit-border,rgba(56,189,248,.4));background:rgba(56,189,248,.16);color:inherit;border-radius:999px;padding:2px 8px;font-size:11px;font-weight:600;';
    studioBtn.addEventListener('click', () => {
      if (window.__AGY_COCKPIT_STUDIO__) window.__AGY_COCKPIT_STUDIO__.toggle();
    });
    el.appendChild(studioBtn);

    if (window.__AGY_COCKPIT_GLASS__) {
      window.__AGY_COCKPIT_GLASS__.setWorkingState(Boolean(tel.isWorking));
    }
  }

  if (typeof window !== 'undefined') {
    window.__AGY_COCKPIT_HUD__ = Object.freeze({ ensureHudElement, renderTelemetry });
  }
})();
