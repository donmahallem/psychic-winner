/** What an old address may name besides a finding. Each is a page of the same name. */
const PAGES: readonly string[] = [
  'findings',
  'attention',
  'leads',
  'bundles',
  'overlaps',
  'relations',
];

/**
 * Where an old address leads to, as bookmarks and notes still have it, read from its fragment:
 * `13` or `F13` (`/#13`) and an old name like `bugs-0013` to that finding, the name of a page
 * (`/#attention`) to that page. `null` for anything else.
 */
export function routeOfFragment(fragment: string): string | null {
  if (PAGES.includes(fragment)) return `/${fragment}`;
  const number = /^F?0*([1-9]\d*)$/i.exec(fragment)?.[1];
  if (number) return `/findings/${number}`;
  // At least two letters: `L-5` is a lead
  return /^[a-z]{2,}(?:-[a-z]+)*-\d+$/i.test(fragment) ? `/findings/${fragment}` : null;
}
