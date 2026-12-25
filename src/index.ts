import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { newBrandProblems, type NewBrand } from './init.js';
import {
  BASE, BrandError, findBrand, isObject, loadProject, loadSettings, merge, readObject, type Json, type Project,
} from './load.js';
import { renderBrand } from './render.js';

export { BrandError, findBrand, loadProject } from './load.js';
export type { NewBrand } from './init.js';
export type { Brand, Json, JsonObject, Project, Settings } from './load.js';

export interface Difference {
  path: string;
  reason: 'missing' | 'different';
}

/** Files that do not match the brand. Empty means the project is on this brand. */
export function checkBrand(project: Project, id: string): Difference[] {
  const differences: Difference[] = [];
  for (const [path, contents] of renderBrand(project, findBrand(project, id))) {
    const target = join(project.root, path);
    if (!existsSync(target)) differences.push({ path, reason: 'missing' });
    else if (!readFileSync(target).equals(contents)) differences.push({ path, reason: 'different' });
  }
  return differences;
}

/**
 * Switches the project to a brand and returns the changed paths. Files already
 * correct are not touched, so native builds stay incremental.
 */
export function applyBrand(project: Project, id: string, options: { dryRun?: boolean } = {}): string[] {
  const contents = renderBrand(project, findBrand(project, id));
  const changed = checkBrand(project, id).map(item => item.path);
  if (!options.dryRun) {
    for (const path of changed) {
      const target = join(project.root, path);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, contents.get(path)!);
    }
  }
  return changed;
}

/** The brand the project is fully on, or null when none matches. */
export function currentBrand(project: Project): string | null {
  return project.brands.find(brand => checkBrand(project, brand.id).length === 0)?.id ?? null;
}

const APP_NAME = /<string\s[^>]*\bname="app_name"/;

/** Checks that every brand can be applied. Throws a `BrandError` listing all problems. */
export function validateBrands(project: Project): void {
  const problems = project.brands.flatMap(brand => {
    try {
      renderBrand(project, brand);
      return [];
    } catch (error) {
      if (error instanceof BrandError) return error.problems;
      throw error;
    }
  });
  if (problems.length) throw new BrandError(problems);
}

/** Leftovers in the native projects that would override or clash with the brand. */
export function setupWarnings(rootDir: string): string[] {
  const { root, settings } = loadProject(rootDir);
  const read = (path: string) => (existsSync(join(root, path)) ? readFileSync(join(root, path), 'utf8') : null);
  const warnings: string[] = [];
  const strings = `${settings.androidDir}/app/src/main/res/values/strings.xml`;
  if (APP_NAME.test(read(strings) ?? '')) {
    warnings.push(`${strings} still defines app_name; remove it, brand.xml defines it now`);
  }
  for (const name of ['build.gradle', 'build.gradle.kts']) {
    const gradle = read(`${settings.androidDir}/app/${name}`);
    if (gradle !== null && !gradle.includes('brand.properties')) {
      warnings.push(`${settings.androidDir}/app/${name} does not read brand.properties, so applicationId will not change`);
    }
  }
  return warnings;
}

const STARTER: Record<string, object> = {
  '_base/brand.json': { colors: { primary: '#1F6FEB', onPrimary: '#FFFFFF' }, config: { features: { payments: false } } },
  'brand-a/brand.json': {
    displayName: 'Brand A',
    android: { applicationId: 'com.example.branda' },
    ios: { bundleId: 'com.example.branda' },
    config: { features: { payments: true } },
  },
  'brand-b/brand.json': {
    displayName: 'Brand B',
    android: { applicationId: 'com.example.brandb' },
    ios: { bundleId: 'com.example.brandb' },
    colors: { primary: '#0B8A5F' },
  },
};

const textAt = (value: Json | undefined, key: string): string => {
  const found = isObject(value) ? value[key] : undefined;
  return typeof found === 'string' ? found : '';
};

/** Brands the project already has, read without validating them so one can be added while others are unfinished. */
export function existingBrands(rootDir: string): NewBrand[] {
  const dir = join(rootDir, loadSettings(resolve(rootDir)).brandsDir);
  const read = (id: string) => {
    const file = join(dir, id, 'brand.json');
    return existsSync(file) ? readObject(file, `${id}/brand.json`) : null;
  };
  if (!existsSync(dir)) return [];
  const base = read(BASE) ?? {};
  return readdirSync(dir).sort().flatMap(id => {
    const own = id === BASE ? null : read(id);
    if (!own) return [];
    const raw = merge(base, own);
    return [{
      id,
      displayName: textAt(raw, 'displayName'),
      androidApplicationId: textAt(raw['android'], 'applicationId'),
      iosBundleId: textAt(raw['ios'], 'bundleId'),
    }];
  });
}

/**
 * Creates the given brands, next to any the project already has. Without a list,
 * creates two example brands in a new project. Never changes an existing brand.
 */
export function initBrands(rootDir: string, brands?: NewBrand[]): string[] {
  const { brandsDir } = loadSettings(resolve(rootDir));
  const dir = join(rootDir, brandsDir);
  if (!brands && existsSync(dir)) throw new Error(`${dir} already exists`);
  const existing = existingBrands(rootDir);
  const problems = newBrandProblems(brands ?? [], existing);
  if (problems.length) throw new BrandError(problems);
  const contents: Record<string, object> = brands ? {} : STARTER;
  if (brands) {
    // Defaults added to a project that has brands would change those brands.
    const base = `${BASE}/brand.json`;
    if (!existing.length && !existsSync(join(dir, base))) contents[base] = STARTER[base]!;
    for (const { id, displayName, androidApplicationId, iosBundleId } of brands) {
      contents[`${id}/brand.json`] = {
        displayName, android: { applicationId: androidApplicationId }, ios: { bundleId: iosBundleId },
      };
    }
  }
  return Object.entries(contents).map(([path, value]) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), `${JSON.stringify(value, null, 2)}\n`);
    return `${brandsDir}/${path}`;
  });
}
