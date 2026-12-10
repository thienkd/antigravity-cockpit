'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

function collectFiles(dir, exts, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'dist') continue;
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) collectFiles(abs, exts, out);
    else if (exts.some((e) => entry.name.endsWith(e))) out.push(abs);
  }
  return out;
}

function findPython() {
  for (const cmd of process.platform === 'win32' ? ['python', 'py'] : ['python3', 'python']) {
    try {
      const args = cmd === 'py' ? ['-3', '--version'] : ['--version'];
      const out = execFileSync(cmd, args, { encoding: 'utf8', stdio: 'pipe', windowsHide: true });
      if (/Python 3\.\d+/i.test(out)) return cmd;
    } catch (_) {}
  }
  return null;
}

describe('Static, Security, Marketplace Compliance & Build Parity', () => {
  it('Checks syntax of every .js file dynamically (no fragile fixed file-count lock)', () => {
    const jsFiles = collectFiles(ROOT, ['.js']);
    assert.ok(jsFiles.length >= 25, `Expected modular codebase >= 25 .js files, found ${jsFiles.length}`);
    for (const f of jsFiles) {
      execFileSync(process.execPath, ['--check', f], { cwd: ROOT, stdio: 'pipe', windowsHide: true });
    }
  });

  it('Enforces Zero NPM Dependencies, Node >= 22, Pure SPDX MIT & Marketplace plugin.json rules', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    const plugin = JSON.parse(fs.readFileSync(path.join(ROOT, 'plugin.json'), 'utf8'));
    const hooks = JSON.parse(fs.readFileSync(path.join(ROOT, 'hooks.json'), 'utf8'));
    const sidecar = JSON.parse(fs.readFileSync(path.join(ROOT, 'sidecars', 'cockpit', 'sidecar.json'), 'utf8'));
    const mcp = JSON.parse(fs.readFileSync(path.join(ROOT, 'mcp_config.json'), 'utf8'));

    assert.deepEqual(pkg.dependencies, {});
    assert.equal(pkg.devDependencies, undefined);
    assert.match(pkg.engines.node, />=22/);
    assert.equal(pkg.version, plugin.version);

    // Marketplace displayName rules from antigravity.google/docs/build-plugins.md
    assert.equal(/^(antigravity|gemini|claude|cursor)\b/i.test(plugin.displayName), false, 'displayName must not start with Antigravity/Gemini/Claude/Cursor');
    assert.equal(/\b(plugin|mcp)\s*$/i.test(plugin.displayName), false, 'displayName must not end with Plugin/MCP');
    assert.ok(Array.isArray(plugin.keywords) && plugin.keywords.length >= 5);

    // Hooks safety: NEVER register PreToolUse
    assert.equal(hooks['antigravity-cockpit'].PreToolUse, undefined);
    assert.ok(Array.isArray(hooks['antigravity-cockpit'].PreInvocation));
    assert.ok(Array.isArray(hooks['antigravity-cockpit'].PostToolUse));

    // Sidecar & MCP proxy isolation
    assert.equal(sidecar.env.NODE_USE_ENV_PROXY, '0');
    assert.equal(sidecar.has_web_ui, true);
    assert.equal(mcp.mcpServers.cockpit.env.NODE_USE_ENV_PROXY, '0');

    // Pure SPDX MIT LICENSE
    const lic = fs.readFileSync(path.join(ROOT, 'LICENSE'), 'utf8').trim();
    assert.match(lic, /^MIT License\r?\n/);

    // SKILL.md 100% synced
    assert.equal(
      fs.readFileSync(path.join(ROOT, 'SKILL.md'), 'utf8'),
      fs.readFileSync(path.join(ROOT, 'skills', 'antigravity-cockpit', 'SKILL.md'), 'utf8')
    );
  });

  it('Enforces 0 third-party copyrighted character IP & 0 local PII across entire repo', () => {
    const files = collectFiles(ROOT, ['.js', '.py', '.json', '.md', '.yml', '.svg', '.sh']);
    const ipRe = /\b(Shinobu|Rengoku|Ubuyashiki|Inosuke|Gyomei|Giyu|Tanjiro|Nezuko|Zenitsu|Yoriichi|Hashira|Kimetsu|Demon Slayer|Solo Leveling|Satoru Gojo|Rimuru)\b/i;
    const piiRe = /(?:C:\\Users\\admin|\/Users\/[a-z0-9._-]+\/Desktop)/i;
    for (const f of files) {
      const rel = path.relative(ROOT, f).replace(/\\/g, '/');
      if (rel === 'tests/test_static_security.js') continue;
      const txt = fs.readFileSync(f, 'utf8');
      assert.equal(piiRe.test(txt), false, `Local PII found in ${rel}`);
      if (rel !== 'README.md') {
        assert.equal(ipRe.test(txt), false, `Third-party character IP found in Pure-MIT Core file ${rel}`);
      }
    }
  });

  it('Verifies Antigravity Feature Radar script, baseline state & offline diff rendering', () => {
    const radar = require(path.join(ROOT, '.github', 'scripts', 'agy_radar.js'));
    const state = JSON.parse(fs.readFileSync(path.join(ROOT, '.github', 'agy_radar_state.json'), 'utf8'));
    assert.equal(state.schemaVersion, 1);
    assert.ok(state.products.hub.version);
    assert.equal(radar.diffRadarSnapshots(state, { state, highlightsByProduct: {} }).hasChanges, false);

    const mockNext = radar.extractSnapshot(
      { contentHash: 'h2', latest: { hub: { version: '2.40.0', date: '2026-12-15', url: '/docs/changelog/', highlights: ['New MCP UI event'] } } },
      { contentHash: 'l2', docs: [{ id: 'swarm', title: 'Swarm', sha: 'deadbeef', bytes: 21000, url: '/docs/swarm/', markdownUrl: '/docs/swarm.md' }] }
    );
    const diff = radar.diffRadarSnapshots(state, mockNext);
    assert.equal(diff.hasChanges, true);
    assert.equal(diff.productUpdates[0].toVersion, '2.40.0');
    assert.equal(diff.docUpdates[0].id, 'swarm');
    const md = radar.renderRadarIssueMarkdown(diff, mockNext);
    assert.ok(md.includes(`<!-- agy-radar-fingerprint:${diff.fingerprint} -->`));
  });

  it('Verifies byte-for-byte SHA-256 build parity between build_payload.js and build_payload.py', (t) => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-cockpit-build-'));
    const outJs = path.join(tmp, 'js.js');
    execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'build_payload.js'), '--out', outJs], { cwd: ROOT, stdio: 'pipe', windowsHide: true });
    execFileSync(process.execPath, ['--check', outJs], { cwd: ROOT, stdio: 'pipe', windowsHide: true });

    const py = findPython();
    if (!py) {
      fs.rmSync(tmp, { recursive: true, force: true });
      t.skip('Python 3 not installed locally; parity verified on 3-OS GitHub Actions CI');
      return;
    }
    const outPy = path.join(tmp, 'py.js');
    const pyArgs = py === 'py' ? ['-3', '-B', path.join(ROOT, 'scripts', 'build_payload.py'), '--out', outPy] : ['-B', path.join(ROOT, 'scripts', 'build_payload.py'), '--out', outPy];
    execFileSync(py, pyArgs, { cwd: ROOT, stdio: 'pipe', windowsHide: true });

    const shaJs = crypto.createHash('sha256').update(fs.readFileSync(outJs)).digest('hex');
    const shaPy = crypto.createHash('sha256').update(fs.readFileSync(outPy)).digest('hex');
    fs.rmSync(tmp, { recursive: true, force: true });
    assert.equal(shaJs, shaPy, `SHA-256 mismatch: JS=${shaJs} vs PY=${shaPy}`);
  });
});
