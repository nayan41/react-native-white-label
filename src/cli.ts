#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { applyBrand, BrandError, checkBrand, currentBrand, initBrands, loadProject, setupWarnings } from './index.js';
import { renderBrand } from './render.js';

const HELP = `Usage: react-native-white-label <command> [options]

Commands:
  init            Create a starter brands/ folder
  list            List brands and mark the current one
  validate        Check every brand, and compare them with each other
  apply <brand>   Switch the project to a brand
  check <brand>   Exit 1 unless every file matches the brand (for CI)

Options:
  --cwd <dir>     React Native project folder (default: current folder)
  --dry-run       With apply: show what would change, write nothing
  -h, --help      Show this help
  -v, --version   Show the version`;

class UsageError extends Error {}

function run(argv: string[]): number {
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
  if (extra.length || (id !== undefined && !takesBrand)) throw new UsageError('too many arguments');
  if (values['dry-run'] && command !== 'apply') throw new UsageError('--dry-run only works with apply');
  const brandId = () => {
    if (id === undefined) throw new UsageError(`${command} needs a brand name`);
    return id;
  };

  switch (command) {
    case 'init':
      for (const path of initBrands(values.cwd)) console.log(`created ${path}`);
      return 0;
    case 'list': {
      const project = loadProject(values.cwd);
      const current = currentBrand(project);
      for (const brand of project.brands) console.log(`${brand.id === current ? '*' : ' '} ${brand.id}  ${brand.displayName}`);
      return 0;
    }
    case 'validate': {
      const project = loadProject(values.cwd);
      const { brands } = project;
      // Rendering finds brand files that would overwrite a generated one.
      for (const brand of brands) renderBrand(project, brand);
      console.log(`${brands.length} brand${brands.length === 1 ? '' : 's'} OK`);
      for (const warning of setupWarnings(values.cwd)) console.warn(`warning: ${warning}`);
      return 0;
    }
    case 'apply': {
      const target = brandId();
      const changed = applyBrand(loadProject(values.cwd), target, { dryRun: values['dry-run'] });
      for (const path of changed) console.log(`${values['dry-run'] ? 'would write' : 'wrote'} ${path}`);
      if (!values['dry-run']) console.log(changed.length ? `Now on ${target}` : `Already on ${target}`);
      for (const warning of setupWarnings(values.cwd)) console.warn(`warning: ${warning}`);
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
  process.exitCode = run(process.argv.slice(2));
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
