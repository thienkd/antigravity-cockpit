#!/usr/bin/env node
'use strict';

/**
 * SessionStart Lifecycle Hook (`scripts/session_start_hook.js`)
 * - Clears orphaned Privacy Shield flag across fresh IDE sessions
 * - Auto-applies Workspace Profile & Environment Safety level (`prod`/`staging`/`dev`)
 * - Strictly local, non-blocking, zero external network traffic.
 */

const { readConfig, sanitizeWorkspaceKey, writeConfig } = require('../daemon/paths_config');
const { readGitContext } = require('../daemon/git_context');

function handleSessionStart(payload, env = process.env) {
  const p = payload && typeof payload === 'object' ? payload : {};
  const cfg = readConfig(env);
  const patch = {};

  // Clear orphaned Privacy Shield across fresh launches
  if (cfg.privacyShield === true) {
    patch.privacyShield = false;
  }

  const wsRaw = String(p.workspace || p.cwd || env.PWD || '').trim();
  const wsKey = sanitizeWorkspaceKey(wsRaw);
  if (wsKey) {
    patch.activeWorkspace = wsKey;
    const bound = cfg.workspaceProfiles && cfg.workspaceProfiles[wsKey];
    if (bound && bound.themeId) {
      patch.themeId = bound.themeId;
      if (bound.packId) patch.activePackId = bound.packId;
      if (bound.personaId) patch.personaId = bound.personaId;
    } else if (wsRaw) {
      const git = readGitContext(wsRaw);
      if (git.recommendedTheme) {
        patch.themeId = git.recommendedTheme;
      }
    }
  }

  if (Object.keys(patch).length > 0) {
    writeConfig(patch, env);
  }
  return {};
}

function main() {
  let raw = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (c) => { raw += c; });
  process.stdin.on('end', () => {
    let payload = {};
    try { payload = raw.trim() ? JSON.parse(raw) : {}; } catch (_) {}
    const out = handleSessionStart(payload, process.env);
    process.stdout.write(JSON.stringify(out) + '\n');
  });
}

if (require.main === module) {
  main();
}

module.exports = { handleSessionStart };
