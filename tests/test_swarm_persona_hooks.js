'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { writeConfig, readConfig, readJsonSafe, resolveRuntimePaths } = require('../daemon/paths_config');
const { detectConversationKind, evaluateHookPayload } = require('../scripts/pre_invocation_hook');
const { handleSessionStart } = require('../scripts/session_start_hook');

describe('Swarm 3-Tier Persona Sync & Non-Blocking Lifecycle Hooks', () => {
  it('Separates main, swarm_worker, plain subagent & hard-excludes monitor*/narrator* in all tiers', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-swarm-hook-'));
    const env = { ...process.env, AGY_COCKPIT_DATA_DIR: tmp, AGY_BRAIN_DIR: tmp };

    // 1. Plain subagent conversation (messages/ with non-coordinator sender) -> ALWAYS bypassed
    const subCid = '99990000-1111-4222-8333-444455556666';
    const subSys = path.join(tmp, subCid, '.system_generated');
    fs.mkdirSync(path.join(subSys, 'logs'), { recursive: true });
    fs.mkdirSync(path.join(subSys, 'messages'), { recursive: true });
    fs.writeFileSync(path.join(subSys, 'logs', 'transcript.jsonl'), '');
    fs.writeFileSync(path.join(subSys, 'messages', 'm1.json'), JSON.stringify({ sender: '11111111-2222-4333-8444-555555555555' }));

    writeConfig({ aiPersonaMode: 'subtle', personaId: 'architect', swarmPersonaMode: 'micro_opt_in' }, env);
    assert.equal(detectConversationKind({ transcriptPath: path.join(subSys, 'logs', 'transcript.jsonl'), lastUserInput: '' }, env).kind, 'subagent');
    assert.deepEqual(evaluateHookPayload({ hook_event_name: 'PreInvocation', transcriptPath: path.join(subSys, 'logs', 'transcript.jsonl'), lastUserInput: '' }, env), {});

    // 2. Swarm worker in Tier A (visual_only, default) -> 0 tokens injected
    writeConfig({ swarmPersonaMode: 'visual_only' }, env);
    assert.deepEqual(
      evaluateHookPayload({ hook_event_name: 'PreInvocation', workerName: 'verifier-1', invocationNum: 0, lastUserInput: 'Verify module' }, env),
      {}
    );

    // 3. Swarm worker in Tier C (micro_opt_in) -> turn 0 gets locked micro directive; turn 1 gets {}
    writeConfig({ swarmPersonaMode: 'micro_opt_in' }, env);
    const w0 = evaluateHookPayload({ hook_event_name: 'PreInvocation', workerName: 'verifier-1', invocationNum: 0, lastUserInput: 'Verify module' }, env);
    assert.ok(w0.systemMessage && w0.systemMessage.includes('scope="swarm_worker"') && w0.systemMessage.includes('id="sentinel"'));
    assert.ok(w0.systemMessage.includes('@mention') && w0.systemMessage.includes('[done]'));
    assert.deepEqual(
      evaluateHookPayload({ hook_event_name: 'PreInvocation', workerName: 'verifier-1', invocationNum: 1, lastUserInput: 'Next turn' }, env),
      {}
    );

    // 4. HARD EXCLUSION for monitor* and narrator* even when micro_opt_in is ON!
    for (const sysName of ['monitor', 'monitor-1', 'narrator', 'narrator-2']) {
      assert.deepEqual(
        evaluateHookPayload({ hook_event_name: 'PreInvocation', workerName: sysName, invocationNum: 0, lastUserInput: 'Check board' }, env),
        {},
        `${sysName} must NEVER receive persona injection`
      );
    }

    // 5. Tier B Coordinator narration includes Squad Roster map from plan.json
    const mainCid = '11111111-2222-4333-8444-555555555555';
    fs.mkdirSync(path.join(tmp, mainCid, '.system_generated', 'swarm'), { recursive: true });
    fs.writeFileSync(
      path.join(tmp, mainCid, '.system_generated', 'swarm', 'plan.json'),
      JSON.stringify({ goal: 'Build', groups: [{ id: 'g1', workers: ['verifier-1', 'builder-1'] }] })
    );
    writeConfig({ aiPersonaMode: 'subtle', personaId: 'architect', swarmPersonaMode: 'coordinator' }, env);
    const mainOut = evaluateHookPayload({ hook_event_name: 'PreInvocation', conversationId: mainCid, invocationNum: 0, lastUserInput: 'Status?' }, env);
    assert.ok(mainOut.systemMessage.includes('verifier-1=') && mainOut.systemMessage.includes('builder-1='));

    // 6. Privacy Shield & Deep Focus mute immediately; PostToolUse records count and returns {}
    writeConfig({ privacyShield: true }, env);
    assert.deepEqual(evaluateHookPayload({ hook_event_name: 'PreInvocation', conversationId: mainCid, lastUserInput: 'Hi' }, env), {});
    assert.deepEqual(evaluateHookPayload({ hook_event_name: 'PostToolUse', tool_name: 'read_file' }, env), {});
    const act = readJsonSafe(resolveRuntimePaths(env).hookActivityPath);
    assert.equal(act.turnToolCount, 1);
    assert.equal(act.lastTool, 'read_file');

    // 7. SessionStart clears orphaned privacyShield & applies workspace profile
    writeConfig({ privacyShield: true, workspaceProfiles: { 'my-app': { themeId: 'solaris-amber', envType: 'prod' } } }, env);
    handleSessionStart({ workspace: path.join(tmp, 'my-app') }, env);
    const afterStart = readConfig(env);
    assert.equal(afterStart.privacyShield, false);
    assert.equal(afterStart.themeId, 'solaris-amber');

    fs.rmSync(tmp, { recursive: true, force: true });
  });
});
