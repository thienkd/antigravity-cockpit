'use strict';

/**
 * Local Pricing, Cache Hit Rate / Cache-Drop Detector, Streaming Speed (tok/s, TTFT),
 * and Unified Desktop + CLI 30-Day Activity Heatmap Engine.
 * Distilled from WhiteBr1ck/agy-powertools (MIT) — 100% Zero-Dep Node.js >= 22.
 */

const fs = require('node:fs');
const path = require('node:path');

// Reference USD pricing per 1M tokens (local estimation only)
const MODEL_RATES = Object.freeze([
  { prefix: 'gemini-4-hydrogen', input: 1.25, cacheRead: 0.125, output: 10.0 },
  { prefix: 'gemini-4-neon', input: 0.50, cacheRead: 0.05, output: 3.0 },
  { prefix: 'gemini-4-argon', input: 2.00, cacheRead: 0.20, output: 12.0 },
  { prefix: 'gemini-4-carbon', input: 0.30, cacheRead: 0.03, output: 2.50 },
  { prefix: 'gemini-2.5-pro', input: 1.25, cacheRead: 0.31, output: 10.0 },
  { prefix: 'gemini-2.5-flash', input: 0.15, cacheRead: 0.0375, output: 0.60 },
  { prefix: 'claude-opus', input: 15.0, cacheRead: 1.50, output: 75.0 },
  { prefix: 'claude-sonnet', input: 3.0, cacheRead: 0.30, output: 15.0 },
  { prefix: 'claude-haiku', input: 0.80, cacheRead: 0.08, output: 4.0 },
]);

const DEFAULT_RATE = Object.freeze({ prefix: 'default', input: 1.0, cacheRead: 0.10, output: 5.0 });

function normalizeModelKey(rawModel) {
  const s = String(rawModel || '').trim().toLowerCase();
  if (!s) return 'gemini-4-neon';
  if (/hydrogen/i.test(s)) return 'gemini-4-hydrogen';
  if (/neon/i.test(s)) return 'gemini-4-neon';
  if (/argon/i.test(s)) return 'gemini-4-argon';
  if (/carbon/i.test(s)) return 'gemini-4-carbon';
  const claude = s.match(/claude[\s-]*(opus|sonnet|haiku)/i);
  if (claude) return `claude-${claude[1].toLowerCase()}`;
  const g25 = s.match(/gemini[\s-]*2\.5[\s-]*(pro|flash)/i);
  if (g25) return `gemini-2.5-${g25[1].toLowerCase()}`;
  return s.replace(/[^a-z0-9._-]+/g, '-').slice(0, 48);
}

function resolveModelRate(model) {
  const key = normalizeModelKey(model);
  return MODEL_RATES.find((r) => key.startsWith(r.prefix)) || DEFAULT_RATE;
}

function estimateCostUsd({ model = '', inputTokens = 0, cacheReadTokens = 0, outputTokens = 0 }) {
  const rate = resolveModelRate(model);
  const inp = Math.max(0, Number(inputTokens) || 0);
  const cache = Math.max(0, Number(cacheReadTokens) || 0);
  const out = Math.max(0, Number(outputTokens) || 0);
  const uncachedInput = Math.max(0, inp - cache);
  const usd =
    (uncachedInput * rate.input + cache * rate.cacheRead + out * rate.output) / 1_000_000;
  return Number(usd.toFixed(6));
}

function computeCacheMetrics(turns = []) {
  let totalInput = 0;
  let totalCacheRead = 0;
  let prevHitRate = null;
  let prevTs = 0;
  let cacheDropCount = 0;
  let lastCacheDrop = null;

  for (const t of turns) {
    const inp = Math.max(0, Number(t.inputTokens) || 0);
    const cache = Math.max(0, Number(t.cacheReadTokens) || 0);
    const denom = inp >= cache ? inp : inp + cache;
    if (denom <= 0) continue;
    totalInput += denom;
    totalCacheRead += Math.min(cache, denom);

    const rate = Math.min(1, cache / denom);
    const ts = Number(t.timestampMs) || 0;
    if (
      prevHitRate !== null &&
      prevHitRate >= 0.45 &&
      rate <= prevHitRate - 0.35 &&
      denom >= 4000 &&
      (ts === 0 || prevTs === 0 || (ts - prevTs >= 0 && ts - prevTs <= 5 * 60 * 1000))
    ) {
      cacheDropCount++;
      lastCacheDrop = {
        fromPct: Math.round(prevHitRate * 100),
        toPct: Math.round(rate * 100),
        timestampMs: ts,
      };
    }
    prevHitRate = rate;
    if (ts > 0) prevTs = ts;
  }

  const hitRate = totalInput > 0 ? totalCacheRead / totalInput : 0;
  return {
    hitRate: Number(hitRate.toFixed(4)),
    hitPct: Math.round(hitRate * 100),
    totalInput,
    totalCacheRead,
    cacheDropCount,
    cacheDropAlert: cacheDropCount > 0,
    lastCacheDrop,
  };
}

function computeSpeedMetrics(turns = []) {
  const speeds = [];
  const ttfts = [];
  for (const t of turns) {
    const outTok = Math.max(0, Number(t.outputTokens) || 0);
    const streamMs = Number(t.streamingMs) || Number(t.durationMs) || 0;
    const ttftMs = Number(t.ttftMs) || 0;
    if (ttftMs > 0 && ttftMs < 120_000) ttfts.push(ttftMs);
    if (outTok >= 10 && streamMs >= 100 && streamMs < 600_000) {
      const tokPerSec = outTok / (streamMs / 1000);
      if (tokPerSec > 0.5 && tokPerSec < 2000) speeds.push(tokPerSec);
    }
  }
  const avgSpeed = speeds.length ? speeds.reduce((a, b) => a + b, 0) / speeds.length : 0;
  const lastSpeed = speeds.length ? speeds[speeds.length - 1] : 0;
  const avgTtftMs = ttfts.length ? ttfts.reduce((a, b) => a + b, 0) / ttfts.length : 0;
  return {
    lastTokPerSec: Number(lastSpeed.toFixed(1)),
    avgTokPerSec: Number(avgSpeed.toFixed(1)),
    avgTtftMs: Math.round(avgTtftMs),
    samples: speeds.length,
  };
}

function parseTranscriptQuickStats(transcriptPath) {
  const out = {
    tokens: 0,
    inputTokens: 0,
    cacheReadTokens: 0,
    outputTokens: 0,
    turns: 0,
    model: '',
    costUsd: 0,
    dayKey: '',
  };
  try {
    const st = fs.statSync(transcriptPath);
    if (!st.isFile() || st.size === 0) return out;
    out.dayKey = new Date(st.mtimeMs).toISOString().slice(0, 10);
    // Cap scan per file to last 512 KB for instant startup
    const readLen = Math.min(st.size, 512 * 1024);
    const fd = fs.openSync(transcriptPath, 'r');
    const buf = Buffer.allocUnsafe(readLen);
    try {
      fs.readSync(fd, buf, 0, readLen, st.size - readLen);
    } finally {
      fs.closeSync(fd);
    }
    const lines = buf.toString('utf8').split(/\r?\n/);
    for (const line of lines) {
      if (!line || line[0] !== '{') continue;
      let ev;
      try { ev = JSON.parse(line); } catch (_) { continue; }
      if (ev.model && typeof ev.model === 'string') out.model = normalizeModelKey(ev.model);
      const inp = Number(ev.input_tokens) || 0;
      const cache = Number(ev.cache_read_tokens) || 0;
      const ot = Number(ev.output_tokens) || 0;
      if (inp > 0 || cache > 0 || ot > 0) {
        out.inputTokens += inp;
        out.cacheReadTokens += cache;
        out.outputTokens += ot;
        out.tokens += inp + ot;
        out.turns++;
        out.costUsd += estimateCostUsd({
          model: out.model,
          inputTokens: inp,
          cacheReadTokens: cache,
          outputTokens: ot,
        });
      }
    }
    out.costUsd = Number(out.costUsd.toFixed(4));
  } catch (_) {}
  return out;
}

function scanBrainSource(brainDir, sourceLabel, maxConversations = 80) {
  const rows = [];
  if (!brainDir || !fs.existsSync(brainDir)) return rows;
  try {
    const entries = fs.readdirSync(brainDir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && /^[0-9a-f-]{8,}$/i.test(e.name));
    const withMtime = [];
    for (const e of entries) {
      const tr = path.join(brainDir, e.name, '.system_generated', 'logs', 'transcript.jsonl');
      try {
        const st = fs.statSync(tr);
        if (st.isFile() && st.size > 0) withMtime.push({ cid: e.name, tr, mtimeMs: st.mtimeMs });
      } catch (_) {}
    }
    withMtime.sort((a, b) => b.mtimeMs - a.mtimeMs);
    for (const item of withMtime.slice(0, maxConversations)) {
      const stats = parseTranscriptQuickStats(item.tr);
      if (stats.turns > 0) {
        rows.push({ ...stats, source: sourceLabel, cid: item.cid });
      }
    }
  } catch (_) {}
  return rows;
}

function aggregateUsageHistory({ desktopBrainDir, cliBrainDir, days = 30, nowMs = Date.now() } = {}) {
  const desktopRows = scanBrainSource(desktopBrainDir, 'desktop');
  const cliRows = scanBrainSource(cliBrainDir, 'cli');
  const allRows = [...desktopRows, ...cliRows];

  const dayMap = new Map();
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(nowMs - i * 86_400_000).toISOString().slice(0, 10);
    dayMap.set(d, { date: d, tokens: 0, turns: 0, costUsd: 0, level: 0 });
  }

  const modelMap = new Map();
  let desktopTokens = 0;
  let cliTokens = 0;
  let totalCostUsd = 0;

  for (const r of allRows) {
    if (r.source === 'desktop') desktopTokens += r.tokens;
    else cliTokens += r.tokens;
    totalCostUsd += r.costUsd;

    if (dayMap.has(r.dayKey)) {
      const cell = dayMap.get(r.dayKey);
      cell.tokens += r.tokens;
      cell.turns += r.turns;
      cell.costUsd = Number((cell.costUsd + r.costUsd).toFixed(4));
    }

    const mKey = r.model || 'unknown';
    const cur = modelMap.get(mKey) || {
      model: mKey,
      inputTokens: 0,
      cacheReadTokens: 0,
      outputTokens: 0,
      turns: 0,
      costUsd: 0,
    };
    cur.inputTokens += r.inputTokens;
    cur.cacheReadTokens += r.cacheReadTokens;
    cur.outputTokens += r.outputTokens;
    cur.turns += r.turns;
    cur.costUsd = Number((cur.costUsd + r.costUsd).toFixed(4));
    modelMap.set(mKey, cur);
  }

  const heatmap = Array.from(dayMap.values());
  const maxTokens = Math.max(1, ...heatmap.map((c) => c.tokens));
  for (const cell of heatmap) {
    if (cell.tokens <= 0) cell.level = 0;
    else if (cell.tokens < maxTokens * 0.25) cell.level = 1;
    else if (cell.tokens < maxTokens * 0.50) cell.level = 2;
    else if (cell.tokens < maxTokens * 0.75) cell.level = 3;
    else cell.level = 4;
  }

  const models = Array.from(modelMap.values())
    .map((m) => ({
      ...m,
      cacheHitPct: m.inputTokens > 0 ? Math.round((Math.min(m.cacheReadTokens, m.inputTokens) / m.inputTokens) * 100) : 0,
    }))
    .sort((a, b) => (b.inputTokens + b.outputTokens) - (a.inputTokens + a.outputTokens));

  return {
    days,
    heatmap,
    models,
    sources: {
      desktopTokens,
      cliTokens,
      desktopConversations: desktopRows.length,
      cliConversations: cliRows.length,
    },
    totalTokens: desktopTokens + cliTokens,
    totalCostUsd: Number(totalCostUsd.toFixed(4)),
  };
}

module.exports = {
  MODEL_RATES,
  normalizeModelKey,
  resolveModelRate,
  estimateCostUsd,
  computeCacheMetrics,
  computeSpeedMetrics,
  aggregateUsageHistory,
};
