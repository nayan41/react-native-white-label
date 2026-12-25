import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type JsonObject = { [key: string]: Json };

export interface Settings {
  /** Folder holding one sub-folder per brand. */
  brandsDir: string;
  androidDir: string;
  iosDir: string;
  /** Module your app imports. A `.js` path works too. */
  outputModule: string;
}

export interface Brand {
  id: string;
  displayName: string;
  androidApplicationId: string;
  iosBundleId: string;
  colors: Record<string, string>;
  config: JsonObject;
  /** Project-relative destination (always `/`) -> absolute source file. */
  files: Map<string, string>;
}

export interface Project {
  root: string;
  settings: Settings;
  brands: Brand[];
}

/** Every problem found, so they can all be fixed in one go. */
export class BrandError extends Error {
  readonly problems: string[];
  constructor(problems: string[]) {
    super(problems.join('\n'));
    this.name = 'BrandError';
    this.problems = problems;
  }
}

export const SETTINGS_FILE = 'white-label.config.json';
export const BASE = '_base';
const DEFAULTS: Settings = {
  brandsDir: 'brands',
  androidDir: 'android',
  iosDir: 'ios',
  outputModule: 'src/brand.generated.ts',
};

export const BRAND_ID = /^[a-z0-9][a-z0-9_-]*$/;
export const ANDROID_ID = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/;
export const IOS_ID = /^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;
const COLOR_NAME = /^[a-z][A-Za-z0-9]*$/;
const COLOR = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const DISPLAY_NAME = /^\S(.*\S)?$/;
const BRAND_KEYS = ['$schema', 'displayName', 'android', 'ios', 'colors', 'config'];

export function displayNameProblem(value: string): string | null {
  if (!DISPLAY_NAME.test(value)) return 'must be one line of text';
  // An xcconfig value cannot hold these: `//` starts a comment, `$(` a variable.
  return /\/\/|\$[({]/.test(value) ? 'cannot contain "//", "$(" or "${"' : null;
}

export const isObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export function readObject(file: string, label: string): JsonObject {
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(file, 'utf8'), (key, item) => {
      if (key === '__proto__') throw new Error('"__proto__" is not allowed as a key');
      return item;
    });
  } catch (error) {
    throw new BrandError([`${label}: ${(error as Error).message}`]);
  }
  if (!isObject(value)) throw new BrandError([`${label}: must contain a JSON object`]);
  return value;
}

/** Objects merge key by key; anything else, arrays included, is replaced. */
export function merge(base: JsonObject, override: JsonObject): JsonObject {
  const result: JsonObject = { ...base };
  for (const [key, value] of Object.entries(override)) {
    const current = result[key];
    result[key] = isObject(current) && isObject(value) ? merge(current, value) : value;
  }
  return result;
}

export function loadSettings(root: string): Settings {
  const file = join(root, SETTINGS_FILE);
  if (!existsSync(file)) return DEFAULTS;
  const raw = readObject(file, SETTINGS_FILE);
  const settings = { ...DEFAULTS };
  const problems: string[] = [];
  for (const [key, value] of Object.entries(raw)) {
    if (!Object.hasOwn(DEFAULTS, key)) {
      problems.push(`${SETTINGS_FILE}: unknown setting "${key}"`);
    } else if (typeof value !== 'string' || value === '' || !isInside(root, resolve(root, value))) {
      problems.push(`${SETTINGS_FILE}: "${key}" must be a path inside the project`);
    } else {
      settings[key as keyof Settings] = relative(root, resolve(root, value)).split(sep).join('/');
    }
  }
  if (problems.length) throw new BrandError(problems);
  return settings;
}

function isInside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && resolve(root, rel) === path;
}

function listFiles(dir: string, label: string, problems: string[]): Map<string, string> {
  const found = new Map<string, string>();
  if (!existsSync(dir)) return found;
  const walk = (current: string) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.name === '.DS_Store') continue;
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile()) found.set(relative(dir, path).split(sep).join('/'), path);
      else problems.push(`${label}: ${relative(dir, path)} is not a regular file`);
    }
  };
  walk(dir);
  return found;
}

function parseBrand(id: string, raw: JsonObject, files: Map<string, string>, problems: string[]): Brand {
  const fail = (message: string) => problems.push(`${id}: ${message}`);
  for (const key of Object.keys(raw)) {
    if (!BRAND_KEYS.includes(key)) fail(`unknown key "${key}" (app settings belong under "config")`);
  }
  const text = (value: Json | undefined, name: string, pattern: RegExp, hint: string): string => {
    if (typeof value === 'string' && pattern.test(value)) return value;
    fail(value === undefined ? `"${name}" is missing` : `"${name}" ${hint}`);
    return '';
  };
  const section = (name: string): JsonObject => {
    const value = raw[name];
    if (value === undefined || isObject(value)) return value ?? {};
    fail(`"${name}" must be an object`);
    return {};
  };

  const displayName = text(raw['displayName'], 'displayName', DISPLAY_NAME, 'must be one line of text');
  const nameProblem = displayName && displayNameProblem(displayName);
  if (nameProblem) fail(`"displayName" ${nameProblem}`);

  const colors: Record<string, string> = {};
  for (const [name, value] of Object.entries(section('colors'))) {
    if (!COLOR_NAME.test(name)) fail(`color name "${name}" must be camelCase`);
    colors[name] = text(value, `colors.${name}`, COLOR, 'must look like #RGB, #RRGGBB or #RRGGBBAA');
  }

  return {
    id,
    displayName,
    androidApplicationId: text(
      section('android')['applicationId'], 'android.applicationId', ANDROID_ID, 'must look like com.example.app',
    ),
    iosBundleId: text(section('ios')['bundleId'], 'ios.bundleId', IOS_ID, 'must look like com.example.app'),
    colors,
    config: section('config'),
    files,
  };
}

/** Dotted path -> kind of value. Arrays are leaves. */
function shape(value: JsonObject, prefix = '', out = new Map<string, string>()): Map<string, string> {
  for (const [key, item] of Object.entries(value)) {
    const path = prefix ? `${prefix}.${key}` : key;
    out.set(path, item === null ? 'null' : Array.isArray(item) ? 'array' : typeof item);
    if (isObject(item)) shape(item, path, out);
  }
  return out;
}

/** What one brand has and another lacks would crash, or leak the previous brand. */
function compareBrands(brands: Brand[], problems: string[]): void {
  const requireSame = (what: string, keysOf: (brand: Brand) => Iterable<string>) => {
    const owners = new Map<string, string>();
    for (const brand of brands) for (const key of keysOf(brand)) if (!owners.has(key)) owners.set(key, brand.id);
    for (const brand of brands) {
      const own = new Set(keysOf(brand));
      for (const [key, owner] of owners) {
        if (!own.has(key)) problems.push(`${brand.id}: ${what} "${key}" is missing, but ${owner} has it`);
      }
    }
  };
  requireSame('file', brand => brand.files.keys());
  requireSame('color', brand => Object.keys(brand.colors));
  requireSame('config key', brand => shape(brand.config).keys());

  const kinds = new Map<string, { kind: string; owner: string }>();
  for (const brand of brands) {
    for (const [key, kind] of shape(brand.config)) {
      const first = kinds.get(key);
      if (!first) kinds.set(key, { kind, owner: brand.id });
      else if (first.kind !== kind) {
        problems.push(`${brand.id}: config key "${key}" is ${kind}, but ${first.kind} in ${first.owner}`);
      }
    }
  }

  for (const field of ['androidApplicationId', 'iosBundleId'] as const) {
    const seen = new Map<string, string>();
    for (const brand of brands) {
      const value = brand[field].toLowerCase();
      const other = seen.get(value);
      if (value && other) problems.push(`${brand.id}: ${field} "${brand[field]}" is already used by ${other}`);
      seen.set(value, brand.id);
    }
  }
}

/** Reads and validates every brand. Throws a `BrandError` listing all problems. */
export function loadProject(rootDir: string): Project {
  const root = resolve(rootDir);
  const settings = loadSettings(root);
  const dir = join(root, settings.brandsDir);
  if (!existsSync(dir)) {
    throw new BrandError([`no "${settings.brandsDir}" folder in ${root} (run "react-native-white-label init" to create one)`]);
  }

  const problems: string[] = [];
  const baseFile = join(dir, BASE, 'brand.json');
  const base = existsSync(baseFile) ? readObject(baseFile, `${BASE}/brand.json`) : {};
  const baseFiles = listFiles(join(dir, BASE, 'files'), BASE, problems);

  const brands: Brand[] = [];
  const entries = readdirSync(dir, { withFileTypes: true }).filter(entry => entry.isDirectory() && entry.name !== BASE);
  for (const { name } of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (!BRAND_ID.test(name)) {
      problems.push(`${name}: folder name must be lowercase letters, digits, "-" or "_"`);
      continue;
    }
    const file = join(dir, name, 'brand.json');
    if (!existsSync(file)) {
      problems.push(`${name}: brand.json is missing`);
      continue;
    }
    try {
      const files = new Map([...baseFiles, ...listFiles(join(dir, name, 'files'), name, problems)]);
      brands.push(parseBrand(name, merge(base, readObject(file, `${name}/brand.json`)), files, problems));
    } catch (error) {
      if (!(error instanceof BrandError)) throw error;
      problems.push(...error.problems);
    }
  }
  if (!brands.length && !problems.length) problems.push(`"${settings.brandsDir}" has no brands`);
  compareBrands(brands, problems);
  if (problems.length) throw new BrandError(problems);
  return { root, settings, brands };
}

export function findBrand(project: Project, id: string): Brand {
  const brand = project.brands.find(item => item.id === id);
  if (brand) return brand;
  throw new BrandError([`unknown brand "${id}" (available: ${project.brands.map(item => item.id).join(', ')})`]);
}
