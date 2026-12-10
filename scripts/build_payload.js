#!/usr/bin/env node
'use strict';

/**
 * Reproducible Tier-2 Payload Builder (`scripts/build_payload.js`)
 * Byte-for-byte parity with `scripts/build_payload.py` (verified via SHA-256 in CI).
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const ROOT_DIR = path.resolve(__dirname, '..');

const ENGINE_MODULES = [
  'engine/security.js',
  'engine/i18n.js',
  'engine/dom_contracts.js',
  'engine/css_glass_engine.js',
  'engine/cockpit_hud.js',
  'engine/companion_runtime.js',
  'engine/vfx_engine.js',
  'engine/bio_audio.js',
  'engine/cinema_director.js',
  'engine/theme_forge.js',
  'engine/studio_modal.js',
];

function parseArgs(argv) {
  let outPath = path.join(ROOT_DIR, 'dist', 'cockpit_payload.js');
  let themesPath = path.join(ROOT_DIR, 'packs', 'builtin', 'themes.json');
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--out' && argv[i + 1]) outPath = path.resolve(argv[++i]);
    else if (argv[i] === '--themes' && argv[i + 1]) themesPath = path.resolve(argv[++i]);
  }
  return { outPath, themesPath };
}

function readLf(filePath) {
  return fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

function buildPayload({ outPath, themesPath }) {
  const rawPack = JSON.parse(readLf(themesPath));
  const themes = Array.isArray(rawPack.themes) ? rawPack.themes : [];
  const parts = [];
  parts.push('/* Antigravity Cockpit Tier-2 Payload — Deterministic Zero-Dep Bundle */');
  parts.push(`const __AGY_COCKPIT_THEMES__ = ${JSON.stringify(themes, null, 2)};`);
  for (const rel of ENGINE_MODULES) {
    const abs = path.join(ROOT_DIR, rel);
    parts.push(`/* --- ${rel} --- */\n${readLf(abs).trimEnd()}`);
  }
  const output = parts.join('\n\n') + '\n';
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, output, 'utf8');
  const sha = crypto.createHash('sha256').update(output, 'utf8').digest('hex');
  return { outPath, bytes: Buffer.byteLength(output, 'utf8'), sha, themeCount: themes.length, moduleCount: ENGINE_MODULES.length };
}

if (require.main === module) {
  const args = parseArgs(process.argv.slice(2));
  const res = buildPayload(args);
  console.log(`[build_payload.js] Built ${res.outPath} (${(res.bytes / 1024).toFixed(1)} KB, ${res.moduleCount} modules, ${res.themeCount} themes, sha256=${res.sha.slice(0, 12)})`);
}

module.exports = { ENGINE_MODULES, buildPayload };
