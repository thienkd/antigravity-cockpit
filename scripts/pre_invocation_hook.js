#!/usr/bin/env node
'use strict';

/**
 * Non-Blocking Lifecycle Hook (`PreInvocation`, `PostToolUse`, `PostInvocation`, `Stop`)
 * Implements Swarm 3-Tier Persona Synchronization:
 *   - 4 conversation kinds: `main | swarm_worker | subagent | unknown`
 *   - HARD EXCLUDES `monitor*` and `narrator*` Swarm system workers (0% protocol disruption)
 *   - Tier A (`visual_only`, default): 0 tokens; visual roster driven by `plan.json`/`view.json`
 *   - Tier B (`coordinator`): 0 extra worker tokens; Coordinator gets lightweight squad map
 *   - Tier C (`micro_opt_in`): ~40 token single-shot micro directive with strict Zero-Persona locks
 *   - NEVER registered on `PreToolUse` (never intercepts tool approval gates!)
 */

const fs = require('node:fs');
const path = require('node:path');
const {
  readConfig,
  readJsonSafe,
  resolveRuntimePaths,
  writeFileAtomicSync,
} = require('../daemon/paths_config');
const { mapSwarmRoleToArchetype, readNativeSwarmState } = require('../daemon/telemetry_engine');

function isSystemSwarmWorkerName(name) {
  const n = String(name || '').trim().toLowerCase();
  return n === 'monitor' || n === 'narrator' || n.startsWith('monitor-') || n.startsWith('narrator-');
}

function detectConversationKind(payload, env = process.env) {
  const p = payload && typeof payload === 'object' ? payload : {};
  const lastInput = String(p.lastUserInput || p.userInput || '').trim();
  const trPath = typeof p.transcriptPath === 'string' ? p.transcriptPath : '';
  const sysDir = trPath ? path.resolve(path.dirname(trPath), '..') : '';

  // 1. Explicit Swarm Worker XML/directive marker or worker name metadata
  const explicitWorker = String(p.workerName || p.swarmWorkerName || '').trim();
  const swarmTagMatch = lastInput.match(/<swarm_worker\b[^>]*name=["']?([a-z0-9_-]+)["']?/i);
  if (explicitWorker || swarmTagMatch) {
    const wName = explicitWorker || swarmTagMatch[1];
    return {
      kind: 'swarm_worker',
      workerName: wName,
      isSystemWorker: isSystemSwarmWorkerName(wName),
    };
  }

  // 2. Check `.system_generated/messages/` for coordinator/swarm sender vs plain subagent
  if (sysDir && fs.existsSync(path.join(sysDir, 'messages'))) {
    const msgDirs = [path.join(sysDir, 'messages'), path.join(sysDir, 'messages', 'undelivered')];
    let sawMessageFile = false;
    for (const d of msgDirs) {
      if (!fs.existsSync(d)) continue;
      try {
        for (const f of fs.readdirSync(d)) {
          if (!f.endsWith('.json')) continue;
          sawMessageFile = true;
          const m = readJsonSafe(path.join(d, f));
          if (m && String(m.sender || '').toLowerCase() === 'coordinator') {
            const wName = String(m.recipientName || m.workerName || p.role || 'worker');
            return {
              kind: 'swarm_worker',
              workerName: wName,
              isSystemWorker: isSystemSwarmWorkerName(wName),
            };
          }
        }
      } catch (_) {}
    }
    if (sawMessageFile && !lastInput) {
      return { kind: 'subagent', workerName: '', isSystemWorker: false };
    }
  }

  // 3. Normal user-initiated conversation (Main / Coordinator)
  if (lastInput.length > 0 || Number(p.invocationNum) >= 0) {
    return { kind: 'main', workerName: '', isSystemWorker: false };
  }
  return { kind: 'unknown', workerName: '', isSystemWorker: false };
}

function recordActivityHook(eventName, payload, env = process.env) {
  const { hookActivityPath } = resolveRuntimePaths(env);
  const prev = readJsonSafe(hookActivityPath, { state: 'idle', turnToolCount: 0, lastTool: '', updatedAt: 0 });
  const ev = String(eventName || (payload && payload.hook_event_name) || '').trim();
  const next = { ...prev, updatedAt: Date.now() };
  if (ev === 'PreInvocation') {
    next.state = 'working';
    next.turnToolCount = 0;
  } else if (ev === 'PostToolUse') {
    next.state = 'working';
    next.turnToolCount = (Number(prev.turnToolCount) || 0) + 1;
    next.lastTool = String((payload && (payload.tool_name || payload.toolName)) || '').slice(0, 60);
  } else if (ev === 'PostInvocation' || ev === 'Stop') {
    next.state = 'idle';
  }
  try {
    writeFileAtomicSync(hookActivityPath, JSON.stringify(next, null, 2) + '\n', 0o600);
  } catch (_) {}
  return next;
}

function evaluateHookPayload(payload, env = process.env) {
  const p = payload && typeof payload === 'object' ? payload : {};
  const eventName = String(p.hook_event_name || p.event || 'PreInvocation').trim();
  recordActivityHook(eventName, p, env);

  // Only PreInvocation may return a systemMessage; PostToolUse/PostInvocation/Stop always return {}
  if (eventName !== 'PreInvocation') {
    return {};
  }

  const cfg = readConfig(env);
  // Silent circuit-breakers: Privacy Shield or Deep Focus Mode always suppress persona directives
  if (cfg.privacyShield || cfg.focusMode) {
    return {};
  }

  const paths = resolveRuntimePaths(env);
  const registry = readJsonSafe(paths.builtinPersonasPath, {});
  const personas = (registry && registry.personas) || {};
  const lang = ['en', 'vi', 'ja'].includes(cfg.uiLang) ? cfg.uiLang : 'en';
  const conv = detectConversationKind(p, env);

  // Plain subagents and unknown conversations are NEVER touched
  if (conv.kind === 'subagent' || conv.kind === 'unknown') {
    return {};
  }

  // Swarm worker branch (Tier A / B / C)
  if (conv.kind === 'swarm_worker') {
    // HARD EXCLUDE monitor* and narrator* regardless of user setting!
    if (conv.isSystemWorker) {
      return {};
    }
    // Tier A (visual_only) and Tier B (coordinator) inject 0 tokens into workers
    if (cfg.swarmPersonaMode !== 'micro_opt_in') {
      return {};
    }
    // Inject only once at worker turn 0 to keep token budget ~40 tokens total
    if (Number(p.invocationNum) > 0) {
      return {};
    }
    const mapped = mapSwarmRoleToArchetype(conv.workerName, String(p.role || ''), registry.swarmRoleDefaults);
    if (mapped.systemLocked) return {};
    const meta = personas[mapped.archetype] || personas.neutral;
    const microLine = (meta && meta.micro && (meta.micro[lang] || meta.micro.en)) || 'Concise engineering status.';
    return {
      systemMessage: [
        `[AGY_COCKPIT_PERSONA scope="swarm_worker" id="${mapped.archetype}" mode="micro"]`,
        `- Role Tone: ${microLine}`,
        '- Hard Lock: Keep @mention, [done], [checkpoint], #seq, code, diffs, JSON, and file paths 100% literal.',
      ].join('\n'),
    };
  }

  // Main conversation (Coordinator) branch
  if (cfg.aiPersonaMode === 'off' && cfg.swarmPersonaMode !== 'coordinator') {
    return {};
  }
  const personaKey = personas[cfg.personaId] ? cfg.personaId : 'neutral';
  if (personaKey === 'neutral' && cfg.swarmPersonaMode !== 'coordinator') {
    return {};
  }
  const meta = personas[personaKey] || personas.neutral;
  const badge = (meta && meta.badge && (meta.badge[lang] || meta.badge.en)) || personaKey;
  const voice = (meta && meta.subtle && (meta.subtle[lang] || meta.subtle.en)) || '';

  const lines = [
    `[AGY_COCKPIT_PERSONA scope="main" id="${personaKey}" mode="${cfg.aiPersonaMode}"]`,
    `- Active Archetype: ${meta.icon || ''} ${badge}`,
    `- Cadence: ${voice}`,
  ];

  // Tier B: Coordinator Squad Roster summary (0 extra worker tokens)
  if ((cfg.swarmPersonaMode === 'coordinator' || cfg.swarmPersonaMode === 'micro_opt_in') && p.conversationId) {
    const swarm = readNativeSwarmState(paths.brainDir, p.conversationId, registry);
    if (swarm.active && swarm.workers.length > 0) {
      const roster = swarm.workers.map((w) => `${w.name}=${w.icon || ''}${w.archetype}`).join(', ');
      lines.push(`- Swarm Squad Roster (Coordinator narration only): ${roster}`);
    }
  }
  lines.push('- Guardrail: User rules supersede persona; keep code, CLI, paths, and tool arguments 100% neutral.');

  return { systemMessage: lines.join('\n') };
}

function main() {
  let raw = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (c) => { raw += c; });
  process.stdin.on('end', () => {
    let payload = {};
    try {
      payload = raw.trim() ? JSON.parse(raw) : {};
    } catch (_) {}
    const out = evaluateHookPayload(payload, process.env);
    process.stdout.write(JSON.stringify(out) + '\n');
  });
}

if (require.main === module) {
  main();
}

module.exports = {
  isSystemSwarmWorkerName,
  detectConversationKind,
  recordActivityHook,
  evaluateHookPayload,
};
