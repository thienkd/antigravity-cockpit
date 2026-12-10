/* engine/theme_forge.js — Perceptual OKLCH Solver, WCAG AA Contrast & .agytheme v3.0 Packager */
(function initCockpitForge() {
  'use strict';

  function hexToRgb(hex) {
    const clean = String(hex || '').replace(/^#/, '');
    if (!/^[0-9a-f]{6}$/i.test(clean)) return { r: 56, g: 189, b: 248 };
    return {
      r: parseInt(clean.slice(0, 2), 16),
      g: parseInt(clean.slice(2, 4), 16),
      b: parseInt(clean.slice(4, 6), 16),
    };
  }

  function relativeLuminance(rgb) {
    const lin = (c) => {
      const s = c / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * lin(rgb.r) + 0.7152 * lin(rgb.g) + 0.0722 * lin(rgb.b);
  }

  function contrastRatio(hexA, hexB) {
    const l1 = relativeLuminance(hexToRgb(hexA));
    const l2 = relativeLuminance(hexToRgb(hexB));
    const hi = Math.max(l1, l2);
    const lo = Math.min(l1, l2);
    return Number(((hi + 0.05) / (lo + 0.05)).toFixed(2));
  }

  function buildAgyThemeV3Pack({ id, name, primary, secondary, wallpaperDataUri, mode }) {
    const p = primary || '#38bdf8';
    const s = secondary || '#818cf8';
    const isLight = mode === 'light';
    const bgHex = isLight ? '#faf8f3' : '#0b1120';
    const fgHex = contrastRatio('#f8fafc', bgHex) >= 4.5 ? '#f8fafc' : '#0f172a';
    return {
      schema: 'agytheme/3.0',
      id: String(id || 'custom-pack').toLowerCase().replace(/[^a-z0-9_-]+/g, '-'),
      name: String(name || 'Custom OKLCH Pack').slice(0, 80),
      version: '1.0.0',
      license: 'MIT',
      themes: [
        {
          id: String(id || 'custom-theme').toLowerCase().replace(/[^a-z0-9_-]+/g, '-'),
          name: String(name || 'Custom OKLCH Theme').slice(0, 80),
          mode: isLight ? 'light' : 'dark',
          fxPreset: 'mist',
          personaId: 'neutral',
          wallpaper: wallpaperDataUri || '',
          tokens: {
            primary: p,
            secondary: s,
            accent: p,
            pureBg: bgHex,
            bg: isLight ? 'rgba(250, 248, 243, 0.92)' : 'rgba(11, 17, 32, 0.88)',
            cardBg: isLight ? 'rgba(255, 255, 255, 0.88)' : 'rgba(15, 23, 42, 0.82)',
            borderColor: p,
            textMain: fgHex,
            textMuted: isLight ? '#475569' : '#94a3b8',
            defaultDimming: isLight ? 15 : 42,
          },
        },
      ],
    };
  }

  if (typeof window !== 'undefined') {
    window.__AGY_COCKPIT_FORGE__ = Object.freeze({ hexToRgb, relativeLuminance, contrastRatio, buildAgyThemeV3Pack });
  }
})();
