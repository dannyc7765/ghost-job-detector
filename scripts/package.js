/*
 * npm run package: build ghost-job-detector-<version>.zip for the Chrome Web Store.
 *
 * `git archive` packs only committed files, so nothing lying around in the folder can get in.
 * The zip is then read back and checked against an allowlist.
 */
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const CONTENTS = ['manifest.json', 'src', 'popup', 'icons'];
const ALLOWED = [
  /^manifest\.json$/,
  /^(src|popup|icons)\/$/,
  /^src\/[\w-]+\.(js|css)$/,
  /^popup\/[\w-]+\.(html|css|js)$/,
  /^icons\/icon\d+\.png$/,
];

const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' });

function build(zipPath, contents = CONTENTS) {
  git('-c', 'core.autocrlf=false', 'archive', '--format=zip', `--output=${zipPath}`, 'HEAD', '--', ...contents);
}

/** Every name in a zip's central directory. */
function listZip(zipPath) {
  const b = fs.readFileSync(zipPath);
  const end = b.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'));
  if (end < 0) throw new Error(`${zipPath} is not a zip file`);
  const names = [];
  let at = b.readUInt32LE(end + 16);
  for (let left = b.readUInt16LE(end + 10); left > 0; left--) {
    if (b.readUInt32LE(at) !== 0x02014b50) throw new Error(`${zipPath} has a damaged file list`);
    const nameLength = b.readUInt16LE(at + 28);
    names.push(b.toString('utf8', at + 46, at + 46 + nameLength));
    at += 46 + nameLength + b.readUInt16LE(at + 30) + b.readUInt16LE(at + 32);
  }
  return names;
}

/** Files the manifest needs. Pages' own scripts are covered by the browser tests. */
function manifestFiles(manifest) {
  return [
    ...manifest.content_scripts.flatMap((c) => [...(c.js || []), ...(c.css || [])]),
    manifest.background.service_worker,
    manifest.options_ui.page,
    manifest.action.default_popup,
    ...Object.values(manifest.icons),
    ...Object.values(manifest.action.default_icon),
  ];
}

/** Everything that makes this package unfit to upload; empty when it's fine. */
function problems(names, manifest, pkg) {
  const out = names.filter((n) => !ALLOWED.some((re) => re.test(n))).map((n) => `unexpected file: ${n}`);
  for (const n of new Set(['manifest.json', ...manifestFiles(manifest)])) if (!names.includes(n)) out.push(`missing file: ${n}`);
  if (manifest.version !== pkg.version) out.push(`manifest.json is version ${manifest.version} but package.json is ${pkg.version}`);
  return out;
}

function main() {
  const json = (file) => JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'));
  const pkg = json('package.json');
  const changed = git('status', '--porcelain', '--', ...CONTENTS, 'package.json').trimEnd();
  if (changed) throw new Error(`commit these first, the zip is built from the last commit:\n${changed}`);

  const zipPath = path.join(ROOT, `${pkg.name}-${pkg.version}.zip`);
  build(zipPath);
  const names = listZip(zipPath);
  const found = problems(names, json('manifest.json'), pkg);
  if (found.length) {
    fs.rmSync(zipPath); // never leave a bad package lying around to be uploaded
    throw new Error(found.join('\n'));
  }
  console.log(names.filter((n) => !n.endsWith('/')).join('\n'));
  console.log(`\n${path.basename(zipPath)}: ${fs.statSync(zipPath).size} bytes`);
}

module.exports = { build, listZip, problems };
if (require.main === module) {
  try {
    main();
  } catch (err) {
    console.error(`Package failed: ${err.message}`);
    process.exitCode = 1;
  }
}
