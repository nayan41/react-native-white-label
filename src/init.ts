import { ANDROID_ID, BRAND_ID, IOS_ID, displayNameProblem } from './load.js';

export interface NewBrand {
  /** Folder name, and what you type in commands. */
  id: string;
  displayName: string;
  androidApplicationId: string;
  iosBundleId: string;
}

/** A valid folder name and app ids for an app name, to accept or replace. */
export function suggestBrand(displayName: string): NewBrand {
  const words = displayName
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .match(/[a-z0-9]+/g) ?? ['brand'];
  const segment = words.join('').replace(/^(?=\d)/, 'app');
  const appId = `com.example.${segment}`;
  return { id: words.join('-'), displayName, androidApplicationId: appId, iosBundleId: appId };
}

/** What is wrong with one field of a new brand, or null. */
function fieldProblem(field: keyof NewBrand, value: string, others: NewBrand[]): string | null {
  if (field === 'displayName') return displayNameProblem(value);
  if (field === 'id') {
    if (!BRAND_ID.test(value)) return 'must be lowercase letters, digits, "-" or "_"';
  } else if (!(field === 'iosBundleId' ? IOS_ID : ANDROID_ID).test(value)) {
    return 'must look like com.example.app';
  }
  const taken = others.some(other => other[field].toLowerCase() === value.toLowerCase());
  return taken ? 'is already used by another brand' : null;
}

export function newBrandProblems(brands: NewBrand[], existing: NewBrand[]): string[] {
  const fields = ['displayName', 'id', 'androidApplicationId', 'iosBundleId'] as const;
  return brands.flatMap((brand, index) =>
    fields.flatMap(field => {
      const problem = fieldProblem(field, brand[field], [...existing, ...brands.slice(0, index)]);
      return problem ? [`${brand.displayName}: ${field} "${brand[field]}" ${problem}`] : [];
    }),
  );
}

/** Asks for each brand. Returns null when the answer to the final question is no. */
export async function askBrands(
  ask: (question: string) => Promise<string>,
  say: (line: string) => void,
  existing: NewBrand[] = [],
): Promise<NewBrand[] | null> {
  const brands: NewBrand[] = [];
  const askField = async (field: keyof NewBrand, label: string, suggestion: string): Promise<string> => {
    for (;;) {
      const value = (await ask(`  ${label} (${suggestion}): `)).trim() || suggestion;
      const problem = fieldProblem(field, value, [...existing, ...brands]);
      if (!problem) return value;
      say(`  "${value}" ${problem}`);
    }
  };

  for (;;) {
    const displayName = (await ask(brands.length ? 'Another app name (press Enter to finish): ' : 'App name: ')).trim();
    if (!displayName) {
      if (brands.length) break;
      say('  Enter at least one brand.');
      continue;
    }
    const problem = fieldProblem('displayName', displayName, brands);
    if (problem) {
      say(`  "${displayName}" ${problem}`);
      continue;
    }
    const suggested = suggestBrand(displayName);
    const id = await askField('id', 'Folder name', suggested.id);
    const androidApplicationId = await askField('androidApplicationId', 'Android application ID', suggested.androidApplicationId);
    const iosBundleId = await askField('iosBundleId', 'iOS bundle ID', androidApplicationId.replaceAll('_', '-'));
    brands.push({ id, displayName, androidApplicationId, iosBundleId });
  }

  const answer = (await ask(`Create ${brands.map(brand => brand.id).join(', ')}? (Y/n): `)).trim().toLowerCase();
  return answer === '' || answer === 'y' || answer === 'yes' ? brands : null;
}
