#!/usr/bin/env node
'use strict';

/**
 * Antigravity Feature Radar (CI-Only, Zero-Dep Node.js >= 22)
 * Monitors official Google Antigravity release & documentation APIs:
 *   - https://antigravity.google/api/releases.json
 *   - https://antigravity.google/api/learning-index.json
 * Compares against `.github/agy_radar_state.json` and emits a structured
 * Markdown triage report whenever upstream releases or key plugin/hook/swarm
 * docs change. Never executes on end-user machines.
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const ALLOWED_ORIGIN = 'https://antigravity.google';
const RELEASES_URL = `${ALLOWED_ORIGIN}/api/releases.json`;
const LEARNING_INDEX_URL = `${ALLOWED_ORIGIN}/api/learning-index.json`;
const DEFAULT_STATE_PATH = path.resolve(__dirname, '..', 'agy_radar_state.json');

const WATCHED_PRODUCTS = Object.freeze(['hub', 'ide', 'cli', 'sdk', 'models']);
const WATCHED_DOCS = Object.freeze([
    'hooks',
    'plugins',
    'build-plugins',
    'mcp-apps',
    'swarm',
    'sidecars',
    'marketplace',
    'changelog',
]);

function normalizePathUrl(rawPath) {
    const s = String(rawPath || '').trim();
    if (!s) return '';
    if (s.startsWith(ALLOWED_ORIGIN + '/')) return s;
    if (s.startsWith('/')) return `${ALLOWED_ORIGIN}${s}`;
    return '';
}

function extractSnapshot(releasesJson, learningIndexJson) {
    const rel = releasesJson && typeof releasesJson === 'object' ? releasesJson : {};
    const li = learningIndexJson && typeof learningIndexJson === 'object' ? learningIndexJson : {};
    const latestMap = rel.latest && typeof rel.latest === 'object' ? rel.latest : {};

    const products = {};
    const highlightsByProduct = {};
    for (const id of WATCHED_PRODUCTS) {
        const entry = latestMap[id];
        if (!entry || typeof entry !== 'object') continue;
        const version = String(entry.version || '').trim();
        if (!version) continue;
        products[id] = {
            version,
            date: String(entry.date || '').trim(),
            url: normalizePathUrl(entry.url),
        };
        if (Array.isArray(entry.highlights)) {
            highlightsByProduct[id] = entry.highlights
                .map((h) => String(h || '').replace(/\s+/g, ' ').trim())
                .filter(Boolean)
                .slice(0, 8);
        }
    }

    const docs = {};
    const rawDocs = Array.isArray(li.docs) ? li.docs : [];
    const docById = new Map();
    for (const item of rawDocs) {
        if (!item || typeof item !== 'object') continue;
        const id = String(item.id || '').trim().toLowerCase();
        if (id) docById.set(id, item);
    }

    for (const id of WATCHED_DOCS) {
        const item = docById.get(id);
        if (!item) continue;
        docs[id] = {
            title: String(item.title || id).trim(),
            sha: String(item.sha || item.contentHash || '').trim(),
            bytes: Number.isFinite(Number(item.bytes)) ? Number(item.bytes) : 0,
            url: normalizePathUrl(item.url),
            markdownUrl: normalizePathUrl(item.markdownUrl),
        };
    }

    return {
        state: {
            schemaVersion: 1,
            releasesHash: String(rel.contentHash || '').trim(),
            learningIndexHash: String(li.contentHash || '').trim(),
            products,
            docs,
        },
        highlightsByProduct,
    };
}

function diffRadarSnapshots(prevState, nextSnap) {
    const prev = prevState && typeof prevState === 'object' ? prevState : {};
    const prevProducts = prev.products && typeof prev.products === 'object' ? prev.products : {};
    const prevDocs = prev.docs && typeof prev.docs === 'object' ? prev.docs : {};

    const nextState = nextSnap && nextSnap.state ? nextSnap.state : nextSnap || {};
    const nextProducts = nextState.products && typeof nextState.products === 'object' ? nextState.products : {};
    const nextDocs = nextState.docs && typeof nextState.docs === 'object' ? nextState.docs : {};
    const highlightsMap = (nextSnap && nextSnap.highlightsByProduct) || {};

    const productUpdates = [];
    for (const id of WATCHED_PRODUCTS) {
        const cur = nextProducts[id];
        if (!cur) continue;
        const old = prevProducts[id];
        const fromVersion = old && old.version ? String(old.version) : '';
        if (fromVersion !== cur.version) {
            productUpdates.push({
                id,
                fromVersion: fromVersion || '(new)',
                toVersion: cur.version,
                date: cur.date || '',
                url: cur.url || '',
                highlights: Array.isArray(highlightsMap[id]) ? highlightsMap[id] : [],
            });
        }
    }

    const docUpdates = [];
    for (const id of WATCHED_DOCS) {
        const cur = nextDocs[id];
        if (!cur) continue;
        const old = prevDocs[id];
        const fromSha = old && old.sha ? String(old.sha) : '';
        if (fromSha !== cur.sha) {
            docUpdates.push({
                id,
                title: cur.title || id,
                fromSha: fromSha || '(new)',
                toSha: cur.sha || '',
                bytes: cur.bytes || 0,
                url: cur.url || '',
                markdownUrl: cur.markdownUrl || '',
            });
        }
    }

    const hasChanges = productUpdates.length > 0 || docUpdates.length > 0;
    const fpSeed = JSON.stringify({
        p: productUpdates.map((x) => `${x.id}:${x.toVersion}`),
        d: docUpdates.map((x) => `${x.id}:${x.toSha}`),
    });
    const fingerprint = hasChanges
        ? crypto.createHash('sha256').update(fpSeed, 'utf8').digest('hex').slice(0, 16)
        : '';

    const titleParts = [];
    if (productUpdates.length > 0) {
        titleParts.push(productUpdates.map((x) => `${x.id} ${x.toVersion}`).join(', '));
    }
    if (docUpdates.length > 0) {
        titleParts.push(`${docUpdates.length} doc(s) changed`);
    }
    const issueTitle = hasChanges
        ? `[AGY Radar] Upstream update: ${titleParts.join(' | ')}`
        : '';

    return {
        hasChanges,
        fingerprint,
        issueTitle,
        productUpdates,
        docUpdates,
    };
}

function renderRadarIssueMarkdown(diff, nextSnap) {
    const lines = [];
    if (diff.fingerprint) {
        lines.push(`<!-- agy-radar-fingerprint:${diff.fingerprint} -->`);
    }
    lines.push('## Antigravity Upstream Feature & Compatibility Radar');
    lines.push('');
    lines.push('Automated weekly check detected upstream updates on `antigravity.google` that may impact theme DOM contracts, lifecycle hooks, MCP Apps, or `/swarm` integration.');
    lines.push('');

    if (diff.productUpdates.length > 0) {
        lines.push('### 1. New Antigravity Releases');
        lines.push('');
        lines.push('| Product | Previous | Latest | Date | Changelog |');
        lines.push('| :--- | :--- | :--- | :--- | :--- |');
        for (const p of diff.productUpdates) {
            const link = p.url ? `[Notes](${p.url})` : '-';
            lines.push(`| \`${p.id}\` | \`${p.fromVersion}\` | **\`${p.toVersion}\`** | ${p.date || '-'} | ${link} |`);
        }
        lines.push('');

        for (const p of diff.productUpdates) {
            if (p.highlights && p.highlights.length > 0) {
                lines.push(`#### Highlights: \`${p.id}\` \`${p.toVersion}\``);
                for (const h of p.highlights) {
                    lines.push(`- ${h}`);
                }
                lines.push('');
            }
        }
    }

    if (diff.docUpdates.length > 0) {
        lines.push('### 2. Watched Documentation & Spec Changes');
        lines.push('');
        lines.push('| Doc ID | Title | Previous SHA | New SHA | Size | Markdown |');
        lines.push('| :--- | :--- | :--- | :--- | ---: | :--- |');
        for (const d of diff.docUpdates) {
            const mdLink = d.markdownUrl ? `[.md](${d.markdownUrl})` : '-';
            lines.push(`| \`${d.id}\` | ${d.title} | \`${d.fromSha}\` | \`${d.toSha}\` | ${d.bytes} B | ${mdLink} |`);
        }
        lines.push('');
    }

    lines.push('### 3. Maintainer Triage Checklist');
    lines.push('- [ ] Check for newly introduced native UI features overlapping with our Cockpit / HUD / Sidebar');
    lines.push('- [ ] Verify `DOM_CONTRACTS` & `verify_cdp.js` against the latest Antigravity desktop build');
    lines.push('- [ ] Review changes in `hooks`, `build-plugins`, `mcp-apps`, and `swarm` specs (`agy plugin validate`)');
    lines.push('- [ ] Refresh baseline state: `node .github/scripts/agy_radar.js --write-state`');
    lines.push('');

    const relHash = nextSnap && nextSnap.state ? nextSnap.state.releasesHash : '';
    if (relHash) {
        lines.push(`<sub>Source snapshot hash: \`${relHash}\`</sub>`);
    }
    return lines.join('\n') + '\n';
}

async function fetchJsonWithTimeout(url, timeoutMs = 15000) {
    const parsed = new URL(url);
    if (parsed.origin !== ALLOWED_ORIGIN) {
        throw new Error(`Blocked non-allowlisted radar URL: ${url}`);
    }
    const res = await fetch(parsed.toString(), {
        method: 'GET',
        headers: {
            Accept: 'application/json',
            'User-Agent': 'antigravity-cockpit-radar/1.0',
        },
        signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
        throw new Error(`Radar fetch failed (${res.status}) for ${url}`);
    }
    return res.json();
}

function parseCliArgs(argv) {
    const opts = {
        statePath: DEFAULT_STATE_PATH,
        outJson: '',
        outMd: '',
        writeState: false,
    };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--state' && argv[i + 1]) opts.statePath = path.resolve(argv[++i]);
        else if (a === '--out-json' && argv[i + 1]) opts.outJson = path.resolve(argv[++i]);
        else if (a === '--out-md' && argv[i + 1]) opts.outMd = path.resolve(argv[++i]);
        else if (a === '--write-state') opts.writeState = true;
    }
    return opts;
}

function appendGithubOutput(kv) {
    const outFile = process.env.GITHUB_OUTPUT;
    if (!outFile) return;
    const lines = [];
    for (const [k, v] of Object.entries(kv)) {
        const safeVal = String(v === undefined || v === null ? '' : v).replace(/[\r\n]+/g, ' ');
        lines.push(`${k}=${safeVal}`);
    }
    fs.appendFileSync(outFile, lines.join('\n') + '\n', 'utf8');
}

async function runCli(argv = process.argv.slice(2)) {
    const opts = parseCliArgs(argv);
    let prevState = {};
    if (fs.existsSync(opts.statePath)) {
        prevState = JSON.parse(fs.readFileSync(opts.statePath, 'utf8'));
    }

    const [releasesJson, learningIndexJson] = await Promise.all([
        fetchJsonWithTimeout(RELEASES_URL),
        fetchJsonWithTimeout(LEARNING_INDEX_URL),
    ]);

    const nextSnap = extractSnapshot(releasesJson, learningIndexJson);
    const diff = diffRadarSnapshots(prevState, nextSnap);
    const markdown = renderRadarIssueMarkdown(diff, nextSnap);

    if (opts.writeState) {
        fs.mkdirSync(path.dirname(opts.statePath), { recursive: true });
        fs.writeFileSync(opts.statePath, JSON.stringify(nextSnap.state, null, 2) + '\n', 'utf8');
    }
    if (opts.outJson) {
        fs.mkdirSync(path.dirname(opts.outJson), { recursive: true });
        fs.writeFileSync(opts.outJson, JSON.stringify({ diff, state: nextSnap.state }, null, 2) + '\n', 'utf8');
    }
    if (opts.outMd) {
        fs.mkdirSync(path.dirname(opts.outMd), { recursive: true });
        fs.writeFileSync(opts.outMd, markdown, 'utf8');
    }

    appendGithubOutput({
        has_changes: diff.hasChanges ? 'true' : 'false',
        fingerprint: diff.fingerprint,
        issue_title: diff.issueTitle,
        product_updates: diff.productUpdates.length,
        doc_updates: diff.docUpdates.length,
    });

    console.log(
        `[agy_radar] hasChanges=${diff.hasChanges} products=${diff.productUpdates.length} docs=${diff.docUpdates.length} hub=${nextSnap.state.products.hub ? nextSnap.state.products.hub.version : 'n/a'}`
    );
    return { diff, nextSnap, markdown };
}

module.exports = {
    ALLOWED_ORIGIN,
    RELEASES_URL,
    LEARNING_INDEX_URL,
    WATCHED_PRODUCTS,
    WATCHED_DOCS,
    extractSnapshot,
    diffRadarSnapshots,
    renderRadarIssueMarkdown,
    fetchJsonWithTimeout,
    parseCliArgs,
    runCli,
};

if (require.main === module) {
    runCli().catch((err) => {
        console.error(`[agy_radar] ERROR: ${err && err.message ? err.message : err}`);
        process.exit(1);
    });
}
