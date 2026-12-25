#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import {
  applyBrand, BrandError, checkBrand, connectNative, currentBrand, existingBrands, initBrands, loadProject,
  findBrand, validateBrands,
} from './index.js';
import { askBrands, suggestBrand, type NewBrand } from './init.js';

const HELP = `Usage: react-native-white-label <command> [options]

Commands:
  init [name...]  Create brands, or add more later. Asks for them unless you name them
  list            List brands and mark the current one
  validate        Check every brand, and compare them with each other
  apply <brand>   Switch the project to a brand. The first time, also connects Android and iOS
  check <brand>   Exit 1 unless every file matches the brand (for CI)

Options:
  --cwd <dir>     React Native project folder (default: current folder)
  --dry-run       With apply: show what would change, write nothing
  -h, --help      Show this help
  -v, --version   Show the version`;

class UsageError extends Error {}

function brandProblems(cwd: string): string[] {
  try {
    loadProject(cwd);
    return [];
  } catch (error) {
    if (error instanceof BrandError) return error.problems;
    throw error;
  }
}

/** Asks in the terminal. Ctrl+C or Ctrl+D cancels, like answering no. */
async function promptBrands(existing: NewBrand[]): Promise<NewBrand[] | null> {
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  const closed = new AbortController();
  terminal.on('close', () => closed.abort());
  try {
    if (existing.length) console.log(`Adding to: ${existing.map(brand => brand.id).join(', ')}`);
    console.log('Press Enter to accept the value in brackets.\n');
    return await askBrands(question => terminal.question(question, { signal: closed.signal }), console.log, existing);
  } catch (error) {
    if (!closed.signal.aborted) throw error;
    console.log();
    return null;
  } finally {
    terminal.close();
  }
}

async function run(argv: string[]): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        cwd: { type: 'string', default: process.cwd() },
        'dry-run': { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h' },
        version: { type: 'boolean', short: 'v' },
      },
    });
  } catch (error) {
    throw new UsageError((error as Error).message);
  }
  const { values, positionals } = parsed;
  if (values.version) {
    console.log(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version);
    return 0;
  }
  const [command, id, ...extra] = positionals;
  if (values.help || !command) {
    console.log(HELP);
    return values.help ? 0 : 2;
  }
  const takesBrand = command === 'apply' || command === 'check';
  if (command !== 'init' && (extra.length || (id !== undefined && !takesBrand))) throw new UsageError('too many arguments');
  if (values['dry-run'] && command !== 'apply') throw new UsageError('--dry-run only works with apply');
  const brandId = () => {
    if (id === undefined) throw new UsageError(`${command} needs a brand name`);
    return id;
  };

  switch (command) {
    case 'init': {
      const names = positionals.slice(1);
      if (!names.length && !process.stdin.isTTY) throw new UsageError('init needs brand names here: init "Brand One" "Brand Two"');
      const brands = names.length ? names.map(suggestBrand) : await promptBrands(existingBrands(values.cwd));
      if (!brands) {
        console.log('Nothing created');
        return 1;
      }
      for (const path of initBrands(values.cwd, brands)) console.log(`created ${path}`);
      for (const problem of brandProblems(values.cwd)) console.warn(`to do: ${problem}`);
      return 0;
    }
    case 'list': {
      const project = loadProject(values.cwd);
      const current = currentBrand(project);
      for (const brand of project.brands) console.log(`${brand.id === current ? '*' : ' '} ${brand.id}  ${brand.displayName}`);
      return 0;
    }
    case 'validate': {
      const project = loadProject(values.cwd);
      validateBrands(project);
      const { brands } = project;
      console.log(`${brands.length} brand${brands.length === 1 ? '' : 's'} OK`);
      const { connected, manual } = connectNative(project, { dryRun: true });
      if (connected.length) console.log(`apply will also connect ${connected.join(', ')}`);
      for (const problem of manual) console.warn(`warning: ${problem}`);
      return 0;
    }
    case 'apply': {
      const target = brandId();
      const project = loadProject(values.cwd);
      const dryRun = values['dry-run'];
      const changed = applyBrand(project, target, { dryRun });
      const { connected, manual, replacedIds } = connectNative(project, { dryRun });
      for (const path of changed) console.log(`${dryRun ? 'would write' : 'wrote'} ${path}`);
      for (const path of connected) console.log(`${dryRun ? 'would connect' : 'connected'} ${path}`);
      if (!dryRun) console.log(changed.length ? `Now on ${target}` : `Already on ${target}`);
      for (const problem of manual) console.warn(`warning: ${problem}`);
      for (const id of replacedIds) {
        console.warn(`warning: no brand uses ${id}, the id this app had; run init to keep that app as a brand`);
      }
      const { androidApplicationId } = findBrand(project, target);
      const firebase = `${project.settings.androidDir}/app/google-services.json`;
      const file = join(project.root, firebase);
      if (existsSync(file) && !readFileSync(file, 'utf8').includes(`"${androidApplicationId}"`)) {
        console.warn(`warning: ${firebase} has no ${androidApplicationId}, so Android will not build; add one for each brand in ${project.settings.brandsDir}/<brand>/files/${firebase}`);
      }
      return 0;
    }
    case 'check': {
      const target = brandId();
      const differences = checkBrand(loadProject(values.cwd), target);
      if (!differences.length) {
        console.log(`Project matches ${target}`);
        return 0;
      }
      console.error(`Project does not match ${target}:`);
      for (const { path, reason } of differences) console.error(`  ${reason}  ${path}`);
      return 1;
    }
    default:
      throw new UsageError(`unknown command "${command}"`);
  }
}

try {
  process.exitCode = await run(process.argv.slice(2));
} catch (error) {
  if (error instanceof UsageError) {
    console.error(`${error.message}\n\n${HELP}`);
    process.exitCode = 2;
  } else {
    const problems = error instanceof BrandError ? error.problems : [(error as Error).message];
    for (const problem of problems) console.error(`error: ${problem}`);
    process.exitCode = 1;
  }
}
