/* engine/bio_audio.js — 0 KB Mathematical WebAudio Chimes & Circadian Retinal Guard */
(function initCockpitBioAudio() {
  'use strict';
  let audioCtx = null;
  let enabled = true;

  function ensureAudioCtx() {
    if (!enabled || typeof window === 'undefined') return null;
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return null;
    if (!audioCtx) audioCtx = new Ctor();
    if (audioCtx.state === 'suspended' && typeof audioCtx.resume === 'function') {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  function playCompletionChime(durationMs) {
    // Only chime for non-trivial tasks (>= 12s) to avoid alert fatigue
    if (!enabled || (Number(durationMs) || 0) < 12000) return false;
    const ctx = ensureAudioCtx();
    if (!ctx) return false;
    const now = ctx.currentTime;
    // Pentatonic C5-D5-G5 soft plucked chime (0 KB external audio)
    [523.25, 587.33, 783.99].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.11);
      gain.gain.setValueAtTime(0.001, now + idx * 0.11);
      gain.gain.exponentialRampToValueAtTime(0.06, now + idx * 0.11 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.11 + 0.85);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.11);
      osc.stop(now + idx * 0.11 + 0.9);
    });
    return true;
  }

  function getCircadianTint(hour) {
    const h = Number.isFinite(hour) ? hour : new Date().getHours();
    if (h >= 1 && h < 5) return 'rgba(245, 158, 11, 0.06)';
    if (h === 5 || h === 6) return 'rgba(251, 146, 60, 0.05)';
    return '';
  }

  if (typeof window !== 'undefined') {
    window.__AGY_COCKPIT_AUDIO__ = Object.freeze({
      setEnabled: (v) => { enabled = Boolean(v); },
      isEnabled: () => enabled,
      playCompletionChime,
      getCircadianTint,
    });
  }
})();
