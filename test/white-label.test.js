import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { applyBrand, checkBrand, currentBrand, initBrands, loadProject } from '../dist/index.js';
import { escapeAndroidString, toAndroidColor } from '../dist/render.js';

const CLI = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
let root;
const read = path => readFileSync(join(root, path), 'utf8');
const write = (path, value) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), typeof value === 'string' ? value : JSON.stringify(value));
};
const edit = (id, change) => {
  const path = `brands/${id}/brand.json`;
  const value = JSON.parse(read(path));
  change(value);
  write(path, value);
};
const problems = () => {
  try {
    loadProject(root);
  } catch (error) {
    return error.problems;
  }
  return [];
};
const cli = (...args) => spawnSync(process.execPath, [CLI, ...args, '--cwd', root], { encoding: 'utf8' });

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'white-label-'));
  initBrands(root);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

test('apply writes the native and app files, with _base merged in', async () => {
  applyBrand(loadProject(root), 'acme');
  assert.match(read('android/brand.properties'), /^applicationId=com\.example\.acme$/m);
  assert.match(read('android/app/src/main/res/values/brand.xml'), /name="brand_on_primary">#FFFFFFFF</);
  assert.match(read('ios/Brand.xcconfig'), /^BRAND_BUNDLE_ID = com\.example\.acme$/m);
  const source = read('src/brand.generated.ts');
  const { brand } = await import(`data:text/javascript,${encodeURIComponent(source)}`);
  assert.deepEqual(brand, {
    id: 'acme',
    displayName: 'Acme',
    colors: { primary: '#1F6FEB', onPrimary: '#FFFFFF' },
    config: { features: { payments: true } },
  });
});

test('switching brands leaves nothing of the previous one', () => {
  for (const id of ['acme', 'globex']) write(`brands/${id}/files/android/app/icon.txt`, id);
  const project = loadProject(root);
  assert.equal(currentBrand(project), null);
  applyBrand(project, 'acme');
  assert.equal(currentBrand(project), 'acme');
  applyBrand(project, 'globex');
  assert.equal(currentBrand(project), 'globex');
  assert.equal(read('android/app/icon.txt'), 'globex');
});

test('check reports a file from the wrong brand', () => {
  for (const id of ['acme', 'globex']) write(`brands/${id}/files/icon.txt`, id);
  const project = loadProject(root);
  applyBrand(project, 'acme');
  assert.deepEqual(checkBrand(project, 'acme'), []);
  write('icon.txt', 'globex');
  assert.deepEqual(checkBrand(project, 'acme'), [{ path: 'icon.txt', reason: 'different' }]);
});

test('binary files are copied byte for byte', () => {
  const bytes = Buffer.from([0, 255, 137, 80, 13, 10]);
  mkdirSync(join(root, 'brands/_base/files'));
  writeFileSync(join(root, 'brands/_base/files/logo.png'), bytes);
  applyBrand(loadProject(root), 'acme');
  assert.deepEqual(readFileSync(join(root, 'logo.png')), bytes);
});

test('applying twice rewrites nothing', () => {
  const project = loadProject(root);
  applyBrand(project, 'acme');
  const before = statSync(join(root, 'ios/Brand.xcconfig')).mtimeMs;
  assert.deepEqual(applyBrand(project, 'acme'), []);
  assert.equal(statSync(join(root, 'ios/Brand.xcconfig')).mtimeMs, before);
});

test('a file, color or config key only one brand has is an error', () => {
  write('brands/acme/files/icon.png', 'x');
  edit('acme', value => {
    value.colors = { accent: '#123' };
    value.config.features.chat = true;
  });
  assert.deepEqual(problems(), [
    'globex: file "icon.png" is missing, but acme has it',
    'globex: color "accent" is missing, but acme has it',
    'globex: config key "features.chat" is missing, but acme has it',
  ]);
});

test('a config key must have the same type in every brand', () => {
  edit('globex', value => (value.config = { features: { payments: 'yes' } }));
  assert.deepEqual(problems(), ['globex: config key "features.payments" is string, but boolean in acme']);
});

test('two brands cannot share an app id', () => {
  edit('globex', value => (value.ios.bundleId = 'com.example.ACME'));
  assert.match(problems()[0], /already used by acme/);
});

test('bad values are all reported together', () => {
  edit('acme', value => {
    value.displayName = 'Acme // Co';
    value.android.applicationId = 'acme';
    value.colors = { primary: 'red' };
    value.feature = 1;
  });
  const found = problems().join('\n');
  for (const text of ['unknown key "feature"', 'cannot contain "//"', 'com.example.app', 'colors.primary']) {
    assert.ok(found.includes(text), `${text} in:\n${found}`);
  }
});

test('invalid JSON, "__proto__" keys and symlinks are refused', () => {
  write('brands/acme/brand.json', '{');
  assert.match(problems()[0], /^acme\/brand\.json:/);
  write('brands/acme/brand.json', '{"config":{"__proto__":{"a":1}}}');
  assert.match(problems()[0], /__proto__/);
  mkdirSync(join(root, 'brands/globex/files'));
  symlinkSync('/etc/hosts', join(root, 'brands/globex/files/hosts'));
  assert.ok(problems().some(text => text.includes('not a regular file')));
});

test('brand files cannot replace a generated file', () => {
  write('brands/_base/files/ios/Brand.xcconfig', 'x');
  assert.throws(() => applyBrand(loadProject(root), 'acme'), /would overwrite a generated file/);
  const result = cli('validate');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /would overwrite a generated file/);
});

test('settings change the paths but cannot leave the project', () => {
  write('white-label.config.json', { outputModule: 'app/brand.js' });
  applyBrand(loadProject(root), 'acme');
  assert.match(read('app/brand.js'), /export const brand/);
  write('white-label.config.json', { iosDir: '../elsewhere' });
  assert.match(problems()[0], /inside the project/);
});

test('Android values are converted and escaped', () => {
  assert.equal(toAndroidColor('#1af'), '#FF11AAFF');
  assert.equal(toAndroidColor('#11223380'), '#80112233');
  assert.equal(escapeAndroidString(`@Tom's "A&B" <1>\\`), `\\@Tom\\'s \\"A&amp;B\\" &lt;1>\\\\`);
});

test('cli: apply, list and check use exit codes CI can rely on', () => {
  const dry = cli('apply', 'acme', '--dry-run');
  assert.equal(dry.status, 0);
  assert.match(dry.stdout, /would write ios\/Brand\.xcconfig/);
  assert.equal(cli('check', 'acme').status, 1);
  assert.equal(cli('apply', 'acme').status, 0);
  assert.equal(cli('check', 'acme').status, 0);
  assert.equal(cli('check', 'globex').status, 1);
  assert.match(cli('list').stdout, /^\* acme/m);
  assert.equal(cli('apply', 'nope').status, 1);
  assert.equal(cli('apply').status, 2);
  assert.equal(cli('bogus').status, 2);
  assert.equal(cli('init').status, 1);
});

test('cli: validate warns about native setup that is not finished', () => {
  write('android/app/src/main/res/values/strings.xml', '<resources><string name="app_name">X</string></resources>');
  write('android/app/build.gradle', 'android {}');
  const result = cli('validate');
  assert.equal(result.status, 0);
  assert.match(result.stderr, /still defines app_name/);
  assert.match(result.stderr, /does not read brand\.properties/);
});
