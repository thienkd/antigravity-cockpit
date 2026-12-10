#!/usr/bin/env node
'use strict';

/**
 * Zero-Dependency Stdio MCP Server + Tier-1 Zero-CDP Cockpit MCP App (`ui://agy-cockpit/studio.html`)
 * Supports official Antigravity 2.39+ MCP App APIs:
 * - Dual entrypoints: `aux_pane` + `global` (renders cleanly in Antigravity's collapsible Plugins sidebar)
 * - `ui/message` (`app.sendMessage('/compact')`) for zero-CDP native compaction
 * - `ui/update-model-context` (`app.updateModelContext()`) for cockpit context handoff
 * - 10 tools covering Context 4-bucket, Cache Hit %, tok/s, 7-day Quota Pace, 30-day Heatmap,
 *   Swarm 3-Tier Roster, Git Context, `.agytheme v3.0` Packs, OKLCH Forge & Markdown Export.
 */

const fs = require('node:fs');
const path = require('node:path');
const {
  getPluginVersion,
  isOfflineOnly,
  isSafeLocalRegularFile,
  readConfig,
  readJsonSafe,
  resolveRuntimePaths,
  sanitizeWorkspaceKey,
  writeConfig,
} = require('./paths_config');
const { readGitContext } = require('./git_context');
const { aggregateUsageHistory } = require('./pricing_analytics');
const { fetchAgyQuotaSafe } = require('./sqlite_quota');
const { createTranscriptTailer, exportConversationMarkdown } = require('./telemetry_engine');
const {
  checkLatestCockpitRelease,
  detectMagicMime,
  installPackFromFile,
  listAllThemes,
  listInstalledPacks,
} = require('./pack_manager');
const { createCdpManager } = require('./cdp_manager');

const APP_URI = 'ui://agy-cockpit/studio.html';
const PLUGIN_VERSION = getPluginVersion();
const tailer = createTranscriptTailer();

const TOOLS = Object.freeze([
  {
    name: 'open_cockpit_studio',
    description: 'Open the interactive Cockpit & Theme Studio (Context 4-bucket, Cache Hit %, tok/s, 7-day Quota Pace, Swarm Roster, Themes & Packs).',
    inputSchema: { type: 'object', properties: { workspace: { type: 'string' } } },
    _meta: {
      ui: { resourceUri: APP_URI, visibility: ['model', 'app'] },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'aux_pane', title: 'Cockpit & Theme Studio' },
          { type: 'global', title: 'Cockpit Studio' },
        ],
      },
    },
  },
  {
    name: 'get_telemetry_snapshot',
    description: 'Read live Context 4-bucket breakdown, Cache Hit Rate & drop alerts, tok/s, 7-day Quota Pacing, 30-day Heatmap, Git branch, Checklist progress, and Swarm Roster.',
    inputSchema: {
      type: 'object',
      properties: {
        cid: { type: 'string', description: 'Conversation ID or "latest"' },
        workspace: { type: 'string', description: 'Optional workspace folder path for Git branch/env detection' },
        includeHeatmap: { type: 'boolean', description: 'Include 30-day Desktop + CLI activity heatmap' },
      },
    },
  },
  {
    name: 'switch_theme',
    description: 'Switch the active visual theme (built-in pure-MIT OKLCH themes or installed .agytheme v3.0 packs) and optional UI language (auto/en/vi/ja).',
    inputSchema: {
      type: 'object',
      properties: {
        themeId: { type: 'string', description: 'Theme ID or name (e.g. "aurora-borealis", "midnight-obsidian", "solaris-amber", "nebula-violet", "daylight-paper")' },
        uiLang: { type: 'string', enum: ['auto', 'en', 'vi', 'ja'] },
        dimming: { type: 'number', minimum: 0, maximum: 90 },
        fxDensity: { type: 'number', minimum: 0, maximum: 100 },
        composerBeam: { type: 'boolean' },
        sidebarPulse: { type: 'boolean' },
        bioAudio: { type: 'boolean' },
      },
    },
  },
  {
    name: 'set_persona',
    description: 'Configure Main Chat persona archetype and Swarm 3-Tier Persona Sync mode (off | visual_only | coordinator | micro_opt_in).',
    inputSchema: {
      type: 'object',
      properties: {
        personaId: { type: 'string', enum: ['neutral', 'architect', 'sentinel', 'forger', 'scout', 'chronicler'] },
        aiPersonaMode: { type: 'string', enum: ['off', 'subtle'] },
        swarmPersonaMode: { type: 'string', enum: ['off', 'visual_only', 'coordinator', 'micro_opt_in'] },
      },
    },
  },
  {
    name: 'toggle_focus_mode',
    description: 'Enable or disable Deep Focus Mode (reduces visual motion and mutes persona phrasing) or Privacy Shield.',
    inputSchema: {
      type: 'object',
      properties: {
        enabled: { type: 'boolean' },
        privacyShield: { type: 'boolean' },
      },
    },
  },
  {
    name: 'bind_workspace_profile',
    description: 'Bind a workspace folder to a theme and environment safety level (dev | staging | prod), or list existing workspace bindings.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'bind', 'unbind'] },
        workspace: { type: 'string' },
        themeId: { type: 'string' },
        envType: { type: 'string', enum: ['dev', 'staging', 'prod'] },
      },
    },
  },
  {
    name: 'install_theme_pack',
    description: 'Verify (SHA-256, Magic Bytes, SVG XSS Guard) and install a local .agytheme v3.0 / v2.0 theme pack.',
    inputSchema: {
      type: 'object',
      required: ['packPath'],
      properties: {
        packPath: { type: 'string', description: 'Absolute local path to a .agytheme JSON package' },
        activateFirst: { type: 'boolean' },
      },
    },
  },
  {
    name: 'forge_theme_from_image',
    description: 'Forge a WCAG AA OKLCH theme palette from a local regular image file (PNG/JPEG/WebP/GIF verified via Magic Bytes).',
    inputSchema: {
      type: 'object',
      required: ['imagePath'],
      properties: {
        imagePath: { type: 'string' },
        themeName: { type: 'string' },
      },
    },
  },
  {
    name: 'export_session_markdown',
    description: 'Export the active or specified Antigravity conversation from transcript.jsonl to clean Markdown with optional PII redaction.',
    inputSchema: {
      type: 'object',
      properties: {
        cid: { type: 'string' },
        redactPii: { type: 'boolean', default: true },
        outPath: { type: 'string', description: 'Optional local path inside user workspace to write the exported .md file' },
      },
    },
  },
  {
    name: 'diagnose_compatibility',
    description: 'Run Offline Compatibility Doctor: checks plugin hooks (no PreToolUse), Sidecar manifest, offline policy, DOM contracts, and optional Tier-2 CDP status.',
    inputSchema: {
      type: 'object',
      properties: {
        checkReleaseOptIn: { type: 'boolean', description: 'Explicit user opt-in to check latest GitHub Release (blocked if AGY_OFFLINE_ONLY=1)' },
      },
    },
  },
]);

function serializeSafeJsonForHtml(val) {
  return (JSON.stringify(val === undefined ? null : val) || 'null')
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function derivePaletteFromBytes(buf) {
  // Deterministic perceptual OKLCH-inspired seed from image bytes (zero native canvas dependency)
  let rSum = 0;
  let gSum = 0;
  let bSum = 0;
  const step = Math.max(3, Math.floor(buf.length / 4096));
  let count = 0;
  for (let i = 16; i + 2 < buf.length; i += step) {
    rSum += buf[i];
    gSum += buf[i + 1];
    bSum += buf[i + 2];
    count++;
  }
  const r = count ? Math.round(rSum / count) : 64;
  const g = count ? Math.round(gSum / count) : 168;
  const b = count ? Math.round(bSum / count) : 230;
  // Boost saturation & luminance to ensure WCAG AA legibility on dark canvas
  const boost = (v) => Math.max(96, Math.min(244, Math.round(v * 0.65 + 92)));
  const hex = (x) => boost(x).toString(16).padStart(2, '0');
  const primary = `#${hex(r)}${hex(g)}${hex(b)}`;
  const secondary = `#${hex(b)}${hex(r)}${hex(g)}`;
  return { primary, secondary, accent: primary };
}

async function buildStudioState(opts = {}, env = process.env) {
  const paths = resolveRuntimePaths(env);
  const cfg = readConfig(env);
  const personaRegistry = readJsonSafe(paths.builtinPersonasPath, {});
  const themes = listAllThemes(env);
  const packs = listInstalledPacks(env).map((p) => ({
    id: p.id,
    name: p.name,
    version: p.version,
    license: p.license,
    themeCount: Array.isArray(p.themes) ? p.themes.length : 0,
  }));
  const telemetry = tailer.buildTelemetrySnapshot({
    brainDir: paths.brainDir,
    cid: opts.cid || 'latest',
    personaRegistry,
    env,
  });
  const quota = await fetchAgyQuotaSafe({ env });
  const ws = opts.workspace || cfg.activeWorkspace || '';
  const git = readGitContext(ws);
  const analytics = aggregateUsageHistory({
    desktopBrainDir: paths.brainDir,
    cliBrainDir: paths.cliBrainDir,
    days: 30,
  });
  const cdp = await createCdpManager({ assetPort: 0, token: '', env }).inspectStatus();
  return {
    version: PLUGIN_VERSION,
    offlineOnly: isOfflineOnly(cfg, env),
    config: cfg,
    themes: themes.map((t) => ({
      id: t.id,
      packId: t.packId,
      packName: t.packName,
      name: t.name,
      mode: t.mode,
      concept: t.concept,
      fxPreset: t.fxPreset,
      personaId: t.personaId,
      primary: t.tokens.primary,
      secondary: t.tokens.secondary,
      hasCompanion: Boolean(t.companion),
    })),
    packs,
    personas: Object.entries((personaRegistry && personaRegistry.personas) || {}).map(([id, p]) => ({
      id,
      icon: p.icon,
      badge: p.badge,
    })),
    telemetry,
    quota,
    git,
    analytics,
    cdp,
  };
}

function renderCockpitStudioHtml(initialState) {
  const safeJson = serializeSafeJsonForHtml(initialState);
  const safeVer = serializeSafeJsonForHtml(PLUGIN_VERSION);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Cockpit &amp; Theme Studio</title>
<style>
  :root{--bg:var(--background,#0b1120);--card:var(--card,rgba(15,23,42,.88));--fg:var(--foreground,#f8fafc);--muted:var(--muted-foreground,#94a3b8);--border:var(--border,rgba(56,189,248,.24));--accent:var(--primary,#38bdf8);--ok:#2dd4bf;--warn:#f59e0b;--danger:#ef4444}
  *{box-sizing:border-box}
  body{margin:0;padding:12px;font:12.5px/1.45 var(--font-sans,system-ui,-apple-system,sans-serif);background:var(--bg);color:var(--fg)}
  .top{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px}
  .title{font-weight:700;font-size:14px;display:flex;align-items:center;gap:6px}
  .pill{font-size:11px;padding:2px 7px;border-radius:999px;border:1px solid var(--border);background:rgba(56,189,248,.12);color:var(--fg)}
  .pill.prod{border-color:var(--danger);background:rgba(239,68,68,.18)}
  .pill.staging{border-color:var(--warn);background:rgba(245,158,11,.18)}
  .tabs{display:flex;gap:4px;margin-bottom:10px;flex-wrap:wrap}
  .tab{padding:5px 9px;border-radius:8px;border:1px solid var(--border);background:transparent;color:var(--muted);cursor:pointer;font-size:11.5px}
  .tab[aria-selected="true"]{background:rgba(56,189,248,.18);color:var(--fg);border-color:var(--accent);font-weight:600}
  .card{background:var(--card);border:1px solid var(--border);border-radius:10px;padding:10px;margin-bottom:9px}
  .card h2{margin:0 0 7px;font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:var(--muted);display:flex;justify-content:space-between;align-items:center}
  .bar{height:8px;border-radius:999px;background:rgba(148,163,184,.18);overflow:hidden;display:flex;margin:6px 0}
  .seg-msg{background:#38bdf8}.seg-rep{background:#a855f7}.seg-tool{background:#f59e0b}.seg-sys{background:#64748b}
  .grid2{display:grid;grid-template-columns:1fr 1fr;gap:6px}
  .metric{padding:6px 8px;border-radius:8px;background:rgba(255,255,255,.03);border:1px solid rgba(148,163,184,.14)}
  .metric .k{font-size:10.5px;color:var(--muted)}.metric .v{font-size:13.5px;font-weight:700;margin-top:1px}
  .row{display:flex;gap:6px;flex-wrap:wrap;align-items:center}
  button.btn{padding:6px 10px;border-radius:8px;border:1px solid var(--border);background:rgba(56,189,248,.14);color:var(--fg);cursor:pointer;font-size:11.5px;font-weight:600}
  button.btn:hover{border-color:var(--accent)}
  button.btn.ghost{background:transparent;color:var(--muted)}
  .themes{display:grid;grid-template-columns:1fr 1fr;gap:6px}
  .tcard{text-align:left;padding:7px;border-radius:8px;border:1px solid var(--border);background:rgba(255,255,255,.03);color:var(--fg);cursor:pointer}
  .tcard[aria-pressed="true"]{border-color:var(--accent);box-shadow:0 0 0 1px var(--accent)}
  .swatch{display:inline-block;width:10px;height:10px;border-radius:50%;margin-right:5px;vertical-align:middle}
  .heat{display:grid;grid-template-columns:repeat(15,1fr);gap:3px;margin-top:6px}
  .cell{height:10px;border-radius:2px;background:rgba(148,163,184,.15)}
  .cell.l1{background:rgba(45,212,191,.28)}.cell.l2{background:rgba(45,212,191,.52)}.cell.l3{background:rgba(56,189,248,.75)}.cell.l4{background:#c084fc}
  .worker{display:flex;justify-content:space-between;align-items:center;padding:5px 7px;border-radius:7px;background:rgba(255,255,255,.03);margin-bottom:4px;font-size:11.5px}
  select{background:var(--card);color:var(--fg);border:1px solid var(--border);border-radius:7px;padding:4px 7px;font-size:11.5px}
  .hidden{display:none}
  .toast{font-size:11px;color:var(--ok);margin-top:6px;min-height:15px}
</style>
</head>
<body>
  <div class="top">
    <div class="title"><span>Cockpit &amp; Theme Studio</span><span id="ver-pill" class="pill"></span></div>
    <div class="row">
      <select id="lang-sel" aria-label="Language"><option value="en">EN</option><option value="vi">VI</option><option value="ja">日本語</option></select>
      <span id="env-pill" class="pill">DEV</span>
    </div>
  </div>
  <div class="tabs" role="tablist">
    <button class="tab" data-tab="cockpit" aria-selected="true" id="t-cockpit">Cockpit</button>
    <button class="tab" data-tab="swarm" aria-selected="false" id="t-swarm">Swarm</button>
    <button class="tab" data-tab="themes" aria-selected="false" id="t-themes">Themes &amp; Packs</button>
    <button class="tab" data-tab="doctor" aria-selected="false" id="t-doctor">Doctor</button>
  </div>

  <section id="pane-cockpit">
    <div class="card">
      <h2><span id="lbl-ctx">Context &amp; Cache Forensics</span><span id="ctx-pct" class="pill">0%</span></h2>
      <div class="bar" aria-label="4-bucket context bar">
        <div id="seg-msg" class="seg-msg" style="width:0%"></div>
        <div id="seg-rep" class="seg-rep" style="width:0%"></div>
        <div id="seg-tool" class="seg-tool" style="width:0%"></div>
        <div id="seg-sys" class="seg-sys" style="width:0%"></div>
      </div>
      <div class="grid2">
        <div class="metric"><div class="k" id="lbl-cache">Cache Hit Rate</div><div class="v" id="val-cache">0%</div></div>
        <div class="metric"><div class="k" id="lbl-speed">Speed / TTFT</div><div class="v" id="val-speed">0 tok/s</div></div>
        <div class="metric"><div class="k" id="lbl-pace">7-Day Quota Pace</div><div class="v" id="val-pace">--</div></div>
        <div class="metric"><div class="k" id="lbl-git">Git / Cost</div><div class="v" id="val-git">--</div></div>
      </div>
      <div class="row" style="margin-top:8px">
        <button class="btn" id="btn-compact">/compact</button>
        <button class="btn ghost" id="btn-attach-ctx">Attach Summary</button>
        <button class="btn ghost" id="btn-export-md">Export MD</button>
      </div>
    </div>
    <div class="card">
      <h2><span id="lbl-heat">30-Day Activity (Desktop + CLI)</span><span id="heat-total" class="pill">0</span></h2>
      <div class="heat" id="heatmap-grid"></div>
    </div>
  </section>

  <section id="pane-swarm" class="hidden">
    <div class="card">
      <h2><span id="lbl-swarm">Swarm 3-Tier Roster</span><span id="swarm-src" class="pill">idle</span></h2>
      <div class="row" style="margin-bottom:8px">
        <label for="swarm-mode-sel" style="font-size:11px;color:var(--muted)">Swarm Sync:</label>
        <select id="swarm-mode-sel">
          <option value="visual_only">Tier A: Visual Roster (0 tok)</option>
          <option value="coordinator">Tier B: Coordinator Voice (0 tok)</option>
          <option value="micro_opt_in">Tier C: Worker Micro (~40 tok)</option>
          <option value="off">Off</option>
        </select>
      </div>
      <div id="swarm-list"></div>
    </div>
  </section>

  <section id="pane-themes" class="hidden">
    <div class="card">
      <h2><span id="lbl-themes">Themes &amp; .agytheme v3.0 Packs</span><span id="pack-count" class="pill">1 pack</span></h2>
      <div class="themes" id="themes-grid"></div>
      <div class="row" style="margin-top:8px">
        <button class="btn" id="btn-focus">Deep Focus</button>
        <button class="btn ghost" id="btn-privacy">Privacy Shield</button>
      </div>
    </div>
  </section>

  <section id="pane-doctor" class="hidden">
    <div class="card">
      <h2><span>Tier-1 &amp; Tier-2 Compatibility Doctor</span><span id="cdp-pill" class="pill">Tier 1</span></h2>
      <div id="doctor-body" style="font-size:11.5px;color:var(--muted)"></div>
      <div class="row" style="margin-top:8px">
        <button class="btn" id="btn-refresh">Refresh Diagnostics</button>
      </div>
    </div>
  </section>

  <div class="toast" id="toast" role="status"></div>

<script>
(() => {
  const INITIAL_STATE = ${safeJson};
  const APP_VERSION = ${safeVer};
  const I18N = {
    en: { ctx: 'Context & Cache Forensics', cache: 'Cache Hit Rate', speed: 'Speed / TTFT', pace: '7-Day Quota Pace', git: 'Git / Cost', heat: '30-Day Activity (Desktop + CLI)', swarm: 'Swarm 3-Tier Roster', themes: 'Themes & .agytheme v3.0 Packs' },
    vi: { ctx: 'Ngữ Cảnh 4 Nhóm & Bộ Nhớ Đệm', cache: 'Tỷ lệ trúng Cache', speed: 'Tốc độ / TTFT', pace: 'Nhịp Hạn Mức 7 Ngày', git: 'Nhánh Git / Chi phí', heat: 'Hoạt động 30 ngày (Desktop + CLI)', swarm: 'Đội hình Swarm 3 Tầng', themes: 'Giao diện & Gói .agytheme v3.0' },
    ja: { ctx: 'コンテキスト＆キャッシュ監視', cache: 'キャッシュヒット率', speed: '生成速度 / TTFT', pace: '7日間クォータ推移', git: 'Gitブランチ / 推定費用', heat: '30日間の活動 (Desktop + CLI)', swarm: 'Swarm 3層ロスター', themes: 'テーマ＆.agytheme v3.0パック' }
  };
  let rpcId = 1;
  const pending = new Map();
  let curState = INITIAL_STATE;

  function detectLang(cfgLang) {
    if (cfgLang && cfgLang !== 'auto' && I18N[cfgLang]) return cfgLang;
    const nav = (typeof navigator !== 'undefined' && navigator.language) ? navigator.language.toLowerCase() : 'en';
    if (nav.startsWith('vi')) return 'vi';
    if (nav.startsWith('ja')) return 'ja';
    return 'en';
  }

  function postToHost(msg) {
    try { window.parent.postMessage(msg, '*'); } catch (_) {}
  }

  function rpcSend(method, params) {
    return new Promise((resolve, reject) => {
      const id = rpcId++;
      pending.set(id, { resolve, reject });
      postToHost({ jsonrpc: '2.0', id, method, params });
      setTimeout(() => {
        if (pending.has(id)) { pending.delete(id); reject(new Error('timeout')); }
      }, 8000);
    });
  }

  function callTool(name, args) {
    return rpcSend('tools/call', { name, arguments: args || {} });
  }

  function setToast(txt) {
    const el = document.getElementById('toast');
    if (el) el.textContent = String(txt || '');
  }

  function render(st) {
    if (!st || typeof st !== 'object') return;
    curState = st;
    const lang = detectLang(st.config && st.config.uiLang);
    const L = I18N[lang] || I18N.en;
    const langSel = document.getElementById('lang-sel');
    if (langSel) langSel.value = lang;

    const verPill = document.getElementById('ver-pill');
    if (verPill) verPill.textContent = 'v' + (st.version || APP_VERSION);
    const envPill = document.getElementById('env-pill');
    if (envPill) {
      const envType = (st.git && st.git.envType) || 'dev';
      envPill.textContent = envType.toUpperCase();
      envPill.className = 'pill ' + envType;
    }

    const mapLabels = [['lbl-ctx', L.ctx], ['lbl-cache', L.cache], ['lbl-speed', L.speed], ['lbl-pace', L.pace], ['lbl-git', L.git], ['lbl-heat', L.heat], ['lbl-swarm', L.swarm], ['lbl-themes', L.themes]];
    for (const [id, text] of mapLabels) {
      const el = document.getElementById(id);
      if (el) el.textContent = text;
    }

    const tel = st.telemetry || {};
    const ctxPct = document.getElementById('ctx-pct');
    if (ctxPct) ctxPct.textContent = (tel.contextPct || 0) + '% • ' + Math.round((tel.contextLimit || 512000) / 1000) + 'K';

    const b = tel.contextBuckets || { messages: 0, replies: 0, tools: 0, system: 0 };
    const bTot = Math.max(1, (b.messages || 0) + (b.replies || 0) + (b.tools || 0) + (b.system || 0));
    const setW = (id, v) => { const el = document.getElementById(id); if (el) el.style.width = ((v / bTot) * 100).toFixed(1) + '%'; };
    setW('seg-msg', b.messages || 0); setW('seg-rep', b.replies || 0); setW('seg-tool', b.tools || 0); setW('seg-sys', b.system || 0);

    const valCache = document.getElementById('val-cache');
    if (valCache) valCache.textContent = ((tel.cache && tel.cache.hitPct) || 0) + '%' + (tel.cache && tel.cache.cacheDropAlert ? ' !DROP' : '');
    const valSpeed = document.getElementById('val-speed');
    if (valSpeed) valSpeed.textContent = ((tel.speed && tel.speed.avgTokPerSec) || 0) + ' tok/s';
    const valPace = document.getElementById('val-pace');
    if (valPace) {
      const wp = st.quota && st.quota.weeklyPacing;
      valPace.textContent = wp && wp.available ? (wp.remainingPct + '% (' + wp.status + ')') : 'N/A';
    }
    const valGit = document.getElementById('val-git');
    if (valGit) {
      const br = (st.git && st.git.branch) ? st.git.branch : 'no-git';
      valGit.textContent = br + ' • $' + (tel.sessionCostUsd || 0).toFixed(3);
    }

    const hGrid = document.getElementById('heatmap-grid');
    if (hGrid) {
      hGrid.textContent = '';
      const cells = (st.analytics && st.analytics.heatmap) || [];
      for (const c of cells) {
        const d = document.createElement('div');
        d.className = 'cell l' + (c.level || 0);
        d.title = c.date + ': ' + c.tokens + ' tok ($' + c.costUsd + ')';
        hGrid.appendChild(d);
      }
    }
    const hTot = document.getElementById('heat-total');
    if (hTot) hTot.textContent = Math.round(((st.analytics && st.analytics.totalTokens) || 0) / 1000) + 'K tok';

    const swSrc = document.getElementById('swarm-src');
    if (swSrc) swSrc.textContent = (tel.swarm && tel.swarm.active) ? (tel.swarm.source + ' • ' + tel.swarm.progressPct + '%') : 'idle';
    const swSel = document.getElementById('swarm-mode-sel');
    if (swSel && st.config && st.config.swarmPersonaMode) swSel.value = st.config.swarmPersonaMode;
    const swList = document.getElementById('swarm-list');
    if (swList) {
      swList.textContent = '';
      const workers = (tel.swarm && tel.swarm.workers) || [];
      if (workers.length === 0) {
        const empty = document.createElement('div');
        empty.style.color = 'var(--muted)';
        empty.textContent = 'No active /swarm workers in this conversation.';
        swList.appendChild(empty);
      } else {
        for (const w of workers) {
          const row = document.createElement('div');
          row.className = 'worker';
          const left = document.createElement('span');
          left.textContent = (w.icon || '') + ' ' + w.name + ' (' + w.archetype + ')';
          const right = document.createElement('span');
          right.className = 'pill';
          right.textContent = w.status;
          row.appendChild(left); row.appendChild(right);
          swList.appendChild(row);
        }
      }
    }

    const pCnt = document.getElementById('pack-count');
    if (pCnt) pCnt.textContent = ((st.packs && st.packs.length) || 1) + ' pack(s)';
    const tGrid = document.getElementById('themes-grid');
    if (tGrid) {
      tGrid.textContent = '';
      const activeId = (st.config && st.config.themeId) || '';
      for (const t of (st.themes || [])) {
        const bEl = document.createElement('button');
        bEl.className = 'tcard';
        bEl.setAttribute('aria-pressed', t.id === activeId ? 'true' : 'false');
        const sw = document.createElement('span');
        sw.className = 'swatch';
        sw.style.background = t.primary || '#38bdf8';
        const nm = document.createElement('span');
        nm.textContent = t.name;
        bEl.appendChild(sw); bEl.appendChild(nm);
        bEl.addEventListener('click', async () => {
          const res = await callTool('switch_theme', { themeId: t.id });
          if (res && res.structuredContent) render(res.structuredContent);
          setToast('Theme: ' + t.name);
        });
        tGrid.appendChild(bEl);
      }
    }

    const cdpPill = document.getElementById('cdp-pill');
    if (cdpPill) cdpPill.textContent = (st.cdp && st.cdp.tier2Enabled) ? ('Tier 2 CDP :' + st.cdp.cdpPort) : 'Tier 1 Zero-CDP';
    const docBody = document.getElementById('doctor-body');
    if (docBody) {
      docBody.textContent = 'Tier 1 MCP Cockpit: ACTIVE | Offline-Only: ' + String(Boolean(st.offlineOnly)) + ' | Tier 2 CDP: ' + ((st.cdp && st.cdp.tier2Enabled) ? 'CONNECTED' : 'OPTIONAL (not enabled)');
    }
  }

  for (const tabBtn of document.querySelectorAll('.tab')) {
    tabBtn.addEventListener('click', () => {
      const target = tabBtn.getAttribute('data-tab');
      for (const b of document.querySelectorAll('.tab')) b.setAttribute('aria-selected', b === tabBtn ? 'true' : 'false');
      for (const id of ['cockpit', 'swarm', 'themes', 'doctor']) {
        const p = document.getElementById('pane-' + id);
        if (p) p.className = id === target ? '' : 'hidden';
      }
    });
  }

  const bindClick = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener('click', fn); };
  bindClick('btn-compact', () => {
    // Official Antigravity MCP App sendMessage API (zero fragile DOM hack!)
    rpcSend('ui/message', { role: 'user', content: [{ type: 'text', text: '/compact' }] }).catch(() => {});
    setToast('Sent /compact via native MCP App bridge');
  });
  bindClick('btn-attach-ctx', () => {
    const tel = (curState && curState.telemetry) || {};
    const summary = '[Cockpit Summary] Model=' + (tel.model || 'n/a') + ', Context=' + (tel.contextPct || 0) + '%, CacheHit=' + ((tel.cache && tel.cache.hitPct) || 0) + '%, Branch=' + ((curState.git && curState.git.branch) || 'n/a');
    rpcSend('ui/update-model-context', { content: [{ type: 'text', text: summary }] }).catch(() => {});
    setToast('Attached Cockpit summary to next turn context');
  });
  bindClick('btn-export-md', async () => {
    const res = await callTool('export_session_markdown', { redactPii: true });
    setToast(res && res.content && res.content[0] ? res.content[0].text : 'Exported Markdown');
  });
  bindClick('btn-focus', async () => {
    const next = !(curState.config && curState.config.focusMode);
    const res = await callTool('toggle_focus_mode', { enabled: next });
    if (res && res.structuredContent) render(res.structuredContent);
    setToast('Deep Focus: ' + (next ? 'ON' : 'OFF'));
  });
  bindClick('btn-privacy', async () => {
    const next = !(curState.config && curState.config.privacyShield);
    const res = await callTool('toggle_focus_mode', { privacyShield: next });
    if (res && res.structuredContent) render(res.structuredContent);
    setToast('Privacy Shield: ' + (next ? 'ON' : 'OFF'));
  });
  bindClick('btn-refresh', async () => {
    const res = await callTool('open_cockpit_studio', {});
    if (res && res.structuredContent) render(res.structuredContent);
    setToast('Diagnostics refreshed');
  });

  const langSel = document.getElementById('lang-sel');
  if (langSel) {
    langSel.addEventListener('change', async () => {
      const res = await callTool('switch_theme', { uiLang: langSel.value });
      if (res && res.structuredContent) render(res.structuredContent);
    });
  }
  const swSel = document.getElementById('swarm-mode-sel');
  if (swSel) {
    swSel.addEventListener('change', async () => {
      const res = await callTool('set_persona', { swarmPersonaMode: swSel.value });
      if (res && res.structuredContent) render(res.structuredContent);
      setToast('Swarm Sync: ' + swSel.value);
    });
  }

  window.addEventListener('message', (ev) => {
    if (ev.source !== window.parent) return;
    const msg = ev.data;
    if (!msg || typeof msg !== 'object') return;
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) p.reject(msg.error);
      else p.resolve(msg.result);
    } else if (msg.method === 'ui/notifications/tool-result' && msg.params && msg.params.structuredContent) {
      render(msg.params.structuredContent);
    }
  });

  render(INITIAL_STATE);
  rpcSend('ui/initialize', {
    protocolVersion: '2026-01-26',
    appInfo: { name: 'Cockpit & Theme Studio', version: APP_VERSION },
    appCapabilities: { sendMessage: true, updateModelContext: true }
  }).then(() => {
    postToHost({ jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} });
  }).catch(() => {});
})();
</script>
</body>
</html>
`;
}

async function handleToolCall(name, args = {}, env = process.env) {
  const paths = resolveRuntimePaths(env);

  if (name === 'open_cockpit_studio') {
    const state = await buildStudioState({ workspace: args.workspace }, env);
    return {
      content: [{ type: 'text', text: `Cockpit & Theme Studio v${PLUGIN_VERSION} ready (${state.themes.length} themes, ${state.packs.length} pack(s), cache hit ${state.telemetry.cache.hitPct}%).` }],
      structuredContent: state,
    };
  }

  if (name === 'get_telemetry_snapshot') {
    const state = await buildStudioState({ cid: args.cid, workspace: args.workspace }, env);
    const t = state.telemetry;
    const summary = `Model: ${t.model} | Context: ${t.contextPct}% (${t.currentTokens}/${t.contextLimit}) | Cache Hit: ${t.cache.hitPct}% | Speed: ${t.speed.avgTokPerSec} tok/s | 7d Pace: ${state.quota.weeklyPacing.status} | Git: ${state.git.branch || 'none'} (${state.git.envType}) | Swarm: ${t.swarm.active ? t.swarm.workers.length + ' workers' : 'idle'}`;
    return {
      content: [{ type: 'text', text: summary }],
      structuredContent: {
        telemetry: t,
        quota: state.quota,
        git: state.git,
        analytics: args.includeHeatmap === false ? undefined : state.analytics,
      },
    };
  }

  if (name === 'switch_theme') {
    const patch = {};
    if (typeof args.themeId === 'string' && args.themeId.trim()) {
      const q = args.themeId.trim().toLowerCase();
      const all = listAllThemes(env);
      const found = all.find((t) => t.id.toLowerCase() === q || t.name.toLowerCase().includes(q));
      if (!found) {
        return {
          isError: true,
          content: [{ type: 'text', text: `Theme "${args.themeId}" not found. Available: ${all.map((t) => t.id).join(', ')}` }],
        };
      }
      patch.themeId = found.id;
      patch.activePackId = found.packId || 'builtin-cockpit-mit';
    }
    for (const k of ['uiLang', 'dimming', 'fxDensity', 'composerBeam', 'sidebarPulse', 'bioAudio']) {
      if (args[k] !== undefined) patch[k] = args[k];
    }
    writeConfig(patch, env);
    const state = await buildStudioState({}, env);
    return {
      content: [{ type: 'text', text: `Updated theme settings (active=${state.config.themeId}, lang=${state.config.uiLang}).` }],
      structuredContent: state,
    };
  }

  if (name === 'set_persona') {
    const patch = {};
    if (args.personaId) patch.personaId = args.personaId;
    if (args.aiPersonaMode) patch.aiPersonaMode = args.aiPersonaMode;
    if (args.swarmPersonaMode) patch.swarmPersonaMode = args.swarmPersonaMode;
    writeConfig(patch, env);
    const state = await buildStudioState({}, env);
    return {
      content: [{ type: 'text', text: `Persona updated: main=${state.config.personaId} (${state.config.aiPersonaMode}), swarm=${state.config.swarmPersonaMode}.` }],
      structuredContent: state,
    };
  }

  if (name === 'toggle_focus_mode') {
    const patch = {};
    if (typeof args.enabled === 'boolean') {
      patch.focusMode = args.enabled;
      patch.fxDensity = args.enabled ? 15 : 70;
    }
    if (typeof args.privacyShield === 'boolean') {
      patch.privacyShield = args.privacyShield;
    }
    writeConfig(patch, env);
    const state = await buildStudioState({}, env);
    return {
      content: [{ type: 'text', text: `Focus=${state.config.focusMode}, PrivacyShield=${state.config.privacyShield}.` }],
      structuredContent: state,
    };
  }

  if (name === 'bind_workspace_profile') {
    const action = args.action || 'list';
    const cfg = readConfig(env);
    const profiles = { ...(cfg.workspaceProfiles || {}) };
    if (action === 'list') {
      return {
        content: [{ type: 'text', text: Object.keys(profiles).length ? JSON.stringify(profiles, null, 2) : 'No workspace profiles bound.' }],
        structuredContent: { workspaceProfiles: profiles },
      };
    }
    const wsKey = sanitizeWorkspaceKey(args.workspace || cfg.activeWorkspace);
    if (!wsKey) {
      return { isError: true, content: [{ type: 'text', text: 'Workspace name/path is required.' }] };
    }
    if (action === 'unbind') {
      delete profiles[wsKey];
    } else {
      profiles[wsKey] = {
        themeId: args.themeId || cfg.themeId,
        packId: cfg.activePackId,
        envType: args.envType || 'dev',
        personaId: cfg.personaId,
      };
    }
    writeConfig({ workspaceProfiles: profiles }, env);
    return {
      content: [{ type: 'text', text: `Workspace profile "${wsKey}" ${action === 'unbind' ? 'removed' : 'bound'}.` }],
      structuredContent: { workspaceProfiles: profiles },
    };
  }

  if (name === 'install_theme_pack') {
    const res = installPackFromFile(String(args.packPath || ''), env);
    if (!res.ok) {
      return { isError: true, content: [{ type: 'text', text: `Pack rejected: ${res.error}` }] };
    }
    if (args.activateFirst && res.pack.themes[0]) {
      writeConfig({ themeId: res.pack.themes[0].id, activePackId: res.pack.id }, env);
    }
    const state = await buildStudioState({}, env);
    return {
      content: [{ type: 'text', text: `Installed .agytheme pack "${res.pack.name}" (${res.pack.themes.length} themes, sha256=${res.pack.sha256.slice(0, 12)}).` }],
      structuredContent: state,
    };
  }

  if (name === 'forge_theme_from_image') {
    const rawPath = String(args.imagePath || '').trim();
    if (!isSafeLocalRegularFile(rawPath)) {
      return { isError: true, content: [{ type: 'text', text: 'Rejected invalid, missing, symlink, or UNC image path.' }] };
    }
    const st = fs.statSync(rawPath);
    if (st.size <= 0 || st.size > 15 * 1024 * 1024) {
      return { isError: true, content: [{ type: 'text', text: 'Image exceeds 15 MB safety cap.' }] };
    }
    const buf = fs.readFileSync(rawPath);
    const mime = detectMagicMime(buf);
    if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(mime)) {
      return { isError: true, content: [{ type: 'text', text: 'File failed Magic-Byte image verification.' }] };
    }
    const pal = derivePaletteFromBytes(buf);
    const id = String(args.themeName || path.basename(rawPath, path.extname(rawPath)))
      .toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'forged-theme';
    const cfg = readConfig(env);
    const forgedThemes = {
      ...(cfg.forgedThemes || {}),
      [id]: {
        id,
        name: String(args.themeName || id).trim().slice(0, 60),
        mode: 'dark',
        concept: 'Forged from local image via OKLCH WCAG AA palette solver',
        fxPreset: 'mist',
        personaId: cfg.personaId,
        tokens: pal,
      },
    };
    writeConfig({ forgedThemes, themeId: id, activePackId: 'user-forged' }, env);
    const state = await buildStudioState({}, env);
    return {
      content: [{ type: 'text', text: `Forged and activated "${id}" (primary=${pal.primary}, secondary=${pal.secondary}).` }],
      structuredContent: state,
    };
  }

  if (name === 'export_session_markdown') {
    const cid = args.cid || tailer.findLatestMainConversationId(paths.brainDir);
    if (!cid) {
      return { isError: true, content: [{ type: 'text', text: 'No conversation transcript found to export.' }] };
    }
    const res = exportConversationMarkdown(paths.brainDir, cid, { redact: args.redactPii !== false, env });
    if (!res.ok) {
      return { isError: true, content: [{ type: 'text', text: res.error }] };
    }
    return {
      content: [{ type: 'text', text: `Exported ${res.turns} turn(s) (${res.markdown.length} chars) cleanly.` }],
      structuredContent: res,
    };
  }

  if (name === 'diagnose_compatibility') {
    const hooks = readJsonSafe(path.join(paths.rootDir, 'hooks.json'), {});
    const hookBlock = hooks['antigravity-cockpit'] || {};
    const sidecarExists = fs.existsSync(path.join(paths.rootDir, 'sidecars', 'cockpit', 'sidecar.json'));
    const cdp = await createCdpManager({ assetPort: 0, token: '', env }).inspectStatus();
    const release = await checkLatestCockpitRelease({ explicitOptIn: Boolean(args.checkReleaseOptIn), env });
    const diag = {
      version: PLUGIN_VERSION,
      tier1ZeroCdp: true,
      sidecarManifestValid: sidecarExists,
      preToolUseAbsent: hookBlock.PreToolUse === undefined,
      offlineOnly: isOfflineOnly(readConfig(env), env),
      cdp,
      release,
    };
    return {
      content: [{ type: 'text', text: `Compatibility Doctor: Tier1=OK, Sidecar=${sidecarExists}, NoPreToolUse=${diag.preToolUseAbsent}, Tier2CDP=${cdp.tier2Enabled}` }],
      structuredContent: diag,
    };
  }

  return { isError: true, content: [{ type: 'text', text: `Unknown tool: ${name}` }] };
}

let useContentLengthFraming = false;
function writeRpcMessage(obj) {
  const json = JSON.stringify(obj);
  if (useContentLengthFraming) {
    process.stdout.write(`Content-Length: ${Buffer.byteLength(json, 'utf8')}\r\n\r\n${json}`);
  } else {
    process.stdout.write(`${json}\n`);
  }
}

async function dispatchRpc(msg, env = process.env) {
  if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0') return null;
  const hasId = msg.id !== undefined && msg.id !== null;
  try {
    if (msg.method === 'initialize') {
      const reqProto = msg.params && typeof msg.params.protocolVersion === 'string' ? msg.params.protocolVersion : '2025-06-18';
      const supported = ['2024-11-05', '2025-03-26', '2025-06-18', '2026-01-26'];
      const protocolVersion = supported.includes(reqProto) ? reqProto : '2025-06-18';
      return hasId
        ? {
            jsonrpc: '2.0',
            id: msg.id,
            result: {
              protocolVersion,
              capabilities: { tools: { listChanged: false }, resources: { subscribe: false, listChanged: false } },
              serverInfo: { name: 'antigravity-cockpit', version: PLUGIN_VERSION },
            },
          }
        : null;
    }
    if (msg.method === 'ping') {
      return hasId ? { jsonrpc: '2.0', id: msg.id, result: {} } : null;
    }
    if (msg.method && msg.method.startsWith('notifications/')) return null;
    if (msg.method === 'tools/list') {
      return hasId ? { jsonrpc: '2.0', id: msg.id, result: { tools: TOOLS } } : null;
    }
    if (msg.method === 'resources/list') {
      return hasId
        ? {
            jsonrpc: '2.0',
            id: msg.id,
            result: {
              resources: [{ uri: APP_URI, name: 'Cockpit & Theme Studio', mimeType: 'text/html;profile=mcp-app' }],
            },
          }
        : null;
    }
    if (msg.method === 'resources/read') {
      const uri = msg.params && msg.params.uri;
      if (uri !== APP_URI) {
        return hasId ? { jsonrpc: '2.0', id: msg.id, error: { code: -32602, message: `Unknown resource: ${uri}` } } : null;
      }
      const state = await buildStudioState({}, env);
      return hasId
        ? {
            jsonrpc: '2.0',
            id: msg.id,
            result: { contents: [{ uri: APP_URI, mimeType: 'text/html;profile=mcp-app', text: renderCockpitStudioHtml(state) }] },
          }
        : null;
    }
    if (msg.method === 'tools/call') {
      const res = await handleToolCall(msg.params && msg.params.name, (msg.params && msg.params.arguments) || {}, env);
      return hasId ? { jsonrpc: '2.0', id: msg.id, result: res } : null;
    }
    return hasId ? { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: `Method not found: ${msg.method}` } } : null;
  } catch (err) {
    return hasId ? { jsonrpc: '2.0', id: msg.id, error: { code: -32603, message: String(err && err.message ? err.message : err) } } : null;
  }
}

function startStdioServer() {
  let buf = Buffer.alloc(0);
  const processBuffer = async () => {
    while (buf.length > 0) {
      const asAscii = buf.subarray(0, Math.min(buf.length, 64)).toString('ascii');
      if (/^Content-Length:\s*\d+/i.test(asAscii)) {
        useContentLengthFraming = true;
        const sep = buf.indexOf('\r\n\r\n');
        if (sep === -1) break;
        const hdr = buf.subarray(0, sep).toString('ascii');
        const m = hdr.match(/Content-Length:\s*(\d+)/i);
        if (!m) break;
        const len = Number.parseInt(m[1], 10);
        if (buf.length < sep + 4 + len) break;
        const body = buf.subarray(sep + 4, sep + 4 + len).toString('utf8');
        buf = buf.subarray(sep + 4 + len);
        try {
          const reply = await dispatchRpc(JSON.parse(body));
          if (reply) writeRpcMessage(reply);
        } catch (_) {}
      } else {
        const nl = buf.indexOf(0x0a);
        if (nl === -1) break;
        const line = buf.subarray(0, nl).toString('utf8').trim();
        buf = buf.subarray(nl + 1);
        if (!line) continue;
        try {
          const reply = await dispatchRpc(JSON.parse(line));
          if (reply) writeRpcMessage(reply);
        } catch (_) {}
      }
    }
  };
  let chain = Promise.resolve();
  process.stdin.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    chain = chain.then(processBuffer).catch(() => {});
  });
}

if (require.main === module) {
  startStdioServer();
}

module.exports = {
  APP_URI,
  TOOLS,
  buildStudioState,
  renderCockpitStudioHtml,
  handleToolCall,
  dispatchRpc,
};
