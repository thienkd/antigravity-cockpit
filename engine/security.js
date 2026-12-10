/* engine/security.js — Closure Vault & XSS/CSS/Prototype-Pollution Guards */
(function initCockpitSecurity(boot) {
  'use strict';
  const SECRET_TOKEN = boot && typeof boot.token === 'string' ? boot.token : '';
  const ASSET_BASE = boot && typeof boot.assetBase === 'string' ? boot.assetBase : '';
  const DANGEROUS = new Set([
    '__proto__', 'constructor', 'prototype', 'toString', 'valueOf',
    'hasOwnProperty', 'isPrototypeOf', 'propertyIsEnumerable', 'toLocaleString',
  ]);

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function stripProtoKeys(val, depth) {
    const d = depth || 0;
    if (d > 10 || val === null || typeof val !== 'object') return val;
    if (Array.isArray(val)) return val.slice(0, 200).map((x) => stripProtoKeys(x, d + 1));
    const out = Object.create(null);
    for (const k of Object.keys(val)) {
      if (DANGEROUS.has(k)) continue;
      out[k] = stripProtoKeys(val[k], d + 1);
    }
    return Object.assign({}, out);
  }

  function sanitizeCssValue(val) {
    const s = String(val == null ? '' : val).trim();
    if (!s || s.length > 260) return '';
    if (/[;{}<>`"']|javascript:|expression\s*\(|@import|url\s*\(|-moz-element|image-set|cross-fade/i.test(s)) {
      return '';
    }
    return s;
  }

  function sanitizeSvgMarkup(raw) {
    let s = String(raw == null ? '' : raw).replace(/^\uFEFF/, '');
    s = s.replace(/<\?xml-stylesheet[\s\S]*?\?>/gi, '');
    s = s.replace(/<!\[CDATA\[[\s\S]*?\]\]>/gi, '');
    s = s.replace(/<script\b[\s\S]*?<\/script>/gi, '');
    s = s.replace(/<foreignObject\b[\s\S]*?<\/foreignObject>/gi, '');
    s = s.replace(/<(iframe|object|embed|audio|video|canvas)\b[\s\S]*?(?:<\/\1>|\/?>)/gi, '');
    s = s.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, (m) => (/@import|expression\s*\(|javascript:/i.test(m) ? '' : m));
    s = s.replace(/<set\b[^>]*attributeName\s*=\s*["']?on[a-z]+[\s\S]*?\/?>/gi, '');
    s = s.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
    s = s.replace(/(?:xlink:)?href\s*=\s*(["'])\s*(?:javascript:|vbscript:|https?:|\/\/)[^"']*\1/gi, '');
    return s.trim();
  }

  function sanitizeCssUrl(rawUrl) {
    const s = String(rawUrl == null ? '' : rawUrl).trim();
    if (!s || /["'<>\\]|javascript:|vbscript:/i.test(s)) return '';
    if (/^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(s)) return s;
    if (ASSET_BASE && s.startsWith(ASSET_BASE)) return s;
    return '';
  }

  function fetchSecure(relPath, opts) {
    if (!ASSET_BASE || !SECRET_TOKEN) return Promise.reject(new Error('No daemon bridge'));
    const headers = Object.assign({}, (opts && opts.headers) || {}, { 'X-Agy-Token': SECRET_TOKEN });
    return fetch(ASSET_BASE.replace(/\/$/, '') + relPath, Object.assign({}, opts || {}, { headers }));
  }

  const api = Object.freeze({
    escapeHtml,
    stripProtoKeys,
    sanitizeCssValue,
    sanitizeSvgMarkup,
    sanitizeCssUrl,
    getAssetBase: () => ASSET_BASE,
    hasBridge: () => Boolean(ASSET_BASE && SECRET_TOKEN),
    fetchSecure,
  });

  if (typeof window !== 'undefined') {
    Object.defineProperty(window, '__AGY_COCKPIT_SEC__', {
      value: api,
      writable: false,
      configurable: false,
      enumerable: true,
    });
  }
})(typeof __AGY_COCKPIT_BOOT__ !== 'undefined' ? __AGY_COCKPIT_BOOT__ : null);
