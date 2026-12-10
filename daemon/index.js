#!/usr/bin/env node
'use strict';

/**
 * Antigravity Cockpit Daemon & Native Sidecar Entrypoint (`daemon/index.js`)
 * Supports both Antigravity Native Sidecar mode (`--sidecar`) and standalone daemon mode.
 */

const fs = require('node:fs');
const path = require('node:path');
const { appendSecureLog, getPluginVersion, readJsonSafe, resolveRuntimePaths, writeFileAtomicSync } = require('./paths_config');
const { createTranscriptTailer } = require('./telemetry_engine');
const { createCockpitHttpServer, startSidecarAuxWebUi } = require('./http_server');
const { createCdpManager } = require('./cdp_manager');
const { fetchAgyQuotaSafe } = require('./sqlite_quota');

function acquirePidLock(pidFile) {
  try {
    if (fs.existsSync(pidFile)) {
      const prev = readJsonSafe(pidFile);
      const pid = prev && Number(prev.pid);
      if (Number.isFinite(pid) && pid > 0 && pid !== process.pid) {
        try {
          process.kill(pid, 0);
          return false;
        } catch (_) {}
      }
    }
    writeFileAtomicSync(
      pidFile,
      JSON.stringify({ pid: process.pid, version: getPluginVersion(), startedAt: Date.now() }, null, 2) + '\n',
      0o600
    );
    return true;
  } catch (_) {
    return true;
  }
}

function removePidLock(pidFile) {
  try {
    const cur = readJsonSafe(pidFile);
    if (!cur || Number(cur.pid) === process.pid) {
      fs.unlinkSync(pidFile);
    }
  } catch (_) {}
}

async function startDaemon(env = process.env) {
  const paths = resolveRuntimePaths(env);
  fs.mkdirSync(paths.dataDir, { recursive: true });
  if (!acquirePidLock(paths.pidFile)) {
    appendSecureLog('Another cockpit daemon instance is already running; exiting cleanly.', env);
    return null;
  }

  const personaRegistry = readJsonSafe(paths.builtinPersonasPath, {});
  const tailer = createTranscriptTailer();
  let cdp = null;

  const httpSrv = createCockpitHttpServer({
    tailer,
    personaRegistry,
    getCdpStatus: () => (cdp ? cdp.getStatusSync() : { connected: false, pages: 0 }),
    onConfigChanged: (cfg) => httpSrv.broadcastEvent({ type: 'config', config: cfg }),
    env,
  });

  const { port } = await httpSrv.start(0);
  cdp = createCdpManager({ assetPort: port, token: httpSrv.token, env });
  cdp.startPayloadWatcher((hash) => httpSrv.broadcastEvent({ type: 'payload_reloaded', hash }));

  const sidecarUi = await startSidecarAuxWebUi({
    getState: async () => ({
      telemetry: tailer.buildTelemetrySnapshot({ brainDir: paths.brainDir, cid: 'latest', personaRegistry, env }),
      quota: await fetchAgyQuotaSafe(),
      cdp: await cdp.inspectStatus(),
    }),
  });

  const pollTimer = setInterval(async () => {
    try {
      const snap = tailer.buildTelemetrySnapshot({ brainDir: paths.brainDir, cid: 'latest', personaRegistry, env });
      httpSrv.broadcastEvent({ type: 'telemetry', telemetry: snap });
    } catch (_) {}
  }, 2000);
  if (typeof pollTimer.unref === 'function') pollTimer.unref();

  appendSecureLog(
    `Cockpit daemon v${getPluginVersion()} started (PID ${process.pid}, http=127.0.0.1:${port}, sidecarUi=${sidecarUi.active})`,
    env
  );

  const shutdown = async () => {
    clearInterval(pollTimer);
    cdp.stop();
    await sidecarUi.close();
    await httpSrv.close();
    removePidLock(paths.pidFile);
  };

  process.on('SIGINT', () => shutdown().finally(() => process.exit(0)));
  process.on('SIGTERM', () => shutdown().finally(() => process.exit(0)));
  process.on('exit', () => removePidLock(paths.pidFile));

  return { port, token: httpSrv.token, sidecarUi, shutdown };
}

if (require.main === module) {
  startDaemon().catch((err) => {
    appendSecureLog(`Fatal daemon startup error: ${err && err.message ? err.message : err}`);
    process.exit(1);
  });
}

module.exports = {
  acquirePidLock,
  removePidLock,
  startDaemon,
};
