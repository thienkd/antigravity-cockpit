'use strict';

/**
 * Zero-Git-Binary Read-Only Git Branch, Worktree & Environment Safety Detector
 * Distilled from WhiteBr1ck/agy-powertools (MIT) and hardened for Windows/macOS/Linux.
 * Reads `.git/HEAD` directly via `node:fs` (< 1ms, works even when `git` is not installed).
 */

const fs = require('node:fs');
const path = require('node:path');
const { isUncOrDevicePath, readJsonSafe } = require('./paths_config');

const MAX_PARENT_DEPTH = 12;
const MAX_GIT_FILE_BYTES = 4096;

const OPERATION_MARKERS = [
  ['rebase-merge', 'rebase'],
  ['rebase-apply', 'rebase'],
  ['MERGE_HEAD', 'merge'],
  ['CHERRY_PICK_HEAD', 'cherry-pick'],
  ['REVERT_HEAD', 'revert'],
  ['BISECT_LOG', 'bisect'],
];

function readSmallText(filePath) {
  try {
    const st = fs.statSync(filePath);
    if (!st.isFile() || st.size > MAX_GIT_FILE_BYTES) return '';
    return fs.readFileSync(filePath, 'utf8').trim();
  } catch (_) {
    return '';
  }
}

function locateGitDir(startDir) {
  if (!startDir || isUncOrDevicePath(startDir)) return null;
  let dir = path.resolve(startDir);
  for (let depth = 0; depth < MAX_PARENT_DEPTH; depth++) {
    const dotGit = path.join(dir, '.git');
    try {
      const st = fs.lstatSync(dotGit);
      if (st.isDirectory()) {
        return { repoRoot: dir, gitDir: dotGit, commonDir: dotGit, isWorktree: false };
      }
      if (st.isFile()) {
        const raw = readSmallText(dotGit);
        const m = raw.match(/^gitdir:\s*(.+)$/i);
        if (m) {
          const resolvedGitDir = path.resolve(dir, m[1].trim());
          const commonRel = readSmallText(path.join(resolvedGitDir, 'commondir'));
          const commonDir = commonRel ? path.resolve(resolvedGitDir, commonRel) : resolvedGitDir;
          const isWorktree = Boolean(
            commonRel || /[\\/]worktrees[\\/]/i.test(resolvedGitDir)
          );
          return { repoRoot: dir, gitDir: resolvedGitDir, commonDir, isWorktree };
        }
      }
    } catch (_) {}
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

function classifyEnvironment(workspaceDir, branch, repoRoot) {
  const checkDirs = [repoRoot, workspaceDir].filter(Boolean);
  for (const d of checkDirs) {
    const manifest = readJsonSafe(path.join(d, '.agents', 'cockpit.json'));
    if (manifest && ['prod', 'staging', 'dev'].includes(String(manifest.env || '').toLowerCase())) {
      return {
        envType: String(manifest.env).toLowerCase(),
        source: '.agents/cockpit.json',
        recommendedTheme: typeof manifest.themeId === 'string' ? manifest.themeId : '',
      };
    }
  }
  const b = String(branch || '').toLowerCase();
  const folder = path.basename(String(repoRoot || workspaceDir || '')).toLowerCase();
  if (/^(prod|production|release\/|hotfix\/)/.test(b) || /(^|[-_])(prod|production)($|[-_])/.test(folder)) {
    return { envType: 'prod', source: 'heuristic', recommendedTheme: '' };
  }
  if (/^(staging|stage|preprod|uat)/.test(b) || /(^|[-_])(staging|stage|uat)($|[-_])/.test(folder)) {
    return { envType: 'staging', source: 'heuristic', recommendedTheme: '' };
  }
  return { envType: 'dev', source: 'default', recommendedTheme: '' };
}

function readGitContext(workspaceDir) {
  if (!workspaceDir || typeof workspaceDir !== 'string' || isUncOrDevicePath(workspaceDir)) {
    return {
      isGitRepo: false,
      repoName: '',
      repoRoot: '',
      branch: '',
      detached: false,
      isWorktree: false,
      operation: '',
      envType: 'dev',
      envSource: 'default',
      recommendedTheme: '',
    };
  }

  const located = locateGitDir(workspaceDir);
  if (!located) {
    const envInfo = classifyEnvironment(workspaceDir, '', '');
    return {
      isGitRepo: false,
      repoName: path.basename(path.resolve(workspaceDir)),
      repoRoot: path.resolve(workspaceDir),
      branch: '',
      detached: false,
      isWorktree: false,
      operation: '',
      envType: envInfo.envType,
      envSource: envInfo.source,
      recommendedTheme: envInfo.recommendedTheme,
    };
  }

  const headRaw = readSmallText(path.join(located.gitDir, 'HEAD'));
  let branch = '';
  let detached = false;
  if (headRaw.startsWith('ref:')) {
    const ref = headRaw.slice(4).trim();
    branch = ref.replace(/^refs\/heads\//, '');
  } else if (/^[0-9a-f]{7,40}$/i.test(headRaw)) {
    branch = headRaw.slice(0, 7);
    detached = true;
  }

  let operation = '';
  for (const [marker, opName] of OPERATION_MARKERS) {
    if (fs.existsSync(path.join(located.gitDir, marker))) {
      operation = opName;
      break;
    }
  }

  const envInfo = classifyEnvironment(workspaceDir, branch, located.repoRoot);
  return {
    isGitRepo: true,
    repoName: path.basename(located.repoRoot),
    repoRoot: located.repoRoot,
    branch,
    detached,
    isWorktree: located.isWorktree,
    operation,
    envType: envInfo.envType,
    envSource: envInfo.source,
    recommendedTheme: envInfo.recommendedTheme,
  };
}

module.exports = {
  locateGitDir,
  classifyEnvironment,
  readGitContext,
};
