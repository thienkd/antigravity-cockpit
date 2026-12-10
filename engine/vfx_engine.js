/* engine/vfx_engine.js — 60/120fps GPU-Throttled Canvas FX + Eco-Battery Arbiter */
(function initCockpitVfx() {
  'use strict';
  const CANVAS_ID = 'agy-cockpit-vfx-canvas';
  let rafId = 0;
  let paused = false;
  let activePreset = 'mist';
  let density = 70;
  let particles = [];

  function shouldPause() {
    if (typeof document !== 'undefined' && document.hidden) return true;
    if (typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      return true;
    }
    return paused || activePreset === 'none' || density <= 0;
  }

  function initParticles(w, h) {
    const count = Math.max(0, Math.min(80, Math.round((density / 100) * 42)));
    particles = [];
    for (let i = 0; i < count; i++) {
      particles.push({
        x: Math.random() * (w || 1280),
        y: Math.random() * (h || 720),
        r: 1.2 + Math.random() * 2.4,
        vx: (Math.random() - 0.5) * 0.4,
        vy: activePreset === 'embers' ? -(0.3 + Math.random() * 0.6) : 0.15 + Math.random() * 0.45,
        a: 0.18 + Math.random() * 0.45,
      });
    }
  }

  function start(preset, fxDensity) {
    activePreset = String(preset || 'mist');
    density = Number.isFinite(Number(fxDensity)) ? Math.max(0, Math.min(100, Number(fxDensity))) : 70;
    if (typeof document === 'undefined' || !document.body) return;
    let cv = document.getElementById(CANVAS_ID);
    if (!cv) {
      cv = document.createElement('canvas');
      cv.id = CANVAS_ID;
      cv.setAttribute('data-agy-ext-root', 'antigravity-cockpit');
      cv.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:1;opacity:0.65;';
      document.body.appendChild(cv);
    }
    cv.width = window.innerWidth || 1280;
    cv.height = window.innerHeight || 720;
    initParticles(cv.width, cv.height);
    if (rafId) cancelAnimationFrame(rafId);

    const tick = () => {
      if (shouldPause()) {
        rafId = 0;
        return;
      }
      const ctx = cv.getContext('2d');
      if (ctx) {
        ctx.clearRect(0, 0, cv.width, cv.height);
        const color = getComputedStyle(document.documentElement).getPropertyValue('--agy-cockpit-primary').trim() || '#38bdf8';
        for (const p of particles) {
          p.x += p.vx;
          p.y += p.vy;
          if (p.y > cv.height) p.y = 0;
          if (p.y < 0) p.y = cv.height;
          if (p.x > cv.width) p.x = 0;
          if (p.x < 0) p.x = cv.width;
          ctx.globalAlpha = p.a;
          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      rafId = requestAnimationFrame(tick);
    };
    if (!shouldPause()) rafId = requestAnimationFrame(tick);
  }

  function setPaused(p) {
    paused = Boolean(p);
    if (paused && rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    } else if (!paused && !rafId) {
      start(activePreset, density);
    }
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => setPaused(document.hidden));
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('blur', () => setPaused(true));
    window.addEventListener('focus', () => setPaused(false));
    window.__AGY_COCKPIT_VFX__ = Object.freeze({ start, setPaused, isPaused: shouldPause });
  }
})();
