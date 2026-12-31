import { AddressChange } from '../../../core/address';
import {
  FINDING_STATUSES,
  FindingStatus,
  SEVERITIES,
  Severity,
  Stats,
  UNFINISHED,
} from '../../../core/models';
import { PageWindow, pageFrom, pageToAddress, query, slice } from '../../../core/paging';

export type SortKey = 'heat' | 'updated' | 'severity' | 'id' | 'status' | 'title' | 'files';
export type SortDir = 'asc' | 'desc';

/** The direction that each order has unless the other one is asked for, as in the tracker. */
export const USUAL_DIR: Readonly<Record<SortKey, SortDir>> = {
  heat: 'desc',
  updated: 'desc',
  severity: 'desc',
  id: 'asc',
  status: 'asc',
  title: 'asc',
  files: 'desc',
};
export const SORT_KEYS = Object.keys(USUAL_DIR) as SortKey[];

const ORDER_WORDS: Readonly<Record<SortKey, Record<SortDir, string>>> = {
  heat: { desc: 'hottest first', asc: 'coldest first' },
  updated: { desc: 'last changed first', asc: 'longest unchanged first' },
  severity: { desc: 'most severe first', asc: 'least severe first' },
  id: { asc: 'lowest number first', desc: 'highest number first' },
  status: { asc: 'by state', desc: 'by state, backwards' },
  title: { asc: 'by title, A to Z', desc: 'by title, Z to A' },
  files: { desc: 'most files first', asc: 'fewest files first' },
};

/** Everything that is chosen on the page. The address holds it, see `viewFrom`. */
export interface View {
  q: string;
  /** Empty for any state, as the other lists are empty for "any". */
  statuses: readonly FindingStatus[];
  severities: readonly Severity[];
  tags: readonly string[];
  crates: readonly string[];
  /** Only what waits for no other finding and no pull request. */
  unblocked: boolean;
  /** Only findings with files that changed since they were checked. */
  stale: boolean;
  sort: SortKey;
  dir: SortDir;
  window: PageWindow;
}

/** The query parameters of the page, as they come: anything may stand in an address. */
export type Address = Partial<
  Record<
    | 'q'
    | 'status'
    | 'severity'
    | 'tag'
    | 'crate'
    | 'unblocked'
    | 'stale'
    | 'sort'
    | 'dir'
    | 'page'
    | 'size',
    unknown
  >
>;

function listFrom(value: unknown): string[] {
  const parts = String(value ?? '')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  return [...new Set(parts)];
}

/** Those of `known` that are named, in the order of `known`. */
function knownFrom<T extends string>(known: readonly T[], value: unknown): T[] {
  const named = new Set(listFrom(value));
  return known.filter((item) => named.has(item));
}

function statusesFrom(value: unknown): readonly FindingStatus[] {
  if (value === 'all') return [];
  const named = knownFrom(FINDING_STATUSES, value);
  return named.length ? named : UNFINISHED;
}

export function viewFrom(address: Address): View {
  const sort = SORT_KEYS.find((key) => key === address.sort) ?? 'heat';
  return {
    q: String(address.q ?? '').trim(),
    statuses: statusesFrom(address.status),
    severities: knownFrom(SEVERITIES, address.severity),
    tags: listFrom(address.tag),
    crates: listFrom(address.crate),
    unblocked: address.unblocked === '1',
    stale: address.stale === '1',
    sort,
    dir: address.dir === 'asc' || address.dir === 'desc' ? address.dir : USUAL_DIR[sort],
    window: pageFrom(address.page, address.size),
  };
}

/** The page as it is opened without anything in the address. */
export const AT_FIRST: View = viewFrom({});

/** All parameters of the address, `null` for what is as usual, so that it is left out. */
export function addressOf(view: View): Record<keyof Address, string | number | null> {
  const statuses = knownFrom(FINDING_STATUSES, view.statuses.join(','));
  const status = statuses.length ? statuses.join(',') : 'all';
  return {
    q: view.q || null,
    status: status === UNFINISHED.join(',') ? null : status,
    severity: view.severities.join(',') || null,
    tag: view.tags.join(',') || null,
    crate: view.crates.join(',') || null,
    unblocked: view.unblocked ? 1 : null,
    stale: view.stale ? 1 : null,
    sort: view.sort === 'heat' ? null : view.sort,
    dir: view.dir === USUAL_DIR[view.sort] ? null : view.dir,
    ...pageToAddress(view.window),
  };
}

/** The view after a change. With another choice or order it starts again at the first page. */
export function changed(view: View, change: Partial<View>): View {
  const next = { ...view, ...change };
  const address = JSON.stringify(addressOf({ ...next, window: view.window }));
  if (address === JSON.stringify(addressOf(view))) return next;
  return { ...next, window: { ...next.window, index: 0 } };
}

/** What a change of the view changes in the address, and nothing besides. */
export function addressChange(view: View, change: Partial<View>): AddressChange {
  const before = addressOf(view);
  const after = Object.entries(addressOf(changed(view, change)));
  return Object.fromEntries(after.filter(([key, value]) => value !== before[key as keyof Address]));
}

/** The parameters of `GET /api/findings`. */
export function requestOf(view: View): Record<string, string | number | boolean> {
  return query({
    q: view.q,
    // Always named: without them, `unblocked` would leave out more than what waits.
    status: view.statuses.length ? view.statuses : FINDING_STATUSES,
    severity: view.severities,
    tag: view.tags,
    crate: view.crates,
    unblocked: view.unblocked || null,
    stale_only: view.stale || null,
    sort: view.sort,
    dir: view.dir,
    ...slice(view.window),
  });
}

export interface Order {
  key: string;
  sort: SortKey;
  dir: SortDir;
  words: string;
}

export function orderKey(order: { sort: SortKey; dir: SortDir }): string {
  return `${order.sort} ${order.dir}`;
}

export function orderWords(order: { sort: SortKey; dir: SortDir }): string {
  return ORDER_WORDS[order.sort][order.dir];
}

/** Every order there is, for where the table has no headers to click on. */
export const ORDERS: readonly Order[] = SORT_KEYS.flatMap((sort) => {
  const usual = USUAL_DIR[sort];
  const dirs: SortDir[] = [usual, usual === 'asc' ? 'desc' : 'asc'];
  return dirs.map((dir) => ({
    key: orderKey({ sort, dir }),
    sort,
    dir,
    words: orderWords({ sort, dir }),
  }));
});

/** Which of the two usual choices of states is on, if any. */
export function presetOf(view: View): 'unfinished' | 'all' | null {
  if (!view.statuses.length || view.statuses.length === FINDING_STATUSES.length) return 'all';
  return addressOf(view)['status'] === null ? 'unfinished' : null;
}

/** One choice that narrows the list, and the change that takes it back. */
export interface Loosening {
  words: string;
  change: Partial<View>;
}

export function looseningsOf(view: View): Loosening[] {
  const out: Loosening[] = [];
  if (view.q) out.push({ words: `Drop the search for “${view.q}”`, change: { q: '' } });
  if (view.severities.length) out.push({ words: 'Any severity', change: { severities: [] } });
  if (view.tags.length) out.push({ words: 'Any tag', change: { tags: [] } });
  if (view.crates.length) out.push({ words: 'Any crate', change: { crates: [] } });
  if (view.unblocked) {
    out.push({ words: 'Also what waits for something', change: { unblocked: false } });
  }
  if (view.stale) out.push({ words: 'Also with unchanged files', change: { stale: false } });
  if (presetOf(view) !== 'all') out.push({ words: 'Any state', change: { statuses: [] } });
  return out;
}

/**
 * What the list shows, in a sentence: "51 to 100 of 152 findings, hottest first". It always says
 * "of … findings", however few there are: `e2e/check.cjs` reads the number there.
 */
export function rangeWords(
  shown: number,
  total: number,
  window: PageWindow,
  order: { sort: SortKey; dir: SortDir },
): string {
  const all = `of ${total} ${total === 1 ? 'finding' : 'findings'}`;
  if (!total) return `0 ${all}`;
  if (!shown) return `None ${all} on this page`;
  if (total === 1) return `1 ${all}`;
  const from = window.index * window.size + 1;
  return `${from} to ${from + shown - 1} ${all}, ${orderWords(order)}`;
}

export interface Option {
  value: string;
  /** How many findings have it, where the tracker says so. */
  count: number | null;
}

/** What a filter offers: the counted values in their order, then others that are in use. */
export function optionsOf(
  counted: readonly (readonly [string, number])[],
  others: Iterable<string>,
): Option[] {
  const known = new Set(counted.map(([value]) => value));
  const rest = [...new Set(others)].filter((value) => !known.has(value)).sort();
  return [
    ...counted.map(([value, count]) => ({ value, count })),
    ...rest.map((value) => ({ value, count: null })),
  ];
}

/**
 * Every crate with its unfinished findings. One without any is offered too: under "All findings"
 * it has some.
 */
export function crateOptions(all: Stats['crates_all'], chosen: readonly string[]): Option[] {
  return optionsOf(
    all.map(({ name, active }) => [name, active] as const),
    chosen,
  );
}
