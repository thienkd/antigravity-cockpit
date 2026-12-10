#!/usr/bin/env node
'use strict';

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT_DIR = path.resolve(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8'));

const SUITES = fs.readdirSync(__dirname)
  .filter((f) => f.startsWith('test_') && f.endsWith('.js'))
  .sort();

function main() {
  const tStart = Date.now();
  console.log('======================================================================');
  console.log(` ANTIGRAVITY COCKPIT v${pkg.version} — FULL TEST SUITE (${SUITES.length} SUITES)`);
  console.log('======================================================================');

  for (let i = 0; i < SUITES.length; i++) {
    const s = SUITES[i];
    console.log(`\n[${i + 1}/${SUITES.length}] Running ${s}...`);
    const res = spawnSync(process.execPath, ['--test', path.join(__dirname, s)], {
      cwd: ROOT_DIR,
      stdio: 'inherit',
      windowsHide: true,
    });
    if (res.status !== 0) {
      console.error(`[FAIL] ${s} exited with code ${res.status}`);
      process.exit(res.status || 1);
    }
  }

  console.log(`\nALL ${SUITES.length}/${SUITES.length} SUITES PASSED in ${((Date.now() - tStart) / 1000).toFixed(2)}s`);
}

main();
