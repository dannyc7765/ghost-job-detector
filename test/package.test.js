const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { build, listZip, problems } = require('../scripts/package.js');

const manifest = {
  version: '1.2.3',
  content_scripts: [{ js: ['src/core.js'] }],
  background: { service_worker: 'src/background.js' },
  options_ui: { page: 'popup/settings.html' },
  action: { default_popup: 'popup/popup.html', default_icon: { 16: 'icons/icon16.png' } },
  icons: { 16: 'icons/icon16.png' },
};
const names = ['manifest.json', 'src/', 'src/core.js', 'src/background.js', 'popup/', 'popup/popup.html', 'popup/settings.html', 'icons/', 'icons/icon16.png'];
const pkg = { version: '1.2.3' };

test('package: a complete zip with matching versions passes', () => {
  assert.deepEqual(problems(names, manifest, pkg), []);
});

test('package: any other file fails, wherever it is', () => {
  for (const extra of ['README.md', 'fixtures/page.html', 'src/core.js.bak', 'src/.env', 'popup/sub/x.js', 'icons/photo.png', 'x/manifest.json']) {
    assert.deepEqual(problems([...names, extra], manifest, pkg), [`unexpected file: ${extra}`]);
  }
});

test('package: a version mismatch or a missing file fails', () => {
  assert.match(problems(names, manifest, { version: '1.2.4' })[0], /1\.2\.3 but package\.json is 1\.2\.4/);
  assert.deepEqual(problems(names.filter((n) => n !== 'src/core.js'), manifest, pkg), ['missing file: src/core.js']);
});

test('package: a stray file in a real zip is found', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gjd-'));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const zip = path.join(dir, 'x.zip');
  build(zip, ['manifest.json', 'README.md']);
  assert.deepEqual(listZip(zip).sort(), ['README.md', 'manifest.json']);
});
