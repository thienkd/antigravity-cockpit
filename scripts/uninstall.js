#!/usr/bin/env node
'use strict';

/**
 * Clean Uninstaller (`scripts/uninstall.js [--purge]`)
 * Stops running cockpit daemon cleanly; `--purge` also removes isolated plugin_data.
 */

const fs = require('node:fs');
const { readJsonSafe, resolveRuntimePaths } = require('../daemon/paths_config');

function runUninstall({ purge = false, env = process.env } = {}) {
  const paths = resolveRuntimePaths(env);
  let stoppedPid = 0;
  const pidObj = readJsonSafe(paths.pidFile);
  if (pidObj && Number.isFinite(Number(pidObj.pid)) && Number(pidObj.pid) > 0) {
    try {
      process.kill(Number(pidObj.pid), 'SIGTERM');
      stoppedPid = Number(pidObj.pid);
    } catch (_) {}
    try { fs.unlinkSync(paths.pidFile); } catch (_) {}
  }
  if (purge && fs.existsSync(paths.dataDir)) {
    fs.rmSync(paths.dataDir, { recursive: true, force: true });
  }
  return { ok: true, stoppedPid, purged: purge, dataDir: paths.dataDir };
}

if (require.main === module) {
  const purge = process.argv.includes('--purge');
  const res = runUninstall({ purge });
  console.log(`[uninstall] Done (stoppedPid=${res.stoppedPid}, purged=${res.purged})`);
}

module.exports = { runUninstall };
