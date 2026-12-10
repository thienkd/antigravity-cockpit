#!/usr/bin/env node
'use strict';

/**
 * `.agytheme` v3.0 Pack Exporter (`scripts/pack_theme_bundle.js`)
 * Converts any compatible theme repository (`themes/themes.json` + `themes/assets/*`)
 * into a verified, sanitized, portable `.agytheme` v3.0 package ready for 1-click
 * installation into `antigravity-cockpit`.
 */

const fs = require('node:fs');
const path = require('node:path');
const { detectMagicMime, sanitizeSvgMarkup, validateAndNormalizePack } = require('../daemon/pack_manager');

function encodeAssetDataUri(themesDir, relPath, maxBytes = 1.8 * 1024 * 1024) {
  if (!relPath || typeof relPath !== 'string') return '';
  if (relPath.startsWith('data:')) return relPath;
  const abs = path.resolve(themesDir, relPath);
  const base = path.resolve(themesDir);
  if (!abs.startsWith(base + path.sep) && abs !== base) return '';
  try {
    const st = fs.lstatSync(abs);
    if (!st.isFile() || st.isSymbolicLink() || st.size <= 0 || st.size > maxBytes) return '';
    const buf = fs.readFileSync(abs);
    const mime = detectMagicMime(buf);
    if (!mime) return '';
    if (mime === 'image/svg+xml') {
      const clean = sanitizeSvgMarkup(buf.toString('utf8'));
      if (!clean.includes('<svg')) return '';
      return `data:image/svg+xml;base64,${Buffer.from(clean, 'utf8').toString('base64')}`;
    }
    return `data:${mime};base64,${buf.toString('base64')}`;
  } catch (_) {
    return '';
  }
}

function slugify(str) {
  return String(str || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'theme';
}

function exportLegacyRepoToAgyThemeV3({
  srcDir,
  outPath,
  packId = '',
  packName = '',
  license = 'Personal Non-Commercial Pack',
  embedWallpapers = false,
  embedSprites = true,
} = {}) {
  const root = path.resolve(srcDir);
  const themesDir = path.join(root, 'themes');
  const themesFile = path.join(themesDir, 'themes.json');
  if (!fs.existsSync(themesFile)) {
    throw new Error(`Missing themes/themes.json in ${root}`);
  }
  const rawThemes = JSON.parse(fs.readFileSync(themesFile, 'utf8').replace(/^\uFEFF/, ''));
  const srcPkg = fs.existsSync(path.join(root, 'package.json'))
    ? JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
    : {};

  const finalPackId = slugify(packId || srcPkg.name || path.basename(root));
  const finalPackName = packName || srcPkg.name || path.basename(root);

  const themes = [];
  const usedIds = new Set();
  for (const [displayName, def] of Object.entries(rawThemes)) {
    if (!def || typeof def !== 'object') continue;
    let tid = slugify(displayName);
    let suffix = 2;
    while (usedIds.has(tid)) tid = `${slugify(displayName).slice(0, 42)}-${suffix++}`;
    usedIds.add(tid);

    const wallpaper = embedWallpapers && def.wallpaper ? encodeAssetDataUri(themesDir, def.wallpaper, 2 * 1024 * 1024) : '';
    let companion = null;
    if (def.npc && typeof def.npc === 'object') {
      const sprite = embedSprites && def.cornerSvg ? encodeAssetDataUri(themesDir, def.cornerSvg, 512 * 1024) : '';
      const ambient = Array.isArray(def.npc.dialogs && def.npc.dialogs.ambient)
        ? def.npc.dialogs.ambient.slice(0, 8)
        : (Array.isArray(def.npc.dialogs) ? def.npc.dialogs.slice(0, 8) : []);
      companion = {
        id: tid,
        name: String(def.npc.name || displayName).slice(0, 60),
        mode: 'live2d',
        sprite,
        quotes: ambient.length ? { vi: { ambient } } : {},
      };
    }

    themes.push({
      id: tid,
      name: displayName.slice(0, 80),
      mode: 'dark',
      concept: String(def.concept || '').slice(0, 140),
      fxPreset: String(def.fxMode || 'mist'),
      personaId: 'neutral',
      wallpaper,
      companion,
      tokens: {
        primary: def.primary,
        secondary: def.secondary,
        accent: def.accent,
        overlayRgb: def.overlayRgb,
        defaultDimming: def.defaultDimming,
        bg: def.bg,
        pureBg: def.pureBg,
        cardBg: def.cardBg,
        sidebarBg: def.sidebarBg,
        headerBg: def.headerBg,
        aiCardBg: def.aiCardBg,
        inputCardBg: def.inputCardBg,
        userBubble: def.userBubble,
        modalBg: def.modalBg,
        codeBg: def.codeBg,
        borderColor: def.borderColor,
        glow: def.glow,
        textMain: def.textMain || def.textColor,
        textMuted: def.textMuted,
      },
    });
  }

  const verified = validateAndNormalizePack({
    schema: 'agytheme/3.0',
    id: finalPackId,
    name: finalPackName,
    version: String(srcPkg.version || '1.0.0'),
    license,
    description: `Exported .agytheme v3.0 bundle (${themes.length} themes)`,
    themes,
  });
  if (!verified.ok) {
    throw new Error(`Pack verification failed: ${verified.error}`);
  }

  const finalOut = path.resolve(outPath || path.join(process.cwd(), `${finalPackId}.agytheme`));
  fs.mkdirSync(path.dirname(finalOut), { recursive: true });
  fs.writeFileSync(finalOut, JSON.stringify(verified.pack, null, 2) + '\n', 'utf8');
  return {
    outPath: finalOut,
    packId: verified.pack.id,
    themeCount: verified.pack.themes.length,
    bytes: fs.statSync(finalOut).size,
    sha256: verified.pack.sha256,
  };
}

function parseCli(argv) {
  const opts = { srcDir: '', outPath: '', packId: '', packName: '', embedWallpapers: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--src' && argv[i + 1]) opts.srcDir = argv[++i];
    else if (a === '--out' && argv[i + 1]) opts.outPath = argv[++i];
    else if (a === '--id' && argv[i + 1]) opts.packId = argv[++i];
    else if (a === '--name' && argv[i + 1]) opts.packName = argv[++i];
    else if (a === '--embed-wallpapers') opts.embedWallpapers = true;
  }
  return opts;
}

if (require.main === module) {
  const opts = parseCli(process.argv.slice(2));
  if (!opts.srcDir) {
    console.error('Usage: node scripts/pack_theme_bundle.js --src <theme-repo-dir> --out <bundle.agytheme> [--id <id>] [--embed-wallpapers]');
    process.exit(1);
  }
  const res = exportLegacyRepoToAgyThemeV3(opts);
  console.log(`[pack_theme_bundle] Exported ${res.outPath} (${res.themeCount} themes, ${(res.bytes / 1024).toFixed(1)} KB, sha256=${res.sha256.slice(0, 12)})`);
}

module.exports = { exportLegacyRepoToAgyThemeV3 };
