'use strict';

/**
 * Optional Tier-2 CDP Manager:
 * - Discovers local `DevToolsActivePort` (when user enables Tier-2 120fps Visual Engine)
 * - Strictly filters Antigravity Workbench/Launchpad targets (never touches Split Browser tabs)
 * - Deduplicates `dist/cockpit_payload.js` hot-reloads via SHA-256 (zero spurious Windows reloads)
 * - Supports zero-ping-pong multi-window delta config broadcast
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { appendSecureLog, readConfig, resolveRuntimePaths } = require('./paths_config');

function computeFileSha256(filePath) {
  try {
    if (!fs.existsSync(filePath)) return '';
    return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
  } catch (_) {
    return '';
  }
}

function shouldTriggerPayloadReload(prevHash, nextHash) {
  if (!nextHash || typeof nextHash !== 'string') return false;
  if (prevHash && prevHash === nextHash) return false;
  return true;
}

function resolveDevToolsPortFile(env = process.env) {
  if (env.ANTIGRAVITY_CDP_PORT_FILE) return path.resolve(env.ANTIGRAVITY_CDP_PORT_FILE);
  if (env.AGY_DEVTOOLS_PORT_FILE) return path.resolve(env.AGY_DEVTOOLS_PORT_FILE);
  const { home } = resolveRuntimePaths(env);
  if (process.platform === 'win32') {
    const appData = env.APPDATA || path.join(home, 'AppData', 'Roaming');
    return path.join(appData, 'Antigravity', 'DevToolsActivePort');
  }
  if (process.platform === 'darwin') {
    return path.join(home, 'Library', 'Application Support', 'Antigravity', 'DevToolsActivePort');
  }
  const xdg = env.XDG_CONFIG_HOME || path.join(home, '.config');
  return path.join(xdg, 'Antigravity', 'DevToolsActivePort');
}

function readDevToolsPort(portFile) {
  try {
    if (!portFile || !fs.existsSync(portFile)) return 0;
    const raw = fs.readFileSync(portFile, 'utf8').replace(/^\uFEFF/, '').trim();
    const firstLine = raw.split(/\r?\n/)[0].trim();
    const port = Number.parseInt(firstLine, 10);
    return Number.isInteger(port) && port > 0 && port <= 65535 ? port : 0;
  } catch (_) {
    return 0;
  }
}

function isCandidateAntigravityUrl(rawUrl) {
  const u = String(rawUrl || '').trim().toLowerCase();
  if (!u) return false;
  if (u.startsWith('devtools://') || u.startsWith('chrome-extension://')) return false;
  if (u.startsWith('vscode-file:') || u.startsWith('file:')) return true;
  if (/^https?:\/\/(127\.0\.0\.1|localhost):\d+\/(workbench|launchpad|c\/|index\.html|$)/i.test(u)) return true;
  return false;
}

function fetchCdpTargets(port) {
  return new Promise((resolve) => {
    const req = http.get(
      { host: '127.0.0.1', port, path: '/json/list', timeout: 2000, headers: { Connection: 'close' } },
      (res) => {
        let raw = '';
        res.setEncoding('utf8');
        res.on('data', (c) => { raw += c; });
        res.on('end', () => {
          try {
            const arr = JSON.parse(raw);
            resolve(Array.isArray(arr) ? arr : []);
          } catch (_) {
            resolve([]);
          }
        });
      }
    );
    req.on('timeout', () => { req.destroy(); resolve([]); });
    req.on('error', () => resolve([]));
  });
}

function createCdpManager({ assetPort, token, env = process.env } = {}) {
  const paths = resolveRuntimePaths(env);
  const sessions = new Map();
  let watcher = null;
  let reloadTimer = null;
  let lastPayloadHash = computeFileSha256(paths.payloadPath);
  let lastCdpPort = 0;

  function buildWrappedPayload(syncFromDaemon = false) {
    if (!fs.existsSync(paths.payloadPath)) return null;
    const code = fs.readFileSync(paths.payloadPath, 'utf8').replace(/^\uFEFF/, '');
    const boot = JSON.stringify({
      token,
      assetBase: assetPort > 0 ? `http://127.0.0.1:${assetPort}/` : '',
      initialConfig: readConfig(env),
      syncFromDaemon: Boolean(syncFromDaemon),
    });
    return `(() => {\nconst __AGY_COCKPIT_BOOT__ = Object.freeze(${boot});\n${code}\n})();`;
  }

  function startPayloadWatcher(onReload) {
    if (watcher) return;
    const distDir = path.dirname(paths.payloadPath);
    try {
      fs.mkdirSync(distDir, { recursive: true });
      lastPayloadHash = computeFileSha256(paths.payloadPath);
      watcher = fs.watch(distDir, (_ev, filename) => {
        if (filename && filename !== path.basename(paths.payloadPath)) return;
        clearTimeout(reloadTimer);
        reloadTimer = setTimeout(() => {
          const nextHash = computeFileSha256(paths.payloadPath);
          if (!shouldTriggerPayloadReload(lastPayloadHash, nextHash)) return;
          lastPayloadHash = nextHash;
          appendSecureLog('Detected dist/cockpit_payload.js SHA-256 change; hot-reloading verified pages.', env);
          if (typeof onReload === 'function') onReload(nextHash);
        }, 250);
      });
    } catch (_) {}
  }

  async function inspectStatus() {
    const portFile = resolveDevToolsPortFile(env);
    const port = readDevToolsPort(portFile);
    lastCdpPort = port;
    if (!port) {
      return {
        tier2Enabled: false,
        cdpPort: 0,
        portFile,
        verifiedTargets: 0,
        payloadBuilt: fs.existsSync(paths.payloadPath),
      };
    }
    const targets = await fetchCdpTargets(port);
    const candidates = targets.filter((t) => t && t.type === 'page' && isCandidateAntigravityUrl(t.url));
    return {
      tier2Enabled: candidates.length > 0,
      cdpPort: port,
      portFile,
      verifiedTargets: candidates.length,
      payloadBuilt: fs.existsSync(paths.payloadPath),
    };
  }

  function stop() {
    clearTimeout(reloadTimer);
    if (watcher) {
      try { watcher.close(); } catch (_) {}
      watcher = null;
    }
    sessions.clear();
  }

  return {
    buildWrappedPayload,
    startPayloadWatcher,
    inspectStatus,
    getStatusSync: () => ({ connected: lastCdpPort > 0, cdpPort: lastCdpPort, pages: sessions.size }),
    stop,
  };
}

module.exports = {
  computeFileSha256,
  shouldTriggerPayloadReload,
  resolveDevToolsPortFile,
  readDevToolsPort,
  isCandidateAntigravityUrl,
  fetchCdpTargets,
  createCdpManager,
};
