/* engine/cinema_director.js — 1-Click Privacy Shield (Alt+Shift+P) & 15s Showcase Director (Alt+Shift+C) */
(function initCockpitCinema() {
  'use strict';
  let privacyOn = false;
  let strictOn = false;
  let showcaseTimer = null;

  function setPrivacyShield(on, strict) {
    privacyOn = Boolean(on);
    if (typeof strict === 'boolean') strictOn = strict;
    if (typeof document !== 'undefined' && document.body) {
      document.body.setAttribute('data-agy-cockpit-privacy', privacyOn ? '1' : '0');
      document.body.setAttribute('data-agy-cockpit-strict', strictOn ? '1' : '0');
    }
    return { privacyOn, strictOn };
  }

  function togglePrivacyShield() {
    return setPrivacyShield(!privacyOn, strictOn);
  }

  function stopShowcase() {
    if (showcaseTimer) {
      clearTimeout(showcaseTimer);
      showcaseTimer = null;
    }
  }

  function startShowcase(themes, onApplyTheme, onDone) {
    stopShowcase();
    const prevPrivacy = privacyOn;
    setPrivacyShield(true, false);
    const list = Array.isArray(themes) && themes.length ? themes.slice(0, 4) : [];
    let idx = 0;
    const step = () => {
      if (idx >= list.length) {
        setPrivacyShield(prevPrivacy, strictOn);
        showcaseTimer = null;
        if (typeof onDone === 'function') onDone();
        return;
      }
      if (typeof onApplyTheme === 'function') onApplyTheme(list[idx]);
      idx++;
      showcaseTimer = setTimeout(step, 3500);
    };
    step();
    return true;
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('keydown', (ev) => {
      if (ev.altKey && ev.shiftKey && String(ev.key).toLowerCase() === 'p') {
        ev.preventDefault();
        togglePrivacyShield();
      } else if (ev.key === 'Escape') {
        stopShowcase();
      }
    });
    window.__AGY_COCKPIT_CINEMA__ = Object.freeze({
      setPrivacyShield,
      togglePrivacyShield,
      startShowcase,
      stopShowcase,
      getState: () => ({ privacyOn, strictOn, showcaseActive: Boolean(showcaseTimer) }),
    });
  }
})();
