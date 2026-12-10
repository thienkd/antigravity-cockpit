/* engine/dom_contracts.js — Antigravity 2.39+ DOM Contracts & Coexistence Guard */
(function initCockpitDomContracts() {
  'use strict';

  const ZONES = Object.freeze({
    shell: ['.agy-shell', '#root > div'],
    titlebar: ['[class*="@container/titlebar"]', 'header'],
    sidebarSplit: ['[data-testid="sidebar-split"]', 'aside'],
    mainBody: ['[data-main-content-body="true"]', 'main'],
    composer: ['.surface-composer', '[data-testid="composer"]', 'textarea'],
    // Antigravity 2.36–2.39 protected surfaces (NEVER occlude or mutate!)
    protectedSurfaces: [
      '[data-testid="holiday-snow-overlay"]',
      '[data-testid="forked-from-banner"]',
      '[data-agy-management-page]',
      '[data-testid="floating-composer"]',
      '[data-testid="plugins-sidebar-section"]',
    ],
  });

  function queryFirst(selectors) {
    if (typeof document === 'undefined') return null;
    for (const sel of selectors) {
      try {
        const el = document.querySelector(sel);
        if (el) return { el, selector: sel };
      } catch (_) {}
    }
    return null;
  }

  function inspectDomContracts() {
    const zones = {};
    const degradedZones = [];
    for (const key of ['shell', 'titlebar', 'sidebarSplit', 'mainBody', 'composer']) {
      const hit = queryFirst(ZONES[key]);
      zones[key] = { present: Boolean(hit), matchedSelector: hit ? hit.selector : '' };
      if (!hit) degradedZones.push(key);
    }
    const protectedPresent = [];
    if (typeof document !== 'undefined') {
      for (const sel of ZONES.protectedSurfaces) {
        try {
          if (document.querySelector(sel)) protectedPresent.push(sel);
        } catch (_) {}
      }
    }
    return {
      healthy: degradedZones.length === 0,
      zones,
      degradedZones,
      protectedPresent,
      coexistenceRootAttr: 'data-agy-ext-root="antigravity-cockpit"',
    };
  }

  function hasLiveBlurOnScrollers() {
    if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') return 0;
    let count = 0;
    for (const el of document.querySelectorAll('*')) {
      const cs = getComputedStyle(el);
      if ((cs.overflowY === 'auto' || cs.overflowY === 'scroll') && cs.backdropFilter && cs.backdropFilter !== 'none' && cs.backdropFilter.includes('blur')) {
        count++;
      }
    }
    return count;
  }

  if (typeof window !== 'undefined') {
    window.__AGY_COCKPIT_DOM__ = Object.freeze({ ZONES, queryFirst, inspectDomContracts, hasLiveBlurOnScrollers });
  }
})();
