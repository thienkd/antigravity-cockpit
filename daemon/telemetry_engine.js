'use strict';

/**
 * O(Δbytes) Transcript Telemetry Engine + Native Antigravity `/swarm` Reader
 * (`plan.json` & `swarm_view/view.json`) + Checklist Parser + Markdown Exporter.
 */

const fs = require('node:fs');
const path = require('node:path');
const { readJsonSafe, redactPii, resolveRuntimePaths } = require('./paths_config');
const { computeCacheMetrics, computeSpeedMetrics, estimateCostUsd, normalizeModelKey } = require('./pricing_analytics');
const { readConversationContextLimitFromDb, resolveEffectiveContextLimit } = require('./sqlite_quota');

const SYSTEM_SWARM_ROLES = new Set(['monitor', 'narrator']);

function mapSwarmRoleToArchetype(workerName, roleText = '', roleMap = null) {
  const name = String(workerName || '').trim().toLowerCase();
  const baseName = name.replace(/-\d+$/, '');
  if (SYSTEM_SWARM_ROLES.has(baseName) || baseName.startsWith('monitor') || baseName.startsWith('narrator')) {
    return { archetype: 'neutral', systemLocked: true };
  }
  const map = roleMap || {
    coordinator: 'architect',
    verifier: 'sentinel',
    reviewer: 'sentinel',
    auditor: 'sentinel',
    security: 'sentinel',
    builder: 'forger',
    coder: 'forger',
    frontend: 'forger',
    backend: 'forger',
    research: 'scout',
    explorer: 'scout',
    docs: 'chronicler',
    writer: 'chronicler',
  };
  const haystack = `${baseName} ${String(roleText || '').toLowerCase()}`;
  for (const [kw, arch] of Object.entries(map)) {
    if (haystack.includes(kw)) return { archetype: arch, systemLocked: false };
  }
  return { archetype: 'forger', systemLocked: false };
}

function readNativeSwarmState(brainDir, conversationId, personaRegistry = null) {
  const empty = {
    active: false,
    goal: '',
    phase: '',
    progressPct: 0,
    groups: [],
    workers: [],
    source: 'none',
  };
  if (!brainDir || !conversationId) return empty;
  const sysDir = path.join(brainDir, conversationId, '.system_generated');
  const plan = readJsonSafe(path.join(sysDir, 'swarm', 'plan.json'));
  const view = readJsonSafe(path.join(sysDir, 'swarm_view', 'view.json'));
  if (!plan && !view) return empty;

  const roleMap = (personaRegistry && personaRegistry.swarmRoleDefaults) || null;
  const personas = (personaRegistry && personaRegistry.personas) || {};
  const workersByName = new Map();

  const registerWorker = (name, patch = {}) => {
    const cleanName = String(name || '').trim();
    if (!cleanName) return;
    const prev = workersByName.get(cleanName) || {
      name: cleanName,
      status: 'active',
      role: '',
      group: '',
      progressPct: 0,
    };
    const merged = { ...prev, ...patch };
    const mapped = mapSwarmRoleToArchetype(cleanName, `${merged.role} ${merged.group}`, roleMap);
    const meta = personas[mapped.archetype] || {};
    workersByName.set(cleanName, {
      ...merged,
      archetype: mapped.archetype,
      systemLocked: mapped.systemLocked,
      icon: meta.icon || '⚙️',
    });
  };

  const groups = [];
  if (plan && Array.isArray(plan.groups)) {
    for (const g of plan.groups) {
      if (!g || typeof g !== 'object') continue;
      groups.push({
        id: String(g.id || g.title || ''),
        title: String(g.title || g.name || ''),
        status: String(g.status || 'active'),
        progressPct: Number.isFinite(Number(g.progress)) ? Math.round(Number(g.progress)) : 0,
      });
      if (Array.isArray(g.workers)) {
        for (const w of g.workers) {
          if (typeof w === 'string') registerWorker(w, { group: g.title || '', status: g.status || 'active' });
          else if (w && typeof w === 'object') {
            registerWorker(w.name || w.id, {
              group: g.title || '',
              role: w.role || w.task || '',
              status: w.status || g.status || 'active',
            });
          }
        }
      }
    }
  }

  if (view && Array.isArray(view.workers)) {
    for (const w of view.workers) {
      if (!w || typeof w !== 'object') continue;
      registerWorker(w.name || w.id, {
        status: String(w.status || 'active'),
        role: String(w.summary || w.role || ''),
        progressPct: Number.isFinite(Number(w.progress)) ? Math.round(Number(w.progress)) : 0,
      });
    }
  } else if (view && Array.isArray(view.threads)) {
    for (const th of view.threads) {
      if (!th || typeof th !== 'object') continue;
      registerWorker(th.owner || th.worker || th.name, {
        status: String(th.status || 'active'),
        role: String(th.title || th.summary || ''),
      });
    }
  }

  const workers = Array.from(workersByName.values());
  const doneCount = workers.filter((w) => ['done', 'completed'].includes(String(w.status).toLowerCase())).length;
  const computedPct = workers.length > 0 ? Math.round((doneCount / workers.length) * 100) : 0;

  return {
    active: workers.length > 0 || groups.length > 0,
    goal: String((plan && plan.goal) || (view && view.goal) || ''),
    phase: String((view && view.phase) || (plan && plan.phase) || ''),
    progressPct: (view && view.progress != null && Number.isFinite(Number(view.progress))) ? Math.round(Number(view.progress)) : computedPct,
    groups,
    workers,
    source: plan && view ? 'plan+view' : plan ? 'plan.json' : 'view.json',
  };
}

function parseChecklistProgress(brainDir, conversationId) {
  if (!brainDir || !conversationId) return { available: false, done: 0, inProgress: 0, pending: 0, total: 0, pct: 0, items: [] };
  const taskPath = path.join(brainDir, conversationId, 'task.md');
  if (!fs.existsSync(taskPath)) return { available: false, done: 0, inProgress: 0, pending: 0, total: 0, pct: 0, items: [] };
  try {
    const raw = fs.readFileSync(taskPath, 'utf8');
    const items = [];
    for (const line of raw.split(/\r?\n/)) {
      const m = line.match(/^\s*[-*]\s+\[([ xX/])\]\s+(.+)$/);
      if (!m) continue;
      const mark = m[1].toLowerCase();
      const status = mark === 'x' ? 'done' : mark === '/' ? 'in_progress' : 'pending';
      items.push({ status, text: m[2].trim().slice(0, 140) });
    }
    const done = items.filter((i) => i.status === 'done').length;
    const inProgress = items.filter((i) => i.status === 'in_progress').length;
    const pending = items.filter((i) => i.status === 'pending').length;
    const total = items.length;
    return {
      available: total > 0,
      done,
      inProgress,
      pending,
      total,
      pct: total > 0 ? Math.round((done / total) * 100) : 0,
      items: items.slice(0, 24),
    };
  } catch (_) {
    return { available: false, done: 0, inProgress: 0, pending: 0, total: 0, pct: 0, items: [] };
  }
}

function createTranscriptTailer() {
  const states = new Map();

  function getOrResetState(filePath, size) {
    let st = states.get(filePath);
    if (!st || size < st.offset) {
      st = {
        offset: 0,
        partial: '',
        turns: [],
        model: '',
        isWorking: false,
        lastUserInput: '',
        lastStepType: '',
        compactionCount: 0,
        compactionSavedTokens: 0,
        lastPreCompactTokens: 0,
        contextBuckets: { messages: 0, replies: 0, tools: 0, system: 0 },
        currentTokens: 0,
        totalOutputTokens: 0,
        totalCostUsd: 0,
        subagents: [],
        lastActivityMs: 0,
      };
      states.set(filePath, st);
    }
    return st;
  }

  function ingestEvent(st, ev) {
    if (!ev || typeof ev !== 'object') return;
    const type = String(ev.type || '').toUpperCase();
    const status = String(ev.status || '').toUpperCase();
    st.lastStepType = type;

    if (typeof ev.model === 'string' && ev.model.trim()) {
      st.model = normalizeModelKey(ev.model);
    }
    const ts = Number(ev.timestamp_ms || ev.timestampMs || Date.parse(ev.timestamp || '')) || 0;
    if (ts > 0) st.lastActivityMs = ts;

    const inp = Math.max(0, Number(ev.input_tokens) || 0);
    const cache = Math.max(0, Number(ev.cache_read_tokens) || 0);
    const out = Math.max(0, Number(ev.output_tokens) || 0);
    const totalIn = inp >= cache ? inp : inp + cache;

    if (type === 'USER_INPUT') {
      if (typeof ev.content === 'string') st.lastUserInput = ev.content.trim().slice(0, 200);
      st.contextBuckets.messages += Math.max(totalIn, Math.ceil(String(ev.content || '').length / 4));
      st.isWorking = status !== 'DONE';
    } else if (type === 'PLANNER_RESPONSE') {
      st.isWorking = status === 'RUNNING' || status === 'PENDING' || status === 'STREAMING';
      if (totalIn > 0) {
        st.lastPreCompactTokens = Math.max(st.lastPreCompactTokens, totalIn);
        st.currentTokens = totalIn;
        const knownParts = st.contextBuckets.messages + st.contextBuckets.replies + st.contextBuckets.tools;
        st.contextBuckets.system = Math.max(st.contextBuckets.system, Math.max(0, totalIn - knownParts));
      }
      if (out > 0) {
        st.contextBuckets.replies += out;
        st.totalOutputTokens += out;
      }
      if (totalIn > 0 || out > 0) {
        const cost = estimateCostUsd({ model: st.model, inputTokens: inp, cacheReadTokens: cache, outputTokens: out });
        st.totalCostUsd = Number((st.totalCostUsd + cost).toFixed(6));
        st.turns.push({
          model: st.model,
          inputTokens: inp,
          cacheReadTokens: cache,
          outputTokens: out,
          timestampMs: ts,
          durationMs: Number(ev.duration_ms || ev.durationMs) || 0,
          streamingMs: Number(ev.streaming_ms || ev.streamingMs) || 0,
          ttftMs: Number(ev.ttft_ms || ev.ttftMs) || 0,
        });
        if (st.turns.length > 200) st.turns.shift();
      }
      if (Array.isArray(ev.tool_calls)) {
        for (const tc of ev.tool_calls) {
          if (tc && tc.name === 'invoke_subagent' && tc.args) {
            st.subagents.push({
              name: String(tc.args.Role || tc.args.TypeName || 'subagent').slice(0, 48),
              type: String(tc.args.TypeName || 'subagent'),
              status: 'active',
            });
            if (st.subagents.length > 12) st.subagents.shift();
          }
        }
      }
    } else if (type === 'TOOL_RESULT') {
      st.contextBuckets.tools += Math.max(totalIn, Math.ceil(String(ev.content || '').length / 4));
    } else if (type === 'CHECKPOINT') {
      st.compactionCount++;
      const afterTok = totalIn > 0 ? totalIn : Math.round(st.currentTokens * 0.35);
      if (st.lastPreCompactTokens > afterTok) {
        st.compactionSavedTokens += st.lastPreCompactTokens - afterTok;
      }
      st.currentTokens = afterTok;
      st.lastPreCompactTokens = afterTok;
      st.contextBuckets = {
        messages: Math.round(afterTok * 0.2),
        replies: Math.round(afterTok * 0.25),
        tools: Math.round(afterTok * 0.15),
        system: Math.max(0, afterTok - Math.round(afterTok * 0.6)),
      };
    }
  }

  function readTranscriptIncremental(filePath) {
    try {
      const stFile = fs.statSync(filePath);
      if (!stFile.isFile()) return null;
      const st = getOrResetState(filePath, stFile.size);
      const delta = stFile.size - st.offset;
      if (delta > 0) {
        // Bound single delta read to 2 MB tail for responsiveness
        const readStart = delta > 2 * 1024 * 1024 ? stFile.size - 2 * 1024 * 1024 : st.offset;
        const readLen = stFile.size - readStart;
        const buf = Buffer.allocUnsafe(readLen);
        const fd = fs.openSync(filePath, 'r');
        try {
          fs.readSync(fd, buf, 0, readLen, readStart);
        } finally {
          fs.closeSync(fd);
        }
        st.offset = stFile.size;
        const text = st.partial + buf.toString('utf8');
        const lines = text.split(/\r?\n/);
        st.partial = lines.pop() || '';
        for (const line of lines) {
          if (!line || line[0] !== '{') continue;
          try {
            ingestEvent(st, JSON.parse(line));
          } catch (_) {}
        }
      }
      return st;
    } catch (_) {
      return null;
    }
  }

  function findLatestMainConversationId(brainDir) {
    if (!brainDir || !fs.existsSync(brainDir)) return '';
    try {
      const entries = fs.readdirSync(brainDir, { withFileTypes: true })
        .filter((e) => e.isDirectory() && /^[0-9a-f-]{8,}$/i.test(e.name));
      let best = '';
      let bestMtime = 0;
      for (const e of entries) {
        const sysDir = path.join(brainDir, e.name, '.system_generated');
        const tr = path.join(sysDir, 'logs', 'transcript.jsonl');
        // Skip pure subagent conversations that received initial prompt via messages/
        const msgDir = path.join(sysDir, 'messages');
        if (fs.existsSync(msgDir)) {
          try {
            const msgEntries = fs.readdirSync(msgDir);
            if (msgEntries.length > 0 && !fs.existsSync(path.join(sysDir, 'swarm', 'plan.json'))) {
              continue;
            }
          } catch (_) {}
        }
        try {
          const st = fs.statSync(tr);
          if (st.isFile() && st.mtimeMs > bestMtime) {
            bestMtime = st.mtimeMs;
            best = e.name;
          }
        } catch (_) {}
      }
      return best;
    } catch (_) {
      return '';
    }
  }

  function buildTelemetrySnapshot({ brainDir, cid = 'latest', personaRegistry = null, env = process.env } = {}) {
    const resolvedCid = !cid || cid === 'latest' ? findLatestMainConversationId(brainDir) : cid;
    const trPath = resolvedCid
      ? path.join(brainDir, resolvedCid, '.system_generated', 'logs', 'transcript.jsonl')
      : '';
    const st = trPath ? readTranscriptIncremental(trPath) : null;
    const sqliteLimit = resolvedCid ? readConversationContextLimitFromDb(brainDir, resolvedCid) : 0;
    const model = (st && st.model) || 'gemini-4-neon';
    const contextLimit = resolveEffectiveContextLimit(sqliteLimit, model);
    const currentTokens = st ? st.currentTokens : 0;
    const contextPct = contextLimit > 0 ? Math.min(100, Number(((currentTokens / contextLimit) * 100).toFixed(1))) : 0;

    const cache = computeCacheMetrics(st ? st.turns : []);
    const speed = computeSpeedMetrics(st ? st.turns : []);
    const swarm = readNativeSwarmState(brainDir, resolvedCid, personaRegistry);
    const checklist = parseChecklistProgress(brainDir, resolvedCid);

    const { hookActivityPath } = resolveRuntimePaths(env);
    const hookActivity = readJsonSafe(hookActivityPath, { state: 'idle', turnToolCount: 0, updatedAt: 0 });

    return {
      conversationId: resolvedCid,
      model,
      isWorking: Boolean((st && st.isWorking) || hookActivity.state === 'working'),
      currentTokens,
      contextLimit,
      contextPct,
      contextBuckets: st ? { ...st.contextBuckets } : { messages: 0, replies: 0, tools: 0, system: 0 },
      compactionCount: st ? st.compactionCount : 0,
      compactionSavedTokens: st ? st.compactionSavedTokens : 0,
      totalOutputTokens: st ? st.totalOutputTokens : 0,
      sessionCostUsd: st ? Number(st.totalCostUsd.toFixed(4)) : 0,
      cache,
      speed,
      swarm,
      checklist,
      hookActivity,
      subagents: st ? st.subagents.slice(-8) : [],
      timestamp: Date.now(),
    };
  }

  return {
    readTranscriptIncremental,
    findLatestMainConversationId,
    buildTelemetrySnapshot,
  };
}

function exportConversationMarkdown(brainDir, cid, { redact = true, env = process.env } = {}) {
  const trPath = path.join(brainDir, cid, '.system_generated', 'logs', 'transcript.jsonl');
  if (!fs.existsSync(trPath)) {
    return { ok: false, error: 'Transcript not found', markdown: '' };
  }
  const raw = fs.readFileSync(trPath, 'utf8');
  const lines = raw.split(/\r?\n/).filter((l) => l && l[0] === '{');
  const out = [];
  out.push(`# Antigravity Session Export`);
  out.push('');
  out.push(`- **Conversation:** \`${redact ? '[redacted-id]' : cid}\``);
  out.push(`- **Exported At:** ${new Date().toISOString()}`);
  out.push(`- **PII Redaction:** ${redact ? 'Enabled' : 'Disabled'}`);
  out.push('');
  out.push('---');
  out.push('');

  let turnNum = 0;
  for (const line of lines) {
    let ev;
    try { ev = JSON.parse(line); } catch (_) { continue; }
    const type = String(ev.type || '').toUpperCase();
    const content = typeof ev.content === 'string' ? ev.content.trim() : '';
    if (!content) continue;
    const clean = redact ? redactPii(content, env) : content;
    if (type === 'USER_INPUT') {
      turnNum++;
      out.push(`## Turn ${turnNum} — User`);
      out.push('');
      out.push(clean);
      out.push('');
    } else if (type === 'PLANNER_RESPONSE') {
      const modelTag = ev.model ? ` (\`${ev.model}\`)` : '';
      out.push(`### Assistant${modelTag}`);
      out.push('');
      out.push(clean);
      out.push('');
    }
  }
  return { ok: true, turns: turnNum, markdown: out.join('\n') };
}

module.exports = {
  SYSTEM_SWARM_ROLES,
  mapSwarmRoleToArchetype,
  readNativeSwarmState,
  parseChecklistProgress,
  createTranscriptTailer,
  exportConversationMarkdown,
};
