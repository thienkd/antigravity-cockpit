'use strict';

/**
 * Antigravity 2.39+ SQLite Context Limit Reader + `agy usage` Quota Client
 * + 7-Day Weekly Linear Quota Pacing Calculator (distilled from agy-powertools).
 * 100% Zero-Dep Node.js >= 22 (`node:sqlite` lazy-loaded).
 */

const { execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const QUOTA_CACHE_TTL_MS = 60_000;

let lazySqlite = null;
function getSqliteModule() {
  if (lazySqlite !== null) return lazySqlite;
  try {
    lazySqlite = require('node:sqlite');
  } catch (_) {
    lazySqlite = false;
  }
  return lazySqlite;
}

function readVarint(buf, offset) {
  let result = 0;
  let shift = 0;
  let pos = offset;
  while (pos < buf.length && shift < 56) {
    const b = buf[pos++];
    result += (b & 0x7f) * (2 ** shift);
    if ((b & 0x80) === 0) return { value: result, nextOffset: pos };
    shift += 7;
  }
  return null;
}

function parseProtoFields(buf) {
  const fields = [];
  let pos = 0;
  while (pos < buf.length) {
    const tag = readVarint(buf, pos);
    if (!tag || tag.value <= 0) return null;
    pos = tag.nextOffset;
    const fieldNum = Math.floor(tag.value / 8);
    const wireType = tag.value & 7;
    if (wireType === 0) {
      const v = readVarint(buf, pos);
      if (!v) return null;
      pos = v.nextOffset;
      fields.push({ fieldNum, wireType, value: v.value });
    } else if (wireType === 2) {
      const len = readVarint(buf, pos);
      if (!len || pos + len.value > buf.length) return null;
      pos = len.nextOffset;
      fields.push({ fieldNum, wireType, value: buf.subarray(pos, pos + len.value) });
      pos += len.value;
    } else if (wireType === 1) {
      if (pos + 8 > buf.length) return null;
      pos += 8;
    } else if (wireType === 5) {
      if (pos + 4 > buf.length) return null;
      pos += 4;
    } else {
      return null;
    }
  }
  return fields;
}

function decodeExecutorContextLimit(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4) return 0;
  const top = parseProtoFields(buf);
  if (!top) return 0;
  for (const f of top) {
    if (f.fieldNum === 10 && f.wireType === 2) {
      const inner = parseProtoFields(f.value);
      if (!inner) continue;
      for (const f2 of inner) {
        if (f2.fieldNum === 2 && f2.wireType === 2) {
          const leaf = parseProtoFields(f2.value);
          if (!leaf) continue;
          for (const f3 of leaf) {
            if (f3.fieldNum === 5 && f3.wireType === 0 && f3.value >= 16000 && f3.value <= 4_000_000) {
              return f3.value;
            }
          }
        }
      }
    }
  }
  return 0;
}

function resolveEffectiveContextLimit(sqliteLimit, modelName = '') {
  if (Number.isFinite(sqliteLimit) && sqliteLimit >= 16000 && sqliteLimit <= 4_000_000) {
    return sqliteLimit;
  }
  const m = String(modelName || '').toLowerCase();
  if (/claude/.test(m)) return 256000;
  if (/gemini-4|gemini-3|neon|hydrogen|argon|carbon/.test(m)) return 512000;
  return 512000;
}

function readConversationContextLimitFromDb(brainDir, conversationId) {
  if (!brainDir || !conversationId) return 0;
  const sqlite = getSqliteModule();
  if (!sqlite || typeof sqlite.DatabaseSync !== 'function') return 0;
  const dbPath = path.join(brainDir, conversationId, '.system_generated', 'conversation.db');
  if (!fs.existsSync(dbPath)) return 0;
  let db = null;
  try {
    db = new sqlite.DatabaseSync(dbPath, { open: true, readOnly: true });
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all();
    for (const t of tables) {
      if (!/metadata|state|config/i.test(String(t.name))) continue;
      const cols = db.prepare(`PRAGMA table_info("${String(t.name).replace(/"/g, '')}")`).all();
      const blobCol = cols.find((c) => /blob|proto|data|value/i.test(String(c.name)));
      if (!blobCol) continue;
      const rows = db.prepare(`SELECT "${blobCol.name}" AS b FROM "${String(t.name).replace(/"/g, '')}" LIMIT 10`).all();
      for (const r of rows) {
        const b = r && r.b ? (Buffer.isBuffer(r.b) ? r.b : Buffer.from(r.b)) : null;
        if (!b) continue;
        const lim = decodeExecutorContextLimit(b);
        if (lim > 0) return lim;
      }
    }
  } catch (_) {
  } finally {
    try { if (db) db.close(); } catch (_) {}
  }
  return 0;
}

function computeWeeklyQuotaPacing(weeklyBucket, nowMs = Date.now()) {
  if (!weeklyBucket || !Number.isFinite(weeklyBucket.fraction)) {
    return {
      available: false,
      remainingPct: 100,
      expectedRemainingPct: 100,
      deltaPct: 0,
      hoursToReset: 0,
      status: 'unknown',
    };
  }
  const frac = Math.max(0, Math.min(1, Number(weeklyBucket.fraction)));
  const resetMs = weeklyBucket.resetTime ? Date.parse(weeklyBucket.resetTime) : NaN;
  const remainingMs = Number.isFinite(resetMs) ? Math.max(0, resetMs - nowMs) : SEVEN_DAYS_MS / 2;
  const expectedFrac = Math.max(0, Math.min(1, remainingMs / SEVEN_DAYS_MS));
  const delta = frac - expectedFrac;
  let status = 'ahead';
  if (delta < -0.15) status = 'burning_fast';
  else if (delta < -0.05) status = 'watch';

  return {
    available: true,
    remainingPct: Math.round(frac * 100),
    expectedRemainingPct: Math.round(expectedFrac * 100),
    deltaPct: Math.round(delta * 100),
    hoursToReset: Number((remainingMs / 3_600_000).toFixed(1)),
    status,
  };
}

function parseQuotaPayload(rawJson, nowMs = Date.now()) {
  const empty = {
    available: false,
    windows: {},
    lowAlert: false,
    weeklyPacing: computeWeeklyQuotaPacing(null, nowMs),
    fetchedAt: nowMs,
  };
  if (!rawJson || typeof rawJson !== 'object') return empty;
  const groups =
    (rawJson.command && rawJson.command.data && rawJson.command.data.groups) ||
    rawJson.groups ||
    [];
  if (!Array.isArray(groups) || groups.length === 0) return empty;

  const windows = {};
  let lowAlert = false;
  let weeklyRef = null;

  for (const g of groups) {
    const buckets = Array.isArray(g && g.buckets) ? g.buckets : [];
    for (const b of buckets) {
      const id = String((b && (b.id || b.bucketId)) || '').trim();
      const frac = Number(b && (b.remaining_fraction ?? b.remainingFraction));
      if (!id || !Number.isFinite(frac)) continue;
      const clamped = Math.max(0, Math.min(1, frac));
      const resetTime = b.reset_time || b.resetTime || null;
      const key = id.replace(/[^a-z0-9]+/gi, '_').toLowerCase();
      windows[key] = {
        id,
        fraction: clamped,
        pct: Math.round(clamped * 100),
        resetTime,
      };
      if (clamped <= 0.25) lowAlert = true;
      if (/week|7d/i.test(id) && (!weeklyRef || clamped < weeklyRef.fraction)) {
        weeklyRef = windows[key];
      }
    }
  }

  return {
    available: Object.keys(windows).length > 0,
    windows,
    lowAlert,
    weeklyPacing: computeWeeklyQuotaPacing(weeklyRef, nowMs),
    fetchedAt: nowMs,
  };
}

let cachedQuota = null;
let cachedQuotaAt = 0;

function fetchAgyQuotaSafe({ force = false, timeoutMs = 8000, env = process.env } = {}) {
  if (env.AGY_DISABLE_QUOTA_POLL === '1' || process.env.AGY_DISABLE_QUOTA_POLL === '1') {
    return Promise.resolve(cachedQuota || parseQuotaPayload(null));
  }
  const now = Date.now();
  if (!force && cachedQuota && now - cachedQuotaAt < QUOTA_CACHE_TTL_MS) {
    return Promise.resolve(cachedQuota);
  }
  return new Promise((resolve) => {
    const bin = process.platform === 'win32' ? 'agy.cmd' : 'agy';
    const child = execFile(
      bin,
      ['usage', '--json'],
      { timeout: timeoutMs, windowsHide: true, maxBuffer: 1024 * 1024 },
      (err, stdout) => {
        if (err || !stdout) {
          resolve(cachedQuota || parseQuotaPayload(null));
          return;
        }
        try {
          const parsed = parseQuotaPayload(JSON.parse(stdout));
          cachedQuota = parsed;
          cachedQuotaAt = Date.now();
          resolve(parsed);
        } catch (_) {
          resolve(cachedQuota || parseQuotaPayload(null));
        }
      }
    );
    child.on('error', () => resolve(cachedQuota || parseQuotaPayload(null)));
  });
}

module.exports = {
  decodeExecutorContextLimit,
  resolveEffectiveContextLimit,
  readConversationContextLimitFromDb,
  computeWeeklyQuotaPacing,
  parseQuotaPayload,
  fetchAgyQuotaSafe,
};
