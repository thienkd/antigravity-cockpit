/* engine/companion_runtime.js — Data-Driven Companion SDK for .agytheme v3.0 Packs */
(function initCockpitCompanion() {
  'use strict';
  const ROOT_ID = 'agy-cockpit-companion';
  let activeCompanion = null;
  let state = { mood: 'idle', pose: 'ready', lastInteractionMs: Date.now() };

  function pickQuote(companion, category, lang) {
    if (!companion || !companion.quotes) return '';
    const langPack = companion.quotes[lang] || companion.quotes.en || companion.quotes.vi || {};
    const list = langPack[category] || langPack.ambient || [];
    if (!Array.isArray(list) || list.length === 0) return '';
    return String(list[Math.floor(Math.random() * list.length)] || '');
  }

  function computeScheduledPose(nowMs, isWorking) {
    if (isWorking) return 'working';
    const idleSec = (nowMs - state.lastInteractionMs) / 1000;
    if (idleSec >= 180) return 'sleep';
    if (idleSec >= 60) return 'pout';
    return 'idle';
  }

  function mountCompanion(companion, cfg) {
    activeCompanion = companion || null;
    if (typeof document === 'undefined' || !document.body) return null;
    let el = document.getElementById(ROOT_ID);
    if (!activeCompanion || (cfg && cfg.companionEnabled === false) || (cfg && cfg.focusMode)) {
      if (el) el.remove();
      return null;
    }
    if (!el) {
      el = document.createElement('div');
      el.id = ROOT_ID;
      el.setAttribute('data-agy-ext-root', 'antigravity-cockpit');
      el.style.cssText = 'position:fixed;bottom:48px;right:16px;z-index:9988;display:flex;flex-direction:column;align-items:flex-end;gap:4px;pointer-events:auto;';
      document.body.appendChild(el);
    }
    el.textContent = '';

    const bubble = document.createElement('div');
    bubble.className = 'agy-cockpit-companion-bubble';
    bubble.style.cssText = 'max-width:220px;padding:5px 9px;border-radius:10px;background:var(--agy-cockpit-card,rgba(15,23,42,.92));border:1px solid var(--agy-cockpit-border,rgba(56,189,248,.3));color:var(--agy-cockpit-fg,#f8fafc);font:11.5px/1.35 system-ui,sans-serif;';
    const lang = window.__AGY_COCKPIT_I18N__ ? window.__AGY_COCKPIT_I18N__.getLang() : 'en';
    bubble.textContent = pickQuote(activeCompanion, state.mood, lang) || activeCompanion.name || 'Companion';
    el.appendChild(bubble);

    if (activeCompanion.sprite && window.__AGY_COCKPIT_SEC__) {
      const safeSrc = window.__AGY_COCKPIT_SEC__.sanitizeCssUrl(activeCompanion.sprite);
      if (safeSrc) {
        const img = document.createElement('img');
        img.src = safeSrc;
        img.alt = activeCompanion.name || 'Companion';
        img.style.cssText = 'width:76px;height:76px;object-fit:contain;cursor:pointer;';
        img.addEventListener('click', () => {
          state.lastInteractionMs = Date.now();
          state.mood = 'done';
          bubble.textContent = pickQuote(activeCompanion, 'ambient', lang) || activeCompanion.name;
        });
        el.appendChild(img);
      }
    }
    return el;
  }

  function updateActivity(isWorking) {
    state.pose = computeScheduledPose(Date.now(), Boolean(isWorking));
    state.mood = isWorking ? 'working' : state.pose;
    return { ...state };
  }

  if (typeof window !== 'undefined') {
    window.__AGY_COCKPIT_COMPANION__ = Object.freeze({
      mountCompanion,
      updateActivity,
      computeScheduledPose,
      getState: () => ({ ...state, activeId: activeCompanion ? activeCompanion.id : '' }),
    });
  }
})();
