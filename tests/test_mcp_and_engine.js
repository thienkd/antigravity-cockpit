'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const MCP_PATH = path.join(ROOT, 'daemon', 'mcp_server.js');
const { APP_URI, dispatchRpc } = require('../daemon/mcp_server');

function sendMcpStdio(requests, env, contentLength = true) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [MCP_PATH], { cwd: ROOT, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    const responses = [];
    const expected = requests.filter((r) => r.id !== undefined).length;
    let buf = Buffer.alloc(0);
    const timer = setTimeout(() => { try { child.kill(); } catch (_) {} reject(new Error('MCP timeout')); }, 10000);

    const drain = () => {
      if (contentLength) {
        while (buf.length > 0) {
          const sep = buf.indexOf('\r\n\r\n');
          if (sep === -1) break;
          const m = buf.subarray(0, sep).toString('ascii').match(/Content-Length:\s*(\d+)/i);
          if (!m) break;
          const len = Number(m[1]);
          if (buf.length < sep + 4 + len) break;
          responses.push(JSON.parse(buf.subarray(sep + 4, sep + 4 + len).toString('utf8')));
          buf = buf.subarray(sep + 4 + len);
        }
      } else {
        while (buf.length > 0) {
          const nl = buf.indexOf(0x0a);
          if (nl === -1) break;
          const line = buf.subarray(0, nl).toString('utf8').trim();
          buf = buf.subarray(nl + 1);
          if (line) responses.push(JSON.parse(line));
        }
      }
      if (responses.length >= expected) {
        clearTimeout(timer);
        try { child.stdin.end(); } catch (_) {}
      }
    };
    child.stdout.on('data', (c) => { buf = Buffer.concat([buf, c]); drain(); });
    child.on('error', (err) => { clearTimeout(timer); reject(err); });
    child.on('close', () => { clearTimeout(timer); resolve(responses); });

    for (const r of requests) {
      const s = JSON.stringify(r);
      if (contentLength) child.stdin.write(`Content-Length: ${Buffer.byteLength(s, 'utf8')}\r\n\r\n${s}`);
      else child.stdin.write(s + '\n');
    }
  });
}

describe('Tier-1 Zero-CDP MCP Cockpit Server & Tier-2 Visual Engine Bundle', () => {
  it('Speaks MCP JSON-RPC (dynamic version, 10 tools, dual entrypoints, 0ms HTML with native /compact & XSS escape)', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-mcp-'));
    const env = { ...process.env, AGY_COCKPIT_DATA_DIR: tmp, AGY_BRAIN_DIR: tmp, AGY_DISABLE_QUOTA_POLL: '1', AGY_OFFLINE_ONLY: '1' };
    const pkgVer = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;

    const res = await sendMcpStdio([
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2026-01-26' } },
      { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
      { jsonrpc: '2.0', id: 3, method: 'resources/read', params: { uri: APP_URI } },
      { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'switch_theme', arguments: { themeId: 'solaris-amber', uiLang: 'vi' } } },
      { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'diagnose_compatibility', arguments: { checkReleaseOptIn: true } } },
    ], env, true);

    assert.equal(res[0].result.protocolVersion, '2026-01-26');
    assert.equal(res[0].result.serverInfo.version, pkgVer);
    assert.equal(res[1].result.tools.length, 10);
    const openTool = res[1].result.tools.find((t) => t.name === 'open_cockpit_studio');
    assert.equal(openTool._meta['com.google.antigravity/ui'].entrypoints.length, 2);

    const html = res[2].result.contents[0].text;
    assert.equal(res[2].result.contents[0].mimeType, 'text/html;profile=mcp-app');
    assert.ok(html.includes("rpcSend('ui/message'"));
    assert.ok(html.includes("rpcSend('ui/update-model-context'"));
    // Extract embedded <script> and verify clean syntax
    const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
    assert.ok(scriptMatch);
    new vm.Script(scriptMatch[1]);

    assert.equal(res[3].result.structuredContent.config.themeId, 'solaris-amber');
    assert.equal(res[3].result.structuredContent.config.uiLang, 'vi');
    assert.equal(res[4].result.structuredContent.preToolUseAbsent, true);
    assert.equal(res[4].result.structuredContent.release.status, 'offline_only');

    // Forge image Magic-Byte verification via direct dispatchRpc
    const validPng = path.join(tmp, 'wall.png');
    fs.writeFileSync(validPng, Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(128, 90)]));
    const forged = await dispatchRpc({
      jsonrpc: '2.0',
      id: 9,
      method: 'tools/call',
      params: { name: 'forge_theme_from_image', arguments: { imagePath: validPng, themeName: 'Oceanic</script>Test' } },
    }, env);
    assert.equal(forged.result.isError, undefined);
    const htmlAfter = (await dispatchRpc({ jsonrpc: '2.0', id: 10, method: 'resources/read', params: { uri: APP_URI } }, env)).result.contents[0].text;
    assert.equal(htmlAfter.includes('Oceanic</script>'), false, 'HTML serializer must escape </script> to prevent XSS');

    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('Executes compiled Tier-2 payload cleanly in VM with Zero-Live-Blur, Closure Vault, Privacy Shield & Coexistence', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-eng-'));
    const outPayload = path.join(tmp, 'cockpit_payload.js');
    execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'build_payload.js'), '--out', outPayload], { cwd: ROOT, stdio: 'pipe', windowsHide: true });
    const src = fs.readFileSync(outPayload, 'utf8');

    const attrs = new Map();
    const elsById = new Map();
    const mkEl = (tag) => {
      const e = {
        tagName: tag.toUpperCase(),
        id: '',
        textContent: '',
        style: { cssText: '' },
        children: [],
        _attrs: new Map(),
        setAttribute(k, v) { this._attrs.set(k, String(v)); if (k === 'id') elsById.set(String(v), this); },
        getAttribute(k) { return this._attrs.get(k) || null; },
        appendChild(c) { this.children.push(c); if (c.id) elsById.set(c.id, c); return c; },
        addEventListener() {},
        remove() { if (this.id) elsById.delete(this.id); },
        getContext() { return { clearRect() {}, beginPath() {}, arc() {}, fill() {} }; },
      };
      return e;
    };
    const body = mkEl('body');
    const head = mkEl('head');
    const doc = {
      body,
      head,
      hidden: true,
      documentElement: mkEl('html'),
      createElement: mkEl,
      getElementById: (id) => elsById.get(id) || null,
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener() {},
    };
    const win = {
      document: doc,
      innerWidth: 1440,
      innerHeight: 900,
      addEventListener() {},
      matchMedia: () => ({ matches: false }),
      getComputedStyle: () => ({ getPropertyValue: () => '#38bdf8' }),
    };

    const sandbox = {
      window: win,
      document: doc,
      navigator: { language: 'vi-VN' },
      getComputedStyle: win.getComputedStyle,
      requestAnimationFrame: () => 1,
      cancelAnimationFrame() {},
      setTimeout,
      clearTimeout,
      __AGY_COCKPIT_BOOT__: Object.freeze({ token: 'top-secret-token-256', assetBase: 'http://127.0.0.1:41234/', initialConfig: { themeId: 'aurora-borealis', uiLang: 'auto' } }),
    };
    vm.runInNewContext(src, sandbox, { filename: 'cockpit_payload.js' });

    // 1. Closure Vault freezes __AGY_COCKPIT_SEC__ and NEVER exposes raw token on window
    assert.ok(win.__AGY_COCKPIT_SEC__);
    assert.equal(Object.isFrozen(win.__AGY_COCKPIT_SEC__), true);
    assert.equal(JSON.stringify(Object.keys(win)).includes('top-secret-token-256'), false);

    // 2. Auto locale detected Vietnamese from navigator.language='vi-VN'
    assert.equal(win.__AGY_COCKPIT_I18N__.getLang(), 'vi');

    // 3. Zero-Live-Blur invariant + Powertools coexistence protection
    const styleEl = elsById.get('agy-cockpit-glass-style');
    assert.ok(styleEl);
    assert.equal(styleEl.textContent.includes('backdrop-filter'), false, 'Tier-2 CSS must have ZERO live backdrop-filter blur');
    assert.ok(styleEl.textContent.includes('[data-agy-management-page]'));
    assert.equal(styleEl.getAttribute('data-agy-ext-root'), 'antigravity-cockpit');

    // 4. Privacy Shield & Studio modal
    const priv = win.__AGY_COCKPIT_CINEMA__.togglePrivacyShield();
    assert.equal(priv.privacyOn, true);
    assert.equal(body.getAttribute('data-agy-cockpit-privacy'), '1');

    // 5. OKLCH Contrast & .agytheme v3.0 forge
    assert.ok(win.__AGY_COCKPIT_FORGE__.contrastRatio('#f8fafc', '#0b1120') >= 15);
    const pack = win.__AGY_COCKPIT_FORGE__.buildAgyThemeV3Pack({ id: 'test-pack', name: 'Test Pack', primary: '#2dd4bf', secondary: '#c084fc' });
    assert.equal(pack.schema, 'agytheme/3.0');

    // 6. Bio-audio skips tasks < 12s
    assert.equal(win.__AGY_COCKPIT_AUDIO__.playCompletionChime(5000), false);

    fs.rmSync(tmp, { recursive: true, force: true });
  });
});
