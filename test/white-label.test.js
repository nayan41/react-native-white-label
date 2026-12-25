import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { applyBrand, checkBrand, currentBrand, existingBrands, initBrands, loadProject, setupWarnings } from '../dist/index.js';
import { askBrands, suggestBrand } from '../dist/init.js';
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
  applyBrand(loadProject(root), 'brand-a');
  assert.match(read('android/brand.properties'), /^applicationId=com\.example\.branda$/m);
  assert.match(read('android/app/src/main/res/values/brand.xml'), /name="brand_on_primary">#FFFFFFFF</);
  assert.match(read('ios/Brand.xcconfig'), /^BRAND_BUNDLE_ID = com\.example\.branda$/m);
  const source = read('src/brand.generated.ts');
  const { brand } = await import(`data:text/javascript,${encodeURIComponent(source)}`);
  assert.deepEqual(brand, {
    id: 'brand-a',
    displayName: 'Brand A',
    colors: { primary: '#1F6FEB', onPrimary: '#FFFFFF' },
    config: { features: { payments: true } },
  });
});

test('switching brands leaves nothing of the previous one', () => {
  for (const id of ['brand-a', 'brand-b']) write(`brands/${id}/files/android/app/icon.txt`, id);
  const project = loadProject(root);
  assert.equal(currentBrand(project), null);
  applyBrand(project, 'brand-a');
  assert.equal(currentBrand(project), 'brand-a');
  applyBrand(project, 'brand-b');
  assert.equal(currentBrand(project), 'brand-b');
  assert.equal(read('android/app/icon.txt'), 'brand-b');
});

test('check reports a file from the wrong brand', () => {
  for (const id of ['brand-a', 'brand-b']) write(`brands/${id}/files/icon.txt`, id);
  const project = loadProject(root);
  applyBrand(project, 'brand-a');
  assert.deepEqual(checkBrand(project, 'brand-a'), []);
  write('icon.txt', 'brand-b');
  assert.deepEqual(checkBrand(project, 'brand-a'), [{ path: 'icon.txt', reason: 'different' }]);
});

test('binary files are copied byte for byte', () => {
  const bytes = Buffer.from([0, 255, 137, 80, 13, 10]);
  mkdirSync(join(root, 'brands/_base/files'));
  writeFileSync(join(root, 'brands/_base/files/logo.png'), bytes);
  applyBrand(loadProject(root), 'brand-a');
  assert.deepEqual(readFileSync(join(root, 'logo.png')), bytes);
});

test('applying twice rewrites nothing', () => {
  const project = loadProject(root);
  applyBrand(project, 'brand-a');
  const before = statSync(join(root, 'ios/Brand.xcconfig')).mtimeMs;
  assert.deepEqual(applyBrand(project, 'brand-a'), []);
  assert.equal(statSync(join(root, 'ios/Brand.xcconfig')).mtimeMs, before);
});

test('a file, color or config key only one brand has is an error', () => {
  write('brands/brand-a/files/icon.png', 'x');
  edit('brand-a', value => {
    value.colors = { accent: '#123' };
    value.config.features.chat = true;
  });
  assert.deepEqual(problems(), [
    'brand-b: file "icon.png" is missing, but brand-a has it',
    'brand-b: color "accent" is missing, but brand-a has it',
    'brand-b: config key "features.chat" is missing, but brand-a has it',
  ]);
});

test('a config key must have the same type in every brand', () => {
  edit('brand-b', value => (value.config = { features: { payments: 'yes' } }));
  assert.deepEqual(problems(), ['brand-b: config key "features.payments" is string, but boolean in brand-a']);
});

test('two brands cannot share an app id', () => {
  edit('brand-b', value => (value.ios.bundleId = 'com.example.BRANDA'));
  assert.match(problems()[0], /already used by brand-a/);
});

test('bad values are all reported together', () => {
  edit('brand-a', value => {
    value.displayName = 'Brand A // Co';
    value.android.applicationId = 'brand-a';
    value.colors = { primary: 'red' };
    value.feature = 1;
  });
  const found = problems().join('\n');
  for (const text of ['unknown key "feature"', 'cannot contain "//"', 'com.example.app', 'colors.primary']) {
    assert.ok(found.includes(text), `${text} in:\n${found}`);
  }
});

test('invalid JSON, "__proto__" keys and symlinks are refused', () => {
  write('brands/brand-a/brand.json', '{');
  assert.match(problems()[0], /^brand-a\/brand\.json:/);
  write('brands/brand-a/brand.json', '{"config":{"__proto__":{"a":1}}}');
  assert.match(problems()[0], /__proto__/);
  mkdirSync(join(root, 'brands/brand-b/files'));
  symlinkSync('/etc/hosts', join(root, 'brands/brand-b/files/hosts'));
  assert.ok(problems().some(text => text.includes('not a regular file')));
});

test('brand files cannot replace a generated file', () => {
  write('brands/_base/files/ios/Brand.xcconfig', 'x');
  assert.throws(() => applyBrand(loadProject(root), 'brand-a'), /would overwrite a generated file/);
  const result = cli('validate');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /would overwrite a generated file/);
});

test('settings change the paths but cannot leave the project', () => {
  write('white-label.config.json', { outputModule: 'app/brand.js' });
  applyBrand(loadProject(root), 'brand-a');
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
  const dry = cli('apply', 'brand-a', '--dry-run');
  assert.equal(dry.status, 0);
  assert.match(dry.stdout, /would write ios\/Brand\.xcconfig/);
  assert.equal(cli('check', 'brand-a').status, 1);
  assert.equal(cli('apply', 'brand-a').status, 0);
  assert.equal(cli('check', 'brand-a').status, 0);
  assert.equal(cli('check', 'brand-b').status, 1);
  assert.match(cli('list').stdout, /^\* brand-a/m);
  assert.equal(cli('apply', 'nope').status, 1);
  assert.equal(cli('apply').status, 2);
  assert.equal(cli('bogus').status, 2);
  assert.equal(cli('init').status, 2);
});

test('cli: validate warns about native setup that is not finished', () => {
  write('android/app/src/main/res/values/strings.xml', '<resources><string name="app_name">X</string></resources>');
  write('android/app/build.gradle', 'android {}');
  const result = cli('validate');
  assert.equal(result.status, 0);
  assert.match(result.stderr, /still defines app_name/);
  assert.match(result.stderr, /does not read brand\.properties/);
});

test('init creates the starter brands in the configured folder', () => {
  rmSync(join(root, 'brands'), { recursive: true });
  write('white-label.config.json', { brandsDir: 'config/brands' });
  assert.ok(initBrands(root).includes('config/brands/brand-a/brand.json'));
  assert.deepEqual(problems(), []);
});

test('an absolute path inside the project works like a relative one', () => {
  write('white-label.config.json', { iosDir: join(root, 'ios') });
  assert.ok(applyBrand(loadProject(root), 'brand-a').includes('ios/Brand.xcconfig'));
  assert.match(read('ios/Brand.xcconfig'), /BRAND_BUNDLE_ID/);
});

test('unknown settings are refused, even names every object inherits', () => {
  write('white-label.config.json', { iosdir: 'ios', constructor: 'x' });
  assert.deepEqual(problems(), [
    'white-label.config.json: unknown setting "iosdir"',
    'white-label.config.json: unknown setting "constructor"',
  ]);
});

test('a leftover app_name is found whatever the attribute order', () => {
  const strings = 'android/app/src/main/res/values/strings.xml';
  write(strings, '<resources><string translatable="false" name="app_name">X</string></resources>');
  assert.match(setupWarnings(root).join(), /still defines app_name/);
  write(strings, '<resources><string name="app_name_long">X</string></resources>');
  assert.deepEqual(setupWarnings(root), []);
});

test('cli: validate lists every collision with a generated file', () => {
  write('brands/_base/files/ios/Brand.xcconfig', 'x');
  write('brands/_base/files/android/brand.properties', 'x');
  const { status, stderr } = cli('validate');
  assert.equal(status, 1);
  for (const id of ['brand-a', 'brand-b']) {
    for (const path of ['ios/Brand.xcconfig', 'android/brand.properties']) {
      assert.ok(stderr.includes(`${id}: files/${path} would overwrite`), `${id} ${path} in:\n${stderr}`);
    }
  }
});

test('broken brand folders are named in the error', () => {
  mkdirSync(join(root, 'brands/no-json'));
  mkdirSync(join(root, 'brands/Bad Name'));
  write('brands/brand-b/brand.json', '[]');
  const found = problems().join('\n');
  for (const text of ['no-json: brand.json is missing', 'Bad Name: folder name must be', 'brand-b/brand.json: must contain a JSON object']) {
    assert.ok(found.includes(text), `${text} in:\n${found}`);
  }
});

test('a section of the wrong type is refused', () => {
  edit('brand-a', value => (value.android = 'com.example.app'));
  assert.ok(problems().includes('brand-a: "android" must be an object'));
});

test('a project without brands is an error', () => {
  for (const id of ['brand-a', 'brand-b']) rmSync(join(root, 'brands', id), { recursive: true });
  assert.deepEqual(problems(), ['"brands" has no brands']);
  rmSync(join(root, 'brands'), { recursive: true });
  assert.match(problems()[0], /no "brands" folder/);
});

test('arrays replace the shared value instead of merging', () => {
  edit('_base', value => (value.config.locales = ['en', 'fr']));
  edit('brand-b', value => (value.config = { locales: ['de'] }));
  const { brands } = loadProject(root);
  assert.deepEqual(brands.map(brand => brand.config.locales), [['en', 'fr'], ['de']]);
});

test('cli: help, version and wrong usage', () => {
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(cli('--version').stdout.trim(), version);
  assert.equal(cli('--help').status, 0);
  assert.equal(cli().status, 2);
  for (const args of [['--nope'], ['list', 'extra'], ['apply', 'brand-a', 'extra'], ['check', 'brand-a', '--dry-run']]) {
    const { status, stderr } = cli(...args);
    assert.equal(status, 2, args.join(' '));
    assert.match(stderr, /Usage:/);
  }
});

/** Answers each question in turn, and records what was asked. */
const scripted = answers => {
  const asked = [];
  const ask = async question => {
    asked.push(question);
    assert.ok(answers.length, `unexpected question: ${question}`);
    return answers.shift();
  };
  return { ask, asked };
};

test('a brand name gives a valid folder name and app id', () => {
  const ids = name => [suggestBrand(name).id, suggestBrand(name).androidApplicationId];
  assert.deepEqual(ids('The Third Brand'), ['the-third-brand', 'com.example.thethirdbrand']);
  assert.deepEqual(ids('theThirdBrand'), ['the-third-brand', 'com.example.thethirdbrand']);
  assert.deepEqual(ids('Café & Co.'), ['cafe-co', 'com.example.cafeco']);
  assert.deepEqual(ids('24 Fit'), ['24-fit', 'com.example.app24fit']);
});

test('init asks for each brand and uses the suggestions for empty answers', async () => {
  const { ask } = scripted(['ACME', '', 'com.acme.patient', '', 'Globex', 'globex', 'com.globex.user', 'com.example.app', '', 'y']);
  const brands = await askBrands(ask, () => {});
  assert.deepEqual(brands, [
    { id: 'acme', displayName: 'ACME', androidApplicationId: 'com.acme.patient', iosBundleId: 'com.acme.patient' },
    { id: 'globex', displayName: 'Globex', androidApplicationId: 'com.globex.user', iosBundleId: 'com.example.app' },
  ]);
  rmSync(join(root, 'brands'), { recursive: true });
  assert.deepEqual(initBrands(root, brands), ['brands/_base/brand.json', 'brands/acme/brand.json', 'brands/globex/brand.json']);
  assert.deepEqual(loadProject(root).brands.map(brand => brand.iosBundleId), ['com.acme.patient', 'com.example.app']);
});

test('init asks again after a bad or repeated answer', async () => {
  const said = [];
  const { ask } = scripted(['', 'ACME', 'Bad Name', 'acme', 'acme', 'com.acme.app', '', 'Acme', '', 'acme-two', 'com.acme.app', 'com.acme.two', '', '', '']);
  const brands = await askBrands(ask, line => said.push(line));
  assert.deepEqual(brands.map(brand => [brand.id, brand.androidApplicationId]), [['acme', 'com.acme.app'], ['acme-two', 'com.acme.two']]);
  for (const text of ['at least one brand', 'lowercase', 'com.example.app', 'already used']) {
    assert.ok(said.some(line => line.includes(text)), `${text} in:\n${said.join('\n')}`);
  }
});

test('init creates nothing when the answer is no', async () => {
  const { ask } = scripted(['ACME', '', '', '', '', 'n']);
  assert.equal(await askBrands(ask, () => {}), null);
});

test('cli: init takes brand names, and never makes brands up', () => {
  rmSync(join(root, 'brands'), { recursive: true });
  const silent = cli('init');
  assert.equal(silent.status, 2);
  assert.match(silent.stderr, /init "Brand One" "Brand Two"/);
  assert.match(problems()[0], /no "brands" folder/);
  assert.equal(cli('init', 'ACME', 'acme').status, 1);
  assert.match(problems()[0], /no "brands" folder/);
  const named = cli('init', 'ACME', 'The Third Brand');
  assert.equal(named.status, 0);
  assert.match(named.stdout, /created brands\/the-third-brand\/brand\.json/);
  assert.deepEqual(problems(), []);
});

test('init adds a brand later and leaves the existing ones alone', () => {
  const files = ['_base', 'brand-a', 'brand-b'].map(id => `brands/${id}/brand.json`);
  const before = files.map(read);
  const added = cli('init', 'ACME');
  assert.equal(added.status, 0);
  assert.equal(added.stdout, 'created brands/acme/brand.json\n');
  assert.deepEqual(files.map(read), before);
  assert.deepEqual(loadProject(root).brands.map(brand => brand.id), ['acme', 'brand-a', 'brand-b']);
});

test('init never replaces a brand or reuses its app id', async () => {
  const before = read('brands/brand-a/brand.json');
  const again = cli('init', 'New One', 'Brand A');
  assert.equal(again.status, 1);
  assert.match(again.stderr, /id "brand-a" is already used/);
  assert.equal(read('brands/brand-a/brand.json'), before);
  assert.throws(() => read('brands/new-one/brand.json'), /ENOENT/);

  const said = [];
  const { ask } = scripted(['Brand A', '', 'brand-c', '', 'com.example.brandc', '', '', '']);
  const brands = await askBrands(ask, line => said.push(line), existingBrands(root));
  assert.deepEqual(brands.map(brand => [brand.id, brand.androidApplicationId]), [['brand-c', 'com.example.brandc']]);
  assert.equal(said.filter(line => line.includes('already used')).length, 2);
});

test('init reads app ids that a brand takes from _base', () => {
  edit('_base', value => (value.ios = { bundleId: 'com.example.shared' }));
  edit('brand-a', value => delete value.ios);
  assert.equal(existingBrands(root).find(brand => brand.id === 'brand-a').iosBundleId, 'com.example.shared');
});

test('init fills in a brand folder that has no brand.json', () => {
  mkdirSync(join(root, 'brands/acme/files'), { recursive: true });
  assert.equal(cli('init', 'ACME').status, 0);
  assert.deepEqual(problems(), []);
});

test('init says what a new brand still needs to match the others', () => {
  for (const id of ['brand-a', 'brand-b']) write(`brands/${id}/files/icon.png`, id);
  const { status, stderr } = cli('init', 'ACME');
  assert.equal(status, 0);
  assert.match(stderr, /to do: acme: file "icon\.png" is missing, but brand-a has it/);
});
