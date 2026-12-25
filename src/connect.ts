import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import type { Project } from './load.js';

/** Why a file cannot be connected automatically. */
class Manual extends Error {}

export interface Connection {
  /** Native files changed (or, on a dry run, to be changed) to read the generated brand files. */
  connected: string[];
  /** What the developer has to do by hand. */
  manual: string[];
  /** Ids the app had before that no brand has. */
  replacedIds: string[];
}

const GRADLE_ID = /^([ \t]*applicationId(?:\s*=)?[ \t]*)["']([^"'\n]+)["']/gm;

function connectGradle(text: string, kotlin: boolean): { text: string; id: string } | null {
  if (text.includes('brand.properties')) return null;
  if (/^\s*productFlavors\b/m.test(text)) {
    throw new Manual('has productFlavors; set applicationId there, or remove them and run apply again');
  }
  const ids = [...text.matchAll(GRADLE_ID)];
  const android = text.search(/^android\s*\{/m);
  if (ids.length !== 1 || android < 0) throw new Manual('has no single applicationId "..." line in android { }');
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = kotlin
    ? ['val brandProperties = Properties().apply {', '    rootProject.file("brand.properties").inputStream().use { load(it) }', '}']
    : ['def brandProperties = new Properties()', 'rootProject.file("brand.properties").withInputStream { brandProperties.load(it) }'];
  const connected = (text.slice(0, android) + [...lines, '', ''].join(eol) + text.slice(android))
    .replace(GRADLE_ID, '$1brandProperties.getProperty("applicationId")');
  const needsImport = kotlin && !/^import java\.util\.Properties$/m.test(text);
  return { text: needsImport ? `import java.util.Properties${eol}${eol}${connected}` : connected, id: ids[0]![2]! };
}

const removeAppName = (text: string) =>
  text.replace(/^[ \t]*<string\s[^>]*\bname="app_name"[^>]*>[^]*?<\/string>[ \t]*(?:\r?\n)?|<string\s[^>]*\bname="app_name"[^>]*>[^]*?<\/string>/gm, '');

/** The project-file object with this id: `ID /* name *\/ = { ... };` */
function pbxObject(text: string, id: string): string {
  const found = new RegExp(`^([ \\t]*)${id}\\b[^\\n]*= \\{[^]*?^\\1\\};`, 'm').exec(text);
  if (!found) throw new Manual('has a layout this tool does not know');
  return found[0];
}

function pbxField(object: string, name: string): string {
  const found = new RegExp(`\\b${name} = "?([^";\\s]+)`).exec(object);
  if (!found) throw new Manual('has a layout this tool does not know');
  return found[1]!;
}

function pbxConfigurations(text: string, owner: string): string[] {
  const list = pbxObject(text, pbxField(owner, 'buildConfigurationList'));
  const ids = /buildConfigurations = \(([^)]*)\)/.exec(list)?.[1]?.match(/\b[0-9A-F]{24}\b/g);
  return (ids ?? []).map(id => pbxObject(text, id));
}

const BUNDLE_ID = /(\bPRODUCT_BUNDLE_IDENTIFIER = )("[^"]*"|[^;]*);/g;
const PLIST_NAME = /(<key>CFBundleDisplayName<\/key>\s*<string>)[^<]*(<\/string>)/;
// Any unused id works; a fixed one keeps the result the same on every machine.
const XCCONFIG_ID = 'B4A2D5E77C0F4E1A9D3C6B80';

function connectXcode(text: string): { text: string; id: string; plists: string[] } | null {
  if (text.includes('BRAND_BUNDLE_ID')) return null;
  const targets = [...text.matchAll(/^[ \t]*([0-9A-F]{24})\b[^\n]*= \{\s*isa = PBXNativeTarget;/gm)]
    .map(match => pbxObject(text, match[1]!))
    .filter(target => pbxField(target, 'productType') === 'com.apple.product-type.application');
  if (targets.length !== 1) throw new Manual(`has ${targets.length} app targets; choose how each one gets its brand`);

  const app = pbxConfigurations(text, targets[0]!);
  const ids = new Set(app.flatMap(config => [...config.matchAll(BUNDLE_ID)].map(match => match[2]!.replaceAll('"', ''))));
  if (ids.size !== 1) throw new Manual('has different bundle ids per configuration');
  const id = [...ids][0]!;
  if (id.includes('$')) throw new Manual(`takes its bundle id from ${id}`);

  const root = pbxObject(text, pbxField(text.slice(text.lastIndexOf('rootObject')), 'rootObject'));
  const project = pbxConfigurations(text, root);
  if (project.some(config => config.includes('baseConfigurationReference'))) {
    throw new Manual('already uses another xcconfig for the project; add #include "Brand.xcconfig" to it');
  }

  const reference = `${XCCONFIG_ID} /* Brand.xcconfig */`;
  let result = text;
  const edit = (before: string, after: string) => {
    if (before === after || !result.includes(before)) throw new Manual('has a layout this tool does not know');
    result = result.replace(before, () => after);
  };
  for (const config of project) {
    edit(config, config.replace(/^([ \t]*)isa = XCBuildConfiguration;(\r?\n)/m, `$&$1baseConfigurationReference = ${reference};$2`));
  }
  const group = pbxObject(text, pbxField(root, 'mainGroup'));
  edit(group, group.replace(/^([ \t]*)children = \((\r?\n)/m, `$&$1\t${reference},$2`));
  edit(
    '/* Begin PBXFileReference section */',
    `/* Begin PBXFileReference section */\n\t\t${reference} = {isa = PBXFileReference; lastKnownFileType = text.xcconfig; path = Brand.xcconfig; sourceTree = "<group>"; };`,
  );
  // An extension's id has to start with the id of its app.
  result = result
    .replace(BUNDLE_ID, (line, start: string, value: string) => {
      const old = value.replaceAll('"', '');
      return old === id || old.startsWith(`${id}.`) ? `${start}"$(BRAND_BUNDLE_ID)${old.slice(id.length)}";` : line;
    });
  for (const config of app) {
    const current = config.replace(BUNDLE_ID, '$1"$(BRAND_BUNDLE_ID)";');
    const named = current.replace(/(\bINFOPLIST_KEY_CFBundleDisplayName = )("[^"]*"|[^;]*);/, '$1"$(BRAND_DISPLAY_NAME)";');
    if (named !== current) edit(current, named);
  }
  const plists = app.flatMap(config => /\bINFOPLIST_FILE = "?([^";]+)/.exec(config)?.[1] ?? []);
  return { text: result, id, plists: [...new Set(plists.map(path => path.replace(/^\$[({](SRCROOT|PROJECT_DIR)[)}]\//, '')))] };
}

function connectPlist(text: string): string {
  if (PLIST_NAME.test(text)) return text.replace(PLIST_NAME, '$1$$(BRAND_DISPLAY_NAME)$2');
  const added = text.replace(/<dict>(\r?\n)/, '<dict>$1\t<key>CFBundleDisplayName</key>$1\t<string>$$(BRAND_DISPLAY_NAME)</string>$1');
  if (added === text) throw new Manual('needs CFBundleDisplayName set to $(BRAND_DISPLAY_NAME)');
  return added;
}

/**
 * Makes the native projects read the generated brand files. Files already
 * connected are left alone, and so is a platform set up in a way this cannot
 * safely change; `manual` then says what to do.
 */
export function connectNative(project: Project, options: { dryRun?: boolean } = {}): Connection {
  const { androidDir, iosDir } = project.settings;
  const at = (...parts: string[]) => posix.join(...parts.map(part => part.replaceAll('\\', '/')));
  const has = (path: string) => existsSync(join(project.root, path));
  const read = (path: string) => readFileSync(join(project.root, path), 'utf8');
  const list = (path: string) => (has(path) ? readdirSync(join(project.root, path)).sort() : []);
  const changes = new Map<string, string>();
  const manual: string[] = [];
  const replacedIds: string[] = [];
  const attempt = (path: string, change: () => void) => {
    try {
      change();
    } catch (error) {
      if (!(error instanceof Manual)) throw error;
      manual.push(`${path} ${error.message}`);
    }
  };

  for (const name of ['build.gradle', 'build.gradle.kts']) {
    const path = at(androidDir, 'app', name);
    if (!has(path)) continue;
    attempt(path, () => {
      const result = connectGradle(read(path), name.endsWith('.kts'));
      if (!result) return;
      changes.set(path, result.text);
      if (!project.brands.some(brand => brand.androidApplicationId === result.id)) replacedIds.push(result.id);
    });
  }

  const resources = at(androidDir, 'app/src/main/res');
  for (const folder of list(resources).filter(name => /^values(-|$)/.test(name))) {
    for (const file of list(at(resources, folder)).filter(name => name.endsWith('.xml') && name !== 'brand.xml')) {
      const path = at(resources, folder, file);
      const text = read(path);
      const result = removeAppName(text);
      if (result !== text) changes.set(path, result);
    }
  }
  const manifest = at(androidDir, 'app/src/main/AndroidManifest.xml');
  const label = has(manifest) ? /<application\b[^>]*\bandroid:label="([^"]*)"/.exec(read(manifest))?.[1] : undefined;
  if (label !== undefined && label !== '@string/app_name') {
    manual.push(`${manifest} has android:label="${label}"; use "@string/app_name" to show the brand's name`);
  }

  const projects = list(iosDir).filter(name => name.endsWith('.xcodeproj') && has(at(iosDir, name, 'project.pbxproj')));
  if (projects.length > 1) manual.push(`${iosDir} has ${projects.length} Xcode projects; connect the app's one by hand`);
  else if (projects.length) {
    const path = at(iosDir, projects[0]!, 'project.pbxproj');
    attempt(path, () => {
      const result = connectXcode(read(path));
      if (!result) return;
      // All or nothing: a plist that cannot be connected stops the project change too.
      const plists = result.plists.map(plist => at(iosDir, plist)).filter(has).map(plist => [plist, connectPlist(read(plist))] as const);
      changes.set(path, result.text);
      for (const [plist, text] of plists) changes.set(plist, text);
      if (!project.brands.some(brand => brand.iosBundleId === result.id)) replacedIds.push(result.id);
    });
  }

  if (!options.dryRun) for (const [path, text] of changes) writeFileSync(join(project.root, path), text);
  return { connected: [...changes.keys()], manual, replacedIds: [...new Set(replacedIds)] };
}
