'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  detectMagicMime,
  sanitizeSvgMarkup,
  sanitizeDataUriAsset,
  validateAndNormalizePack,
  installPackFromFile,
  listAllThemes,
  checkLatestCockpitRelease,
} = require('../daemon/pack_manager');
const { exportLegacyRepoToAgyThemeV3 } = require('../scripts/pack_theme_bundle');

describe('.agytheme v3.0 Pack Security, Offline Kill-Switch & Legacy Bundle Exporter', () => {
  it('Sanitizes SVG XSS vectors, verifies Magic Bytes & blocks Prototype Pollution', () => {
    const evilSvg = `<?xml-stylesheet type="text/xsl" href="evil.xsl"?><svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(2)</script><foreignObject><div>x</div></foreignObject><style>@import url(https://evil.test/x.css);</style><set attributeName="onmouseover" to="evil"/><a href="javascript:alert(3)"><rect width="10" height="10"/></a></svg>`;
    const clean = sanitizeSvgMarkup(evilSvg);
    assert.equal(/script|foreignObject|onload|javascript:|@import|xml-stylesheet|onmouseover/i.test(clean), false);
    assert.ok(clean.includes('<svg'));

    const validPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
    const fakePng = Buffer.from('not a png at all');
    assert.equal(detectMagicMime(validPng), 'image/png');
    assert.equal(detectMagicMime(fakePng), '');
    assert.equal(sanitizeDataUriAsset(`data:image/png;base64,${fakePng.toString('base64')}`), '');
    assert.ok(sanitizeDataUriAsset(`data:image/png;base64,${validPng.toString('base64')}`).startsWith('data:image/png;base64,'));

    const res = validateAndNormalizePack(JSON.parse('{"schema":"agytheme/3.0","id":"demo-pack","__proto__":{"polluted":true},"themes":[{"id":"t1","name":"T1","tokens":{"primary":"#38bdf8","bg":"javascript:alert(1)"}}]}'));
    assert.equal(res.ok, true);
    assert.equal(({}).polluted, undefined);
    assert.equal(res.pack.themes[0].tokens.bg, undefined);
  });

  it('Enforces Local-First and AGY_OFFLINE_ONLY=1 hard kill-switch on release checks', async () => {
    const skipped = await checkLatestCockpitRelease({ explicitOptIn: false });
    assert.equal(skipped.status, 'skipped_local_first');
    const offline = await checkLatestCockpitRelease({ explicitOptIn: true, env: { ...process.env, AGY_OFFLINE_ONLY: '1' } });
    assert.equal(offline.status, 'offline_only');
  });

  it('Converts a legacy themes.json repo into a verified .agytheme v3.0 bundle and installs it in 1 step', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-pack-exp-'));
    const legacyRepo = path.join(tmp, 'legacy-repo');
    fs.mkdirSync(path.join(legacyRepo, 'themes', 'assets'), { recursive: true });
    fs.writeFileSync(path.join(legacyRepo, 'package.json'), JSON.stringify({ name: 'sample-pack', version: '2.0.0' }));
    fs.writeFileSync(
      path.join(legacyRepo, 'themes', 'assets', 'mascot.svg'),
      '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" onload="bad()"><circle cx="16" cy="16" r="14" fill="#38bdf8"/></svg>'
    );
    fs.writeFileSync(
      path.join(legacyRepo, 'themes', 'themes.json'),
      JSON.stringify({
        'Emerald Meadow': {
          concept: 'Calm emerald studio',
          fxMode: 'aurora',
          primary: '#2dd4bf',
          secondary: '#38bdf8',
          cornerSvg: 'assets/mascot.svg',
          npc: { name: 'Guide', dialogs: { ambient: ['Ready to code!'] } },
        },
      })
    );

    const outBundle = path.join(tmp, 'sample.agytheme');
    const exp = exportLegacyRepoToAgyThemeV3({ srcDir: legacyRepo, outPath: outBundle });
    assert.equal(exp.themeCount, 1);
    assert.equal(fs.existsSync(outBundle), true);

    const dataDir = path.join(tmp, 'plugin-data');
    const env = { ...process.env, AGY_COCKPIT_DATA_DIR: dataDir };
    const inst = installPackFromFile(outBundle, env);
    assert.equal(inst.ok, true);
    const all = listAllThemes(env);
    const installedTheme = all.find((t) => t.id === 'emerald-meadow');
    assert.ok(installedTheme, 'Installed .agytheme v3.0 theme must appear in listAllThemes()');
    assert.equal(installedTheme.companion.name, 'Guide');
    const decodedSvg = Buffer.from(installedTheme.companion.sprite.split(',')[1], 'base64').toString('utf8');
    assert.equal(decodedSvg.includes('onload'), false);
    fs.rmSync(tmp, { recursive: true, force: true });
  });
});
