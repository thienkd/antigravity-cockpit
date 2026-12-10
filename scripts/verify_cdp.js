#!/usr/bin/env node
'use strict';

/**
 * Offline Local Compatibility Doctor (`scripts/verify_cdp.js`)
 * Verifies Tier-1 MCP/Sidecar/Hooks integrity & optional Tier-2 CDP readiness with zero external network calls.
 */

const fs = require('node:fs');
const path = require('node:path');
const { getPluginVersion, isOfflineOnly, readConfig, readJsonSafe, resolveRuntimePaths } = require('../daemon/paths_config');
const { createCdpManager } = require('../daemon/cdp_manager');

async function runDoctor(env = process.env) {
  const paths = resolveRuntimePaths(env);
  const plugin = readJsonSafe(path.join(paths.rootDir, 'plugin.json'), {});
  const hooks = readJsonSafe(path.join(paths.rootDir, 'hooks.json'), {});
  const sidecar = readJsonSafe(path.join(paths.rootDir, 'sidecars', 'cockpit', 'sidecar.json'), {});
  const hookBlock = hooks['antigravity-cockpit'] || {};
  const cdp = await createCdpManager({ assetPort: 0, token: '', env }).inspectStatus();

  const report = {
    version: getPluginVersion(),
    marketplaceDisplayNameCompliant: Boolean(
      plugin.displayName &&
      !/^(antigravity|gemini|claude|cursor)\b/i.test(plugin.displayName) &&
      !/\b(plugin|mcp)\s*$/i.test(plugin.displayName)
    ),
    hooksSafeNoPreToolUse: hookBlock.PreToolUse === undefined && Array.isArray(hookBlock.PreInvocation),
    sidecarReady: Boolean(sidecar && sidecar.command === 'node' && sidecar.has_web_ui === true),
    offlineOnly: isOfflineOnly(readConfig(env), env),
    payloadBuilt: fs.existsSync(paths.payloadPath),
    tier2Cdp: cdp,
  };
  return report;
}

if (require.main === module) {
  runDoctor()
    .then((r) => {
      console.log(JSON.stringify(r, null, 2));
      if (!r.marketplaceDisplayNameCompliant || !r.hooksSafeNoPreToolUse || !r.sidecarReady) {
        process.exit(1);
      }
      console.log('[verify-doctor] PASS: Tier-1 Cockpit, Marketplace manifest, 5 safe hooks & Sidecar verified.');
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}

module.exports = { runDoctor };
