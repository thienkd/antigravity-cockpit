'use strict';

/**
 * Hardened Loopback HTTP Server (127.0.0.1 + Host Pinning + 256-bit Token + 413 Destroy)
 * + Native Antigravity Sidecar Aux-Pane Web UI Server (`ANTIGRAVITY_SIDECAR_WEB_PORT`).
 */

const crypto = require('node:crypto');
const http = require('node:http');
const { URL } = require('node:url');
const { getPluginVersion, readConfig, resolveRuntimePaths, stripProtoKeys, writeConfig } = require('./paths_config');
const { readGitContext } = require('./git_context');
const { aggregateUsageHistory } = require('./pricing_analytics');
const { fetchAgyQuotaSafe } = require('./sqlite_quota');
const { exportConversationMarkdown } = require('./telemetry_engine');
const { installPackObject, listAllThemes } = require('./pack_manager');

function isLoopbackAddress(addr) {
  return addr === '127.0.0.1' || addr === '::ffff:127.0.0.1' || addr === '::1';
}

function timingSafeTokenEqual(provided, expected) {
  if (!provided || !expected) return false;
  const a = Buffer.from(String(provided), 'utf8');
  const b = Buffer.from(String(expected), 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function readSmallApiJsonBody(req, maxBytes = 8192) {
  return new Promise((resolve, reject) => {
    let total = 0;
    let settled = false;
    const chunks = [];
    const finish = (err, val) => {
      if (settled) return;
      settled = true;
      if (err) reject(err);
      else resolve(val);
    };
    const rejectOversize = () => {
      chunks.length = 0;
      const err = new Error('Body too large');
      err.code = 'BODY_TOO_LARGE';
      if (typeof req.pause === 'function') {
        try { req.pause(); } catch (_) {}
      }
      finish(err);
      const t = setTimeout(() => {
        try {
          if (!req.destroyed && typeof req.destroy === 'function') req.destroy();
        } catch (_) {}
      }, 150);
      if (typeof t.unref === 'function') t.unref();
    };
    const declared = req && req.headers ? Number(req.headers['content-length']) : NaN;
    if (Number.isFinite(declared) && declared > maxBytes) {
      rejectOversize();
      return;
    }
    req.on('data', (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        rejectOversize();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      try {
        const raw = Buffer.concat(chunks).toString('utf8').trim();
        finish(null, raw ? stripProtoKeys(JSON.parse(raw)) : {});
      } catch (err) {
        finish(err);
      }
    });
    req.on('error', (err) => finish(err));
  });
}

function createCockpitHttpServer({
  token = crypto.randomBytes(32).toString('hex'),
  tailer,
  personaRegistry,
  onConfigChanged,
  getCdpStatus = () => ({ connected: false, pages: 0 }),
  env = process.env,
} = {}) {
  const sseClients = new Set();
  const paths = resolveRuntimePaths(env);

  function sendJson(res, status, obj, extraHeaders = {}, onEnd) {
    if (res.writableEnded || res.destroyed) return;
    const body = JSON.stringify(obj);
    res.writeHead(status, {
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(body),
      ...extraHeaders,
    });
    res.end(body, onEnd);
  }

  let boundPort = 0;
  const server = http.createServer(async (req, res) => {
    const remote = req.socket && req.socket.remoteAddress;
    if (!isLoopbackAddress(remote)) {
      return sendJson(res, 403, { ok: false, error: 'Loopback only' });
    }
    const hostHdr = String(req.headers.host || '').trim().toLowerCase();
    if (boundPort > 0 && hostHdr !== `127.0.0.1:${boundPort}` && hostHdr !== `localhost:${boundPort}`) {
      return sendJson(res, 403, { ok: false, error: 'Host pinning mismatch' });
    }

    const url = new URL(req.url || '/', `http://127.0.0.1:${boundPort || 80}`);
    const pathname = url.pathname;
    const providedToken = String(req.headers['x-agy-token'] || url.searchParams.get('token') || '');
    if (!timingSafeTokenEqual(providedToken, token)) {
      return sendJson(res, 403, { ok: false, error: 'Invalid token' });
    }

    if (pathname === '/__telemetry' && req.method === 'GET') {
      const cid = url.searchParams.get('cid') || 'latest';
      const ws = url.searchParams.get('workspace') || readConfig(env).activeWorkspace || '';
      const snap = tailer.buildTelemetrySnapshot({ brainDir: paths.brainDir, cid, personaRegistry, env });
      const quota = await fetchAgyQuotaSafe({ env });
      const git = readGitContext(ws);
      return sendJson(res, 200, { ok: true, version: getPluginVersion(), telemetry: snap, quota, git, cdp: getCdpStatus() });
    }

    if (pathname === '/__analytics' && req.method === 'GET') {
      const history = aggregateUsageHistory({
        desktopBrainDir: paths.brainDir,
        cliBrainDir: paths.cliBrainDir,
        days: 30,
      });
      return sendJson(res, 200, { ok: true, analytics: history });
    }

    if (pathname === '/__themes' && req.method === 'GET') {
      return sendJson(res, 200, { ok: true, config: readConfig(env), themes: listAllThemes(env) });
    }

    if (pathname === '/__config' && req.method === 'POST') {
      try {
        const patch = await readSmallApiJsonBody(req, 8192);
        const saved = writeConfig(patch, env);
        if (typeof onConfigChanged === 'function') onConfigChanged(saved);
        return sendJson(res, 200, { ok: true, config: saved });
      } catch (err) {
        if (err && err.code === 'BODY_TOO_LARGE') {
          return sendJson(res, 413, { ok: false, error: 'Body too large' }, { Connection: 'close' }, () => {
            try { if (!req.destroyed) req.destroy(); } catch (_) {}
          });
        }
        return sendJson(res, 400, { ok: false, error: 'Invalid JSON' });
      }
    }

    if (pathname === '/__export_md' && req.method === 'POST') {
      try {
        const body = await readSmallApiJsonBody(req, 4096);
        const cid = body.cid || tailer.findLatestMainConversationId(paths.brainDir);
        const out = exportConversationMarkdown(paths.brainDir, cid, { redact: body.redact !== false, env });
        return sendJson(res, out.ok ? 200 : 404, out);
      } catch (err) {
        if (err && err.code === 'BODY_TOO_LARGE') {
          return sendJson(res, 413, { ok: false, error: 'Body too large' }, { Connection: 'close' }, () => {
            try { if (!req.destroyed) req.destroy(); } catch (_) {}
          });
        }
        return sendJson(res, 400, { ok: false, error: 'Invalid JSON' });
      }
    }

    if (pathname === '/__pack_install' && req.method === 'POST') {
      try {
        const body = await readSmallApiJsonBody(req, 10 * 1024 * 1024);
        const resPack = installPackObject(body, env);
        return sendJson(res, resPack.ok ? 200 : 400, resPack);
      } catch (err) {
        if (err && err.code === 'BODY_TOO_LARGE') {
          return sendJson(res, 413, { ok: false, error: 'Body too large' }, { Connection: 'close' }, () => {
            try { if (!req.destroyed) req.destroy(); } catch (_) {}
          });
        }
        return sendJson(res, 400, { ok: false, error: 'Invalid pack payload' });
      }
    }

    if (pathname === '/__events' && req.method === 'GET') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      });
      res.write(`data: ${JSON.stringify({ type: 'hello', version: getPluginVersion() })}\n\n`);
      sseClients.add(res);
      req.on('close', () => sseClients.delete(res));
      return;
    }

    return sendJson(res, 404, { ok: false, error: 'Not found' });
  });

  function broadcastEvent(obj) {
    const payload = `data: ${JSON.stringify(obj)}\n\n`;
    for (const client of sseClients) {
      try { client.write(payload); } catch (_) { sseClients.delete(client); }
    }
  }

  return {
    token,
    server,
    broadcastEvent,
    start(port = 0) {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, '127.0.0.1', () => {
          boundPort = server.address().port;
          resolve({ port: boundPort, token });
        });
      });
    },
    close() {
      for (const c of sseClients) {
        try { c.end(); } catch (_) {}
      }
      sseClients.clear();
      return new Promise((resolve) => {
        server.close(() => resolve());
        if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
      });
    },
  };
}

function startSidecarAuxWebUi({
  port = Number(process.env.ANTIGRAVITY_SIDECAR_WEB_PORT || 0),
  token = String(process.env.ANTIGRAVITY_SIDECAR_UI_TOKEN || '').trim(),
  getState,
} = {}) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return Promise.resolve({ active: false, close: async () => {} });
  }
  const server = http.createServer(async (req, res) => {
    const remote = req.socket && req.socket.remoteAddress;
    if (!isLoopbackAddress(remote)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    const url = new URL(req.url || '/', `http://127.0.0.1:${port}`);
    if (url.pathname === '/api/state') {
      const provided = String(req.headers['x-sidecar-token'] || url.searchParams.get('token') || '');
      if (token && !timingSafeTokenEqual(provided, token)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Unauthorized' }));
        return;
      }
      const data = typeof getState === 'function' ? await getState() : {};
      const body = JSON.stringify({ ok: true, version: getPluginVersion(), ...data });
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(body);
      return;
    }
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Cockpit &amp; Theme Studio</title><style>body{margin:0;padding:14px;font:13px/1.5 system-ui,sans-serif;background:var(--background,#0f172a);color:var(--foreground,#f8fafc)}.card{background:var(--card,rgba(30,41,59,.7));border:1px solid var(--border,rgba(56,189,248,.25));border-radius:10px;padding:12px;margin-bottom:10px}h1{font-size:15px;margin:0 0 8px}pre{white-space:pre-wrap;font-size:11px;margin:0;color:var(--muted-foreground,#94a3b8)}</style></head><body><div class="card"><h1>Cockpit &amp; Theme Studio (Sidecar Aux-Pane)</h1><div id="status">Loading live telemetry...</div></div><div class="card"><pre id="dump"></pre></div><script>(async()=>{try{const q=new URLSearchParams(location.search);const t=q.get('token')||'';const r=await fetch('/api/state'+(t?'?token='+encodeURIComponent(t):''));const d=await r.json();document.getElementById('status').textContent='v'+(d.version||'1.0.0')+' • '+(d.telemetry?.model||'ready')+' • Cache '+(d.telemetry?.cache?.hitPct??0)+'%';document.getElementById('dump').textContent=JSON.stringify(d,null,2);}catch(e){document.getElementById('status').textContent='Sidecar ready';}})();</script></body></html>`;
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(html);
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      resolve({
        active: true,
        port: server.address().port,
        close: () => new Promise((done) => {
          server.close(() => done());
          if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
        }),
      });
    });
  });
}

module.exports = {
  isLoopbackAddress,
  timingSafeTokenEqual,
  readSmallApiJsonBody,
  createCockpitHttpServer,
  startSidecarAuxWebUi,
};
