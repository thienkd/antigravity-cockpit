'use strict';

/**
 * `.agytheme` v3.0 & v2.0 Pack Verifier, Security Sanitizer & Opt-In Update Checker.
 * Enforces: Prototype-Pollution Stripping, Magic-Byte Image/GLB Checks,
 * SVG XSS Guard, CSS Value Allowlist, and `AGY_OFFLINE_ONLY=1` hard kill-switch.
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const https = require('node:https');
const path = require('node:path');
const {
  getPluginVersion,
  isOfflineOnly,
  isPlainObject,
  isSafeLocalRegularFile,
  readConfig,
  readJsonSafe,
  resolveRuntimePaths,
  stripProtoKeys,
  writeFileAtomicSync,
} = require('./paths_config');

const MAX_PACK_BYTES = 25 * 1024 * 1024;
const MAX_ASSET_BYTES = 8 * 1024 * 1024;
const MAX_THEMES_PER_PACK = 32;
const GITHUB_REPO = 'thienkd/antigravity-cockpit';

function detectMagicMime(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4) return '';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) return 'image/gif';
  if (buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
    return 'image/webp';
  }
  if (buf.subarray(0, 4).toString('ascii') === 'glTF') return 'model/gltf-binary';
  const head = buf.subarray(0, 256).toString('utf8').trimStart();
  if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) return 'image/svg+xml';
  return '';
}

function sanitizeSvgMarkup(rawSvg) {
  let svg = String(rawSvg || '').replace(/^\uFEFF/, '');
  // Reject or strip dangerous SVG attack vectors
  svg = svg.replace(/<\?xml-stylesheet[\s\S]*?\?>/gi, '');
  svg = svg.replace(/<!\[CDATA\[[\s\S]*?\]\]>/gi, '');
  svg = svg.replace(/<script\b[\s\S]*?<\/script>/gi, '');
  svg = svg.replace(/<foreignObject\b[\s\S]*?<\/foreignObject>/gi, '');
  svg = svg.replace(/<(iframe|object|embed|audio|video|canvas)\b[\s\S]*?(?:<\/\1>|\/?>)/gi, '');
  svg = svg.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, (m) => (/@import|expression\s*\(|javascript:/i.test(m) ? '' : m));
  svg = svg.replace(/<set\b[^>]*attributeName\s*=\s*["']?on[a-z]+[\s\S]*?\/?>/gi, '');
  svg = svg.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  svg = svg.replace(/(?:xlink:)?href\s*=\s*(["'])\s*(?:javascript:|vbscript:|https?:|\/\/)[^"']*\1/gi, '');
  return svg.trim();
}

function sanitizeCssToken(val) {
  const s = String(val || '').trim();
  if (!s || s.length > 180) return '';
  if (/[;{}<>`\\]|javascript:|expression\s*\(|@import|url\s*\(/i.test(s)) return '';
  return s;
}

function sanitizeDataUriAsset(uri) {
  const s = String(uri || '').trim();
  if (!s) return '';
  const m = s.match(/^data:(image\/(?:png|jpeg|webp|gif|svg\+xml)|model\/gltf-binary);base64,([A-Za-z0-9+/=\s]+)$/);
  if (!m) return '';
  const declaredMime = m[1];
  const buf = Buffer.from(m[2].replace(/\s+/g, ''), 'base64');
  if (buf.length === 0 || buf.length > MAX_ASSET_BYTES) return '';
  const magic = detectMagicMime(buf);
  if (!magic) return '';
  if (declaredMime === 'image/svg+xml') {
    if (magic !== 'image/svg+xml') return '';
    const cleanedSvg = sanitizeSvgMarkup(buf.toString('utf8'));
    if (!cleanedSvg.includes('<svg')) return '';
    return `data:image/svg+xml;base64,${Buffer.from(cleanedSvg, 'utf8').toString('base64')}`;
  }
  if (magic !== declaredMime) return '';
  return `data:${declaredMime};base64,${buf.toString('base64')}`;
}

function sanitizeThemeEntry(rawTheme, packId) {
  if (!isPlainObject(rawTheme)) return null;
  const idRaw = String(rawTheme.id || rawTheme.name || '').trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  if (!idRaw) return null;
  const name = String(rawTheme.name || idRaw).trim().slice(0, 80);
  const rawTokens = isPlainObject(rawTheme.tokens) ? rawTheme.tokens : rawTheme;
  const tokens = {};
  const tokenKeys = [
    'primary', 'secondary', 'accent', 'overlayRgb', 'bg', 'pureBg', 'cardBg',
    'sidebarBg', 'headerBg', 'aiCardBg', 'inputCardBg', 'userBubble', 'modalBg',
    'codeBg', 'borderColor', 'glow', 'textMain', 'textMuted',
  ];
  for (const k of tokenKeys) {
    const clean = sanitizeCssToken(rawTokens[k]);
    if (clean) tokens[k] = clean;
  }
  if (!tokens.primary) tokens.primary = '#38bdf8';
  if (!tokens.secondary) tokens.secondary = '#818cf8';
  if (!tokens.accent) tokens.accent = tokens.primary;
  if (!tokens.textMain) tokens.textMain = '#f8fafc';
  if (!tokens.textMuted) tokens.textMuted = '#94a3b8';
  if (Number.isFinite(Number(rawTokens.defaultDimming))) {
    tokens.defaultDimming = Math.max(0, Math.min(90, Math.round(Number(rawTokens.defaultDimming))));
  } else {
    tokens.defaultDimming = 40;
  }

  let wallpaper = '';
  if (typeof rawTheme.wallpaper === 'string' && rawTheme.wallpaper.startsWith('data:')) {
    wallpaper = sanitizeDataUriAsset(rawTheme.wallpaper);
  }

  let companion = null;
  if (isPlainObject(rawTheme.companion)) {
    const c = rawTheme.companion;
    const sprite = typeof c.sprite === 'string' && c.sprite.startsWith('data:') ? sanitizeDataUriAsset(c.sprite) : '';
    const model3d = typeof c.model3d === 'string' && c.model3d.startsWith('data:') ? sanitizeDataUriAsset(c.model3d) : '';
    const quotes = {};
    if (isPlainObject(c.quotes)) {
      for (const lang of ['en', 'vi', 'ja']) {
        if (!isPlainObject(c.quotes[lang])) continue;
        quotes[lang] = {};
        for (const cat of ['ambient', 'working', 'done', 'pout', 'sleep']) {
          if (Array.isArray(c.quotes[lang][cat])) {
            quotes[lang][cat] = c.quotes[lang][cat]
              .map((q) => String(q || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 180))
              .filter(Boolean)
              .slice(0, 16);
          }
        }
      }
    }
    companion = {
      id: String(c.id || idRaw).replace(/[^a-z0-9_-]+/gi, '').slice(0, 40) || idRaw,
      name: String(c.name || name).trim().slice(0, 60),
      mode: ['2d', 'live2d', '3d'].includes(c.mode) ? c.mode : 'live2d',
      sprite,
      model3d,
      quotes,
    };
  }

  return {
    id: idRaw.slice(0, 64),
    packId,
    name,
    mode: rawTheme.mode === 'light' ? 'light' : 'dark',
    concept: String(rawTheme.concept || '').trim().slice(0, 140),
    fxPreset: String(rawTheme.fxPreset || rawTheme.fxMode || 'mist').replace(/[^a-z0-9_-]+/gi, '').slice(0, 32) || 'mist',
    personaId: String(rawTheme.personaId || 'neutral').replace(/[^a-z0-9_-]+/gi, '').toLowerCase().slice(0, 32) || 'neutral',
    wallpaper,
    companion,
    tokens,
  };
}

function validateAndNormalizePack(rawObj) {
  const clean = stripProtoKeys(rawObj);
  if (!isPlainObject(clean)) {
    return { ok: false, error: 'Pack payload must be a JSON object' };
  }
  const schema = String(clean.schema || '').trim();
  if (schema !== 'agytheme/3.0' && schema !== 'agytheme/2.0') {
    return { ok: false, error: `Unsupported .agytheme schema: "${schema || 'missing'}" (expected agytheme/3.0 or agytheme/2.0)` };
  }
  const id = String(clean.id || '').trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  if (!id || id.length > 64) {
    return { ok: false, error: 'Invalid pack id' };
  }
  const rawThemes = Array.isArray(clean.themes)
    ? clean.themes
    : (isPlainObject(clean.theme) ? [clean.theme] : []);
  if (rawThemes.length === 0) {
    return { ok: false, error: 'Pack contains no valid themes' };
  }
  const themes = [];
  for (const rt of rawThemes.slice(0, MAX_THEMES_PER_PACK)) {
    const t = sanitizeThemeEntry(rt, id);
    if (t) themes.push(t);
  }
  if (themes.length === 0) {
    return { ok: false, error: 'All themes in pack failed security validation' };
  }

  const normalized = {
    schema: 'agytheme/3.0',
    id,
    name: String(clean.name || id).trim().slice(0, 96),
    version: String(clean.version || '1.0.0').trim().slice(0, 32),
    license: String(clean.license || 'MIT').trim().slice(0, 80),
    description: String(clean.description || '').trim().slice(0, 240),
    themes,
  };
  const jsonText = JSON.stringify(normalized);
  const sha256 = crypto.createHash('sha256').update(jsonText, 'utf8').digest('hex');
  return { ok: true, pack: { ...normalized, sha256 } };
}

function installPackFromFile(filePath, env = process.env) {
  if (!isSafeLocalRegularFile(filePath)) {
    return { ok: false, error: 'Rejected non-regular, missing, symlink, or UNC file path' };
  }
  const st = fs.statSync(filePath);
  if (st.size <= 0 || st.size > MAX_PACK_BYTES) {
    return { ok: false, error: `Pack file exceeds 25 MB safety limit (${st.size} B)` };
  }
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
  } catch (err) {
    return { ok: false, error: `Invalid JSON: ${err.message}` };
  }
  return installPackObject(parsed, env);
}

function installPackObject(rawObj, env = process.env) {
  const res = validateAndNormalizePack(rawObj);
  if (!res.ok) return res;
  const { packsDir } = resolveRuntimePaths(env);
  const targetDir = path.join(packsDir, res.pack.id);
  const manifestPath = path.join(targetDir, 'pack.json');
  writeFileAtomicSync(manifestPath, JSON.stringify(res.pack, null, 2) + '\n', 0o600);
  return { ok: true, pack: res.pack, installedPath: manifestPath };
}

function loadBuiltinPack(env = process.env) {
  const { builtinThemesPath } = resolveRuntimePaths(env);
  const raw = readJsonSafe(builtinThemesPath, { themes: [] });
  const res = validateAndNormalizePack(raw);
  return res.ok ? res.pack : { id: 'builtin-cockpit-mit', name: 'Built-in', version: '1.0.0', license: 'MIT', themes: [] };
}

function listInstalledPacks(env = process.env) {
  const { packsDir } = resolveRuntimePaths(env);
  const packs = [loadBuiltinPack(env)];
  if (!fs.existsSync(packsDir)) return packs;
  try {
    for (const entry of fs.readdirSync(packsDir, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      const p = readJsonSafe(path.join(packsDir, entry.name, 'pack.json'));
      if (p && p.id && Array.isArray(p.themes)) {
        packs.push(p);
      }
    }
  } catch (_) {}
  return packs;
}

function listAllThemes(env = process.env) {
  const packs = listInstalledPacks(env);
  const themes = [];
  for (const pack of packs) {
    for (const t of pack.themes || []) {
      themes.push({ ...t, packId: pack.id, packName: pack.name, packLicense: pack.license });
    }
  }
  const cfg = readConfig(env);
  for (const [fid, ft] of Object.entries(cfg.forgedThemes || {})) {
    const clean = sanitizeThemeEntry({ ...ft, id: fid }, 'user-forged');
    if (clean) themes.push({ ...clean, packName: 'Forged Studio', packLicense: 'User Local' });
  }
  return themes;
}

function checkLatestCockpitRelease({ explicitOptIn = false, env = process.env } = {}) {
  const cfg = readConfig(env);
  const currentVersion = getPluginVersion();
  if (!explicitOptIn || isOfflineOnly(cfg, env)) {
    return Promise.resolve({
      ok: true,
      status: isOfflineOnly(cfg, env) ? 'offline_only' : 'skipped_local_first',
      currentVersion,
      latestVersion: currentVersion,
      updateAvailable: false,
      releaseUrl: '',
    });
  }
  return new Promise((resolve) => {
    const req = https.get(
      `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`,
      {
        agent: false,
        timeout: 6000,
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'antigravity-cockpit-optin-check/1.0',
        },
      },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          resolve({ ok: true, status: `http_${res.statusCode}`, currentVersion, latestVersion: currentVersion, updateAvailable: false, releaseUrl: '' });
          return;
        }
        let raw = '';
        res.setEncoding('utf8');
        res.on('data', (c) => {
          raw += c;
          if (raw.length > 512 * 1024) res.destroy();
        });
        res.on('end', () => {
          try {
            const rel = JSON.parse(raw);
            const latestTag = String(rel.tag_name || '').replace(/^v/i, '').trim();
            const url = String(rel.html_url || '');
            const validUrl = url.startsWith(`https://github.com/${GITHUB_REPO}/releases/tag/`);
            const newer = Boolean(latestTag && validUrl && latestTag !== currentVersion);
            resolve({
              ok: true,
              status: 'checked',
              currentVersion,
              latestVersion: latestTag || currentVersion,
              updateAvailable: newer,
              releaseUrl: validUrl ? url : '',
            });
          } catch (_) {
            resolve({ ok: false, status: 'parse_error', currentVersion, latestVersion: currentVersion, updateAvailable: false, releaseUrl: '' });
          }
        });
      }
    );
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve({ ok: false, status: 'network_error', currentVersion, latestVersion: currentVersion, updateAvailable: false, releaseUrl: '' }));
  });
}

module.exports = {
  MAX_PACK_BYTES,
  detectMagicMime,
  sanitizeSvgMarkup,
  sanitizeCssToken,
  sanitizeDataUriAsset,
  validateAndNormalizePack,
  installPackFromFile,
  installPackObject,
  loadBuiltinPack,
  listInstalledPacks,
  listAllThemes,
  checkLatestCockpitRelease,
};
