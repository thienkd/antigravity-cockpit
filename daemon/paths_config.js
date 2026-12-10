'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT_DIR = path.resolve(__dirname, '..');

const DANGEROUS_KEYS = new Set([
  '__proto__',
  'constructor',
  'prototype',
  'toString',
  'valueOf',
  'hasOwnProperty',
  'isPrototypeOf',
  'propertyIsEnumerable',
  'toLocaleString',
  '__defineGetter__',
  '__defineSetter__',
  '__lookupGetter__',
  '__lookupSetter__',
]);

const DEFAULT_CONFIG = Object.freeze({
  themeId: 'aurora-borealis',
  activePackId: 'builtin-cockpit-mit',
  uiLang: 'auto',
  aiPersonaMode: 'off',
  personaId: 'neutral',
  swarmPersonaMode: 'visual_only',
  focusMode: false,
  privacyShield: false,
  strictRedact: false,
  offlineOnly: false,
  composerBeam: true,
  sidebarPulse: true,
  bioAudio: true,
  circadianGuard: true,
  companionEnabled: true,
  fxDensity: 70,
  dimming: 38,
  activeWorkspace: '',
  workspaceProfiles: {},
  forgedThemes: {},
});

function resolveRuntimePaths(env = process.env) {
  const home = env.AGY_HOME_DIR ? path.resolve(env.AGY_HOME_DIR) : os.homedir();
  const agyBase = env.AGY_APP_DATA_DIR
    ? path.resolve(env.AGY_APP_DATA_DIR)
    : path.join(home, '.gemini', 'antigravity');
  const cliBase = env.ANTIGRAVITY_CLI_DATA_DIR
    ? path.resolve(env.ANTIGRAVITY_CLI_DATA_DIR)
    : path.join(home, '.gemini', 'antigravity-cli');
  const dataDir = env.AGY_COCKPIT_DATA_DIR
    ? path.resolve(env.AGY_COCKPIT_DATA_DIR)
    : path.join(agyBase, 'plugin_data', 'antigravity-cockpit');

  return {
    rootDir: ROOT_DIR,
    home,
    agyBase,
    cliBase,
    brainDir: env.AGY_BRAIN_DIR ? path.resolve(env.AGY_BRAIN_DIR) : path.join(agyBase, 'brain'),
    cliBrainDir: path.join(cliBase, 'brain'),
    dataDir,
    configPath: env.AGY_COCKPIT_CONFIG_PATH
      ? path.resolve(env.AGY_COCKPIT_CONFIG_PATH)
      : path.join(dataDir, 'config.json'),
    packsDir: path.join(dataDir, 'packs'),
    pidFile: env.AGY_COCKPIT_PID_FILE
      ? path.resolve(env.AGY_COCKPIT_PID_FILE)
      : path.join(dataDir, 'daemon.pid'),
    logFile: path.join(dataDir, 'daemon.log'),
    hookActivityPath: path.join(dataDir, 'hook_activity.json'),
    personaHintPath: path.join(dataDir, 'persona_hint.json'),
    customQuotesPath: path.join(dataDir, 'custom-quotes.json'),
    payloadPath: path.join(ROOT_DIR, 'dist', 'cockpit_payload.js'),
    builtinThemesPath: path.join(ROOT_DIR, 'packs', 'builtin', 'themes.json'),
    builtinPersonasPath: path.join(ROOT_DIR, 'packs', 'builtin', 'personas.json'),
  };
}

function stripProtoKeys(val, depth = 0) {
  if (depth > 12 || val === null || typeof val !== 'object') return val;
  if (Array.isArray(val)) {
    return val.slice(0, 250).map((item) => stripProtoKeys(item, depth + 1));
  }
  const out = Object.create(null);
  for (const [k, v] of Object.entries(val)) {
    if (DANGEROUS_KEYS.has(k)) continue;
    out[k] = stripProtoKeys(v, depth + 1);
  }
  return Object.assign({}, out);
}

function isPlainObject(v) {
  return Boolean(v && typeof v === 'object' && !Array.isArray(v));
}

function writeFileAtomicSync(filePath, content, mode = 0o600) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(tmp, content, { encoding: 'utf8', mode });
    fs.renameSync(tmp, filePath);
  } catch (err) {
    try { fs.unlinkSync(tmp); } catch (_) {}
    throw err;
  }
}

function readJsonSafe(filePath, fallback = null) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
    return stripProtoKeys(JSON.parse(raw));
  } catch (_) {
    return fallback;
  }
}

function isUncOrDevicePath(rawPath) {
  const s = String(rawPath || '').trim();
  if (!s || s.includes('\0')) return true;
  if (s.startsWith('\\\\') || s.startsWith('//')) return true;
  if (/^\\\\[.?]\\/.test(s)) return true;
  return false;
}

function isSafeLocalRegularFile(rawPath) {
  if (isUncOrDevicePath(rawPath)) return false;
  try {
    const st = fs.lstatSync(rawPath);
    return st.isFile() && !st.isSymbolicLink();
  } catch (_) {
    return false;
  }
}

function isOfflineOnly(cfg = null, env = process.env) {
  if (String(env.AGY_OFFLINE_ONLY || '').trim() === '1') return true;
  if (cfg && cfg.offlineOnly === true) return true;
  return false;
}

function getPluginVersion() {
  const pkg = readJsonSafe(path.join(ROOT_DIR, 'package.json'));
  if (pkg && typeof pkg.version === 'string' && pkg.version.trim()) {
    return pkg.version.trim();
  }
  return '1.0.0';
}

function sanitizeWorkspaceKey(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const base = path.basename(s.replace(/[\\/]+$/, ''));
  return base.replace(/[^\w.\-@ ]+/g, '').trim().slice(0, 80);
}

function sanitizeConfig(raw) {
  const src = isPlainObject(raw) ? stripProtoKeys(raw) : {};
  const merged = { ...DEFAULT_CONFIG };
  if (typeof src.themeId === 'string' && /^[a-z0-9][a-z0-9_-]{0,63}$/i.test(src.themeId.trim())) {
    merged.themeId = src.themeId.trim();
  }
  if (typeof src.activePackId === 'string' && /^[a-z0-9][a-z0-9_-]{0,63}$/i.test(src.activePackId.trim())) {
    merged.activePackId = src.activePackId.trim();
  }
  if (['auto', 'en', 'vi', 'ja'].includes(String(src.uiLang || '').toLowerCase())) {
    merged.uiLang = String(src.uiLang).toLowerCase();
  }
  if (['off', 'subtle'].includes(String(src.aiPersonaMode || '').toLowerCase())) {
    merged.aiPersonaMode = String(src.aiPersonaMode).toLowerCase();
  }
  if (typeof src.personaId === 'string' && /^[a-z0-9_-]{1,40}$/i.test(src.personaId.trim())) {
    merged.personaId = src.personaId.trim().toLowerCase();
  }
  if (['off', 'visual_only', 'coordinator', 'micro_opt_in'].includes(String(src.swarmPersonaMode || '').toLowerCase())) {
    merged.swarmPersonaMode = String(src.swarmPersonaMode).toLowerCase();
  }
  for (const boolKey of [
    'focusMode',
    'privacyShield',
    'strictRedact',
    'offlineOnly',
    'composerBeam',
    'sidebarPulse',
    'bioAudio',
    'circadianGuard',
    'companionEnabled',
  ]) {
    if (typeof src[boolKey] === 'boolean') merged[boolKey] = src[boolKey];
  }
  if (Number.isFinite(Number(src.fxDensity))) {
    merged.fxDensity = Math.max(0, Math.min(100, Math.round(Number(src.fxDensity))));
  }
  if (Number.isFinite(Number(src.dimming))) {
    merged.dimming = Math.max(0, Math.min(90, Math.round(Number(src.dimming))));
  }
  if (typeof src.activeWorkspace === 'string') {
    merged.activeWorkspace = sanitizeWorkspaceKey(src.activeWorkspace);
  }
  if (isPlainObject(src.workspaceProfiles)) {
    const cleanProfiles = {};
    for (const [k, v] of Object.entries(src.workspaceProfiles)) {
      const wsKey = sanitizeWorkspaceKey(k);
      if (!wsKey || !isPlainObject(v)) continue;
      cleanProfiles[wsKey] = {
        themeId: typeof v.themeId === 'string' ? v.themeId.trim().slice(0, 64) : merged.themeId,
        packId: typeof v.packId === 'string' ? v.packId.trim().slice(0, 64) : merged.activePackId,
        envType: ['dev', 'staging', 'prod'].includes(v.envType) ? v.envType : 'dev',
        personaId: typeof v.personaId === 'string' ? v.personaId.trim().slice(0, 40) : merged.personaId,
      };
    }
    merged.workspaceProfiles = cleanProfiles;
  }
  if (isPlainObject(src.forgedThemes)) {
    const cleanForged = {};
    let count = 0;
    for (const [k, v] of Object.entries(src.forgedThemes)) {
      if (count >= 12) break;
      if (!/^[a-z0-9][a-z0-9_-]{0,47}$/i.test(k) || !isPlainObject(v)) continue;
      cleanForged[k] = v;
      count++;
    }
    merged.forgedThemes = cleanForged;
  }
  return merged;
}

function readConfig(env = process.env) {
  const { configPath } = resolveRuntimePaths(env);
  const raw = readJsonSafe(configPath, {});
  return sanitizeConfig(raw);
}

function writeConfig(patch, env = process.env) {
  const { configPath } = resolveRuntimePaths(env);
  const current = readConfig(env);
  const next = sanitizeConfig({ ...current, ...(isPlainObject(patch) ? patch : {}) });
  writeFileAtomicSync(configPath, JSON.stringify(next, null, 2) + '\n', 0o600);
  return next;
}

function redactPii(text, env = process.env) {
  let out = String(text || '');
  const { home, rootDir } = resolveRuntimePaths(env);
  if (home) {
    const escapedHome = home.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(escapedHome, 'gi'), '~');
    const fwdHome = home.replace(/\\/g, '/').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(fwdHome, 'gi'), '~');
  }
  if (rootDir) {
    const escapedRoot = rootDir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(escapedRoot, 'gi'), '[cockpit-root]');
  }
  out = out.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '[redacted-id]');
  out = out.replace(/\?[^\s"'<>]+/g, '?[redacted-query]');
  return out;
}

function appendSecureLog(message, env = process.env) {
  const { logFile } = resolveRuntimePaths(env);
  try {
    fs.mkdirSync(path.dirname(logFile), { recursive: true });
    const line = `${new Date().toISOString()} ${redactPii(message, env)}\n`;
    fs.appendFileSync(logFile, line, { encoding: 'utf8', mode: 0o600 });
    const st = fs.statSync(logFile);
    if (st.size > 512 * 1024) {
      const buf = fs.readFileSync(logFile);
      const tail = buf.subarray(Math.max(0, buf.length - 256 * 1024));
      writeFileAtomicSync(logFile, tail.toString('utf8'), 0o600);
    }
  } catch (_) {}
}

module.exports = {
  ROOT_DIR,
  DANGEROUS_KEYS,
  DEFAULT_CONFIG,
  resolveRuntimePaths,
  stripProtoKeys,
  isPlainObject,
  writeFileAtomicSync,
  readJsonSafe,
  isUncOrDevicePath,
  isSafeLocalRegularFile,
  isOfflineOnly,
  getPluginVersion,
  sanitizeWorkspaceKey,
  sanitizeConfig,
  readConfig,
  writeConfig,
  redactPii,
  appendSecureLog,
};
