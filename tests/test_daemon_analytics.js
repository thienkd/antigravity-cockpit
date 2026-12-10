'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const { readGitContext } = require('../daemon/git_context');
const { computeCacheMetrics, computeSpeedMetrics, estimateCostUsd, aggregateUsageHistory } = require('../daemon/pricing_analytics');
const { decodeExecutorContextLimit, resolveEffectiveContextLimit, parseQuotaPayload, computeWeeklyQuotaPacing } = require('../daemon/sqlite_quota');
const { createTranscriptTailer, readNativeSwarmState, parseChecklistProgress, exportConversationMarkdown } = require('../daemon/telemetry_engine');
const { createCockpitHttpServer, readSmallApiJsonBody, startSidecarAuxWebUi } = require('../daemon/http_server');
const { shouldTriggerPayloadReload, isCandidateAntigravityUrl, readDevToolsPort } = require('../daemon/cdp_manager');

function reqHttp({ port, method = 'GET', reqPath = '/', headers = {}, body = null }) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: reqPath, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch (_) {}
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

describe('Daemon Core: Git, Pricing/Cache/Heatmap, SQLite/7d-Pace, Swarm, HTTP & CDP', () => {
  it('Reads Git branch, worktree, rebase state & .agents/cockpit.json env guard with zero git binary', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-git-'));
    // 1. Standard repo + rebase + .agents/cockpit.json prod override
    const repoA = path.join(tmp, 'billing-svc');
    fs.mkdirSync(path.join(repoA, '.git', 'rebase-merge'), { recursive: true });
    fs.mkdirSync(path.join(repoA, '.agents'), { recursive: true });
    fs.writeFileSync(path.join(repoA, '.git', 'HEAD'), 'ref: refs/heads/feat/cockpit\n');
    fs.writeFileSync(path.join(repoA, '.agents', 'cockpit.json'), JSON.stringify({ env: 'prod', themeId: 'solaris-amber' }));
    const ctxA = readGitContext(repoA);
    assert.equal(ctxA.isGitRepo, true);
    assert.equal(ctxA.branch, 'feat/cockpit');
    assert.equal(ctxA.operation, 'rebase');
    assert.equal(ctxA.isWorktree, false);
    assert.equal(ctxA.envType, 'prod');
    assert.equal(ctxA.recommendedTheme, 'solaris-amber');

    // 2. Git worktree (.git file pointing to worktrees/<name>)
    const wtRoot = path.join(tmp, 'wt-staging');
    const wtGitDir = path.join(repoA, '.git', 'worktrees', 'wt-staging');
    fs.mkdirSync(wtRoot, { recursive: true });
    fs.mkdirSync(wtGitDir, { recursive: true });
    fs.writeFileSync(path.join(wtRoot, '.git'), `gitdir: ${wtGitDir}\n`);
    fs.writeFileSync(path.join(wtGitDir, 'commondir'), '../..\n');
    fs.writeFileSync(path.join(wtGitDir, 'HEAD'), 'ref: refs/heads/staging/v2\n');
    const ctxWt = readGitContext(wtRoot);
    assert.equal(ctxWt.isGitRepo, true);
    assert.equal(ctxWt.isWorktree, true);
    assert.equal(ctxWt.branch, 'staging/v2');
    assert.equal(ctxWt.envType, 'staging');
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('Computes Cache Hit Rate, short-interval cache-drop alert, tok/s, cost & 30-day CLI+Desktop Heatmap', () => {
    const cost = estimateCostUsd({ model: 'gemini-4-neon', inputTokens: 100000, cacheReadTokens: 80000, outputTokens: 2000 });
    assert.ok(cost > 0 && cost < 0.1);

    const cache = computeCacheMetrics([
      { inputTokens: 20000, cacheReadTokens: 18000, timestampMs: 1000 },
      { inputTokens: 22000, cacheReadTokens: 2000, timestampMs: 30000 },
    ]);
    assert.equal(cache.cacheDropAlert, true);
    assert.equal(cache.cacheDropCount, 1);

    const speed = computeSpeedMetrics([
      { outputTokens: 240, streamingMs: 3000, ttftMs: 420 },
      { outputTokens: 160, streamingMs: 2000, ttftMs: 380 },
    ]);
    assert.equal(speed.avgTokPerSec, 80);
    assert.equal(speed.avgTtftMs, 400);

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-heat-'));
    const deskCid = '11111111-2222-4333-8444-555555555555';
    const cliCid = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    const deskLog = path.join(tmp, 'desk', deskCid, '.system_generated', 'logs');
    const cliLog = path.join(tmp, 'cli', cliCid, '.system_generated', 'logs');
    fs.mkdirSync(deskLog, { recursive: true });
    fs.mkdirSync(cliLog, { recursive: true });
    fs.writeFileSync(path.join(deskLog, 'transcript.jsonl'), JSON.stringify({ model: 'gemini-4-neon', input_tokens: 15000, cache_read_tokens: 12000, output_tokens: 600 }) + '\n');
    fs.writeFileSync(path.join(cliLog, 'transcript.jsonl'), JSON.stringify({ model: 'claude-sonnet-4', input_tokens: 8000, cache_read_tokens: 4000, output_tokens: 400 }) + '\n');

    const hist = aggregateUsageHistory({ desktopBrainDir: path.join(tmp, 'desk'), cliBrainDir: path.join(tmp, 'cli'), days: 30 });
    assert.equal(hist.heatmap.length, 30);
    assert.equal(hist.sources.desktopConversations, 1);
    assert.equal(hist.sources.cliConversations, 1);
    assert.equal(hist.models.length, 2);
    assert.ok(hist.totalTokens > 23000);
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('Decodes SQLite protobuf contextLimit & computes 7-day weekly linear quota pacing', () => {
    const encVarint = (n) => {
      const out = [];
      let v = n;
      while (v >= 0x80) { out.push((v & 0x7f) | 0x80); v = Math.floor(v / 128); }
      out.push(v & 0x7f);
      return Buffer.from(out);
    };
    const encLen = (f, inner) => Buffer.concat([encVarint((f << 3) | 2), encVarint(inner.length), inner]);
    const encVal = (f, val) => Buffer.concat([encVarint(f << 3), encVarint(val)]);
    assert.equal(decodeExecutorContextLimit(encLen(10, encLen(2, encVal(5, 512000)))), 512000);
    assert.equal(resolveEffectiveContextLimit(0, 'claude-sonnet-4'), 256000);

    const nowMs = Date.parse('2026-12-10T00:00:00Z');
    const resetIso = new Date(nowMs + 3.5 * 86400_000).toISOString(); // 50% of week remaining
    const ahead = computeWeeklyQuotaPacing({ fraction: 0.62, resetTime: resetIso }, nowMs);
    const burning = computeWeeklyQuotaPacing({ fraction: 0.25, resetTime: resetIso }, nowMs);
    assert.equal(ahead.status, 'ahead');
    assert.equal(burning.status, 'burning_fast');

    const parsed = parseQuotaPayload({
      groups: [{ buckets: [{ id: 'gemini-weekly', remaining_fraction: 0.20, reset_time: resetIso }] }],
    }, nowMs);
    assert.equal(parsed.available, true);
    assert.equal(parsed.lowAlert, true);
    assert.equal(parsed.weeklyPacing.status, 'burning_fast');
  });

  it('Reads Swarm plan.json+view.json, task.md checklist, 4-bucket compaction & exports redacted Markdown', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-tel-'));
    const cid = '22222222-3333-4444-8555-666666666666';
    const sysDir = path.join(tmp, cid, '.system_generated');
    fs.mkdirSync(path.join(sysDir, 'logs'), { recursive: true });
    fs.mkdirSync(path.join(sysDir, 'swarm'), { recursive: true });
    fs.mkdirSync(path.join(sysDir, 'swarm_view'), { recursive: true });

    fs.writeFileSync(path.join(sysDir, 'logs', 'transcript.jsonl'), [
      JSON.stringify({ type: 'USER_INPUT', status: 'DONE', content: `Audit ${cid}`, input_tokens: 1500 }),
      JSON.stringify({ type: 'PLANNER_RESPONSE', status: 'DONE', model: 'gemini-4-neon', content: 'Done!', input_tokens: 12000, cache_read_tokens: 9000, output_tokens: 450, streaming_ms: 4500 }),
      JSON.stringify({ type: 'TOOL_RESULT', status: 'DONE', content: 'ok', input_tokens: 3000 }),
      JSON.stringify({ type: 'CHECKPOINT', status: 'DONE', input_tokens: 4000 }),
    ].join('\n') + '\n');

    fs.writeFileSync(path.join(sysDir, 'swarm', 'plan.json'), JSON.stringify({
      goal: 'Ship Cockpit v1.0',
      groups: [{ id: 'g1', title: 'Core', status: 'active', workers: ['verifier-1', 'builder-1', 'monitor'] }],
    }));
    fs.writeFileSync(path.join(sysDir, 'swarm_view', 'view.json'), JSON.stringify({
      phase: 'verifying',
      progress: 67,
      workers: [
        { name: 'verifier-1', status: 'done', summary: 'All tests green' },
        { name: 'builder-1', status: 'active', summary: 'Writing HUD' },
        { name: 'monitor', status: 'active', summary: 'Watching stalls' },
      ],
    }));
    fs.writeFileSync(path.join(tmp, cid, 'task.md'), '- [x] Step 1\n- [/] Step 2\n- [ ] Step 3\n');

    const tailer = createTranscriptTailer();
    const snap = tailer.buildTelemetrySnapshot({ brainDir: tmp, cid });
    assert.equal(snap.compactionCount, 1);
    assert.ok(snap.compactionSavedTokens > 0);
    assert.equal(snap.swarm.active, true);
    assert.equal(snap.swarm.source, 'plan+view');
    assert.equal(snap.swarm.progressPct, 67);
    const ver = snap.swarm.workers.find((w) => w.name === 'verifier-1');
    const mon = snap.swarm.workers.find((w) => w.name === 'monitor');
    assert.equal(ver.archetype, 'sentinel');
    assert.equal(mon.systemLocked, true);
    assert.equal(snap.checklist.done, 1);
    assert.equal(snap.checklist.total, 3);

    const md = exportConversationMarkdown(tmp, cid, { redact: true });
    assert.equal(md.ok, true);
    assert.equal(md.turns, 1);
    assert.equal(md.markdown.includes(cid), false);
    assert.ok(md.markdown.includes('[redacted-id]'));
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('Hardens HTTP server (Host Pinning, 403 token, 413 oversize destroy), Sidecar UI auth & CDP SHA-256 dedup', async () => {
    // 1. Unit test stream destroy on oversize
    const fakeReq = new EventEmitter();
    fakeReq.headers = {};
    fakeReq.paused = false;
    fakeReq.destroyed = false;
    fakeReq.pause = () => { fakeReq.paused = true; };
    fakeReq.destroy = () => { fakeReq.destroyed = true; };
    const p = readSmallApiJsonBody(fakeReq, 16);
    fakeReq.emit('data', Buffer.from('X'.repeat(30)));
    await assert.rejects(p, (e) => e && e.code === 'BODY_TOO_LARGE');
    assert.equal(fakeReq.paused, true);

    // 2. Live loopback HTTP + Sidecar Aux-Pane UI
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-http-'));
    const env = { ...process.env, AGY_COCKPIT_DATA_DIR: tmp, AGY_BRAIN_DIR: tmp, AGY_DISABLE_QUOTA_POLL: '1' };
    const srv = createCockpitHttpServer({ tailer: createTranscriptTailer(), env });
    let aux = null;
    try {
      const { port, token } = await srv.start(0);

      const badToken = await reqHttp({ port, reqPath: '/__telemetry', headers: { Connection: 'close' } });
      assert.equal(badToken.status, 403);
      const badHost = await reqHttp({ port, reqPath: '/__telemetry', headers: { Host: 'evil.example:80', 'X-Agy-Token': token, Connection: 'close' } });
      assert.equal(badHost.status, 403);
      const okTel = await reqHttp({ port, reqPath: '/__telemetry', headers: { 'X-Agy-Token': token, Connection: 'close' } });
      assert.equal(okTel.status, 200);
      assert.equal(okTel.json.ok, true);
      const oversizeBody = JSON.stringify({ pad: 'A'.repeat(12000) });
      const oversize = await reqHttp({
        port,
        method: 'POST',
        reqPath: '/__config',
        headers: {
          'X-Agy-Token': token,
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(oversizeBody),
          Connection: 'close',
        },
        body: oversizeBody,
      });
      assert.equal(oversize.status, 413);

      // Sidecar Aux-Pane Web UI with token auth
      aux = await startSidecarAuxWebUi({ port: 49217, token: 'secret-sidecar-tok', getState: async () => ({ ready: true }) });
      const unauthAux = await reqHttp({ port: aux.port, reqPath: '/api/state', headers: { Connection: 'close' } });
      assert.equal(unauthAux.status, 401);
      const authAux = await reqHttp({ port: aux.port, reqPath: '/api/state', headers: { 'x-sidecar-token': 'secret-sidecar-tok', Connection: 'close' } });
      assert.equal(authAux.status, 200);
      assert.equal(authAux.json.ready, true);

      // CDP helpers
      assert.equal(shouldTriggerPayloadReload('aaa', 'aaa'), false);
      assert.equal(shouldTriggerPayloadReload('aaa', 'bbb'), true);
      assert.equal(shouldTriggerPayloadReload('aaa', ''), false);
      assert.equal(isCandidateAntigravityUrl('http://127.0.0.1:50000/workbench'), true);
      assert.equal(isCandidateAntigravityUrl('https://evil.example/phish'), false);
      const pf = path.join(tmp, 'DevToolsActivePort');
      fs.writeFileSync(pf, '\uFEFF9222\n/devtools/browser\n');
      assert.equal(readDevToolsPort(pf), 9222);
    } finally {
      if (aux) await aux.close();
      await srv.close();
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
