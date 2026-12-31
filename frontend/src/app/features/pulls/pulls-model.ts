import { AddressChange } from '../../core/address';
import {
  State,
  edgePhrase,
  findingState,
  findingWords,
  pullOpen,
  pullState,
  pullWords,
} from '../../core/look';
import { FindingOfPull, Pull, PullRole } from '../../core/models';
import { PageWindow, query, slice } from '../../core/paging';

export interface FindingLabel {
  /** `F119` */
  id: string;
  state: State;
  words: string;
}

export interface RoleGroup {
  phrase: string;
  findings: FindingLabel[];
}

/** A pull request made ready for the table. */
export interface PullRow {
  number: number;
  title: string;
  author: string;
  state: State;
  words: string;
  /** Open review threads that somebody has to answer. */
  threads: number;
  /** When a maintainer last wrote. */
  wroteAt: string | null;
  /** It was read from GitHub. If not, what is empty is not known, which is not the same as none. */
  known: boolean;
  links: RoleGroup[];
  files: string[];
}

export const NO_TITLE = 'Its title is not known yet';

const ROLES: readonly { role: PullRole; phrase: string }[] = [
  { role: 'fixes', phrase: edgePhrase('fixes', 'out') },
  { role: 'waits_for', phrase: edgePhrase('waits_for', 'in') },
  { role: 'related', phrase: edgePhrase('related_pr', 'in') },
];

/** The findings of a pull request by what it is to them. */
export function linksOf(findings: readonly FindingOfPull[]): RoleGroup[] {
  return ROLES.map(({ role, phrase }) => ({
    phrase,
    findings: findings
      .filter((finding) => finding.role === role)
      .sort((a, b) => a.id - b.id)
      .map(({ id, status }) => ({
        id: `F${id}`,
        state: findingState(status),
        words: findingWords(status),
      })),
  })).filter((group) => group.findings.length > 0);
}

export function rowOf(pull: Pull): PullRow {
  const known = !!pull.synced_at;
  return {
    number: pull.number,
    title: pull.title || (known ? '' : NO_TITLE),
    author: pull.author,
    state: pullState(pull),
    words: pullWords(pull),
    threads: pullOpen(pull) ? pull.unresolved : 0,
    wroteAt: pull.maintainer_at,
    known,
    links: linksOf(pull.findings ?? []),
    files: pull.files ?? [],
  };
}

// ─────────────────────────── the states ───────────────────────────

/** The states to choose from. `open` has the drafts in it, `closed` what is on main as well. */
export const STATE_CHOICES = ['open', 'draft', 'landed', 'closed', 'unsynced'] as const;
export type StateChoice = (typeof STATE_CHOICES)[number];
export const STATE_NAME: Record<StateChoice, string> = {
  open: 'Open and draft',
  draft: 'Draft',
  landed: 'On main',
  closed: 'Closed',
  unsynced: 'Never synced',
};
const ALL = 'all';

/** The states named in the address: the open ones if it names none, every state for `all`. */
export function statesFrom(text: string | undefined): StateChoice[] {
  const named = (text ?? '').toLowerCase().split(',');
  if (named.includes(ALL)) return [];
  const known = STATE_CHOICES.filter((state) => named.includes(state));
  return known.length ? known : ['open'];
}

export function statesToText(states: readonly string[]): string | null {
  const known = STATE_CHOICES.filter((state) => states.includes(state));
  if (!known.length) return ALL;
  return known.join(',') === 'open' ? null : known.join(',');
}

// ─────────────────────────── the order ───────────────────────────

/** What the table has a column for; the tracker can also sort by the time of the last sync. */
export const SORT_KEYS = ['number', 'title', 'author', 'state', 'wrote'] as const;
export type SortKey = (typeof SORT_KEYS)[number];
export type SortDir = 'asc' | 'desc';

export interface Order {
  key: SortKey;
  dir: SortDir;
}

/** The direction of each unless the other one is asked for, as `PULL_SORTS` of the tracker. */
const USUAL_DIR: Record<SortKey, SortDir> = {
  number: 'desc',
  title: 'asc',
  author: 'asc',
  state: 'asc',
  wrote: 'desc',
};

const ORDER_WORDS: Record<SortKey, Record<SortDir, string>> = {
  number: { desc: 'Newest first', asc: 'Oldest first' },
  title: { asc: 'Title, A to Z', desc: 'Title, Z to A' },
  author: { asc: 'Author, A to Z', desc: 'Author, Z to A' },
  state: { asc: 'Open before closed', desc: 'Closed before open' },
  wrote: { desc: 'Maintainer wrote last', asc: 'Maintainer wrote longest ago' },
};

export function orderFrom(sort: string | undefined, dir: string | undefined): Order {
  const key = SORT_KEYS.find((k) => k === sort) ?? 'number';
  return { key, dir: dir === 'asc' || dir === 'desc' ? dir : USUAL_DIR[key] };
}

/** For the address and for the tracker alike: what is usual is left out. */
export function orderToAddress({ key, dir }: Order): { sort: string | null; dir: string | null } {
  return { sort: key === 'number' ? null : key, dir: dir === USUAL_DIR[key] ? null : dir };
}

export function orderId({ key, dir }: Order): string {
  return `${key} ${dir}`;
}

export function orderWords({ key, dir }: Order): string {
  return ORDER_WORDS[key][dir];
}

/** Every order, for a window too narrow for the headers of all columns. */
export const ORDERS: readonly Order[] = SORT_KEYS.flatMap((key): Order[] => {
  const usual = USUAL_DIR[key];
  return [
    { key, dir: usual },
    { key, dir: usual === 'asc' ? 'desc' : 'asc' },
  ];
});

// ─────────────────────────── the requests ───────────────────────────

export interface Asked {
  q: string | undefined;
  states: readonly StateChoice[];
  /** Only the pull requests of findings. */
  linked: boolean;
  order: Order;
  page: PageWindow;
}

export function listRequest(asked: Asked) {
  return {
    url: '/api/pulls',
    params: query({
      q: asked.q?.trim(),
      state: asked.states,
      linked: asked.linked || null,
      ...orderToAddress(asked.order),
      ...slice(asked.page),
    }),
  };
}

/** Every pull request that a finding is linked to, for the time of the last sync and for names. */
export const LINKED_REQUEST = { url: '/api/pulls', params: { linked: true } };

// ─────────────────────────── by the files they change ───────────────────────────

/**
 * The files and folders named in a text, apart by spaces or commas. A place copied from a
 * finding (`crates\scx-num\src\error.rs:42-60`) names its file.
 */
export function pathsFrom(text: string | readonly string[] | undefined): string[] {
  const names = [text ?? []]
    .flat()
    .flatMap((part) => part.split(/[\s,]+/))
    .map((name) => name.replaceAll('\\', '/').replace(/:\d[\d:-]*$/, ''))
    .filter((name) => name !== '');
  return [...new Set(names)];
}

/**
 * The same as the tracker wants it: a folder ends in `/` there. A name that does not look like
 * a file (`crates/scx-num`) is asked for as both, so that a forgotten `/` does not hide anything.
 */
export function clashRequest(paths: readonly string[]) {
  const path = paths.flatMap((name) =>
    name.endsWith('/') || /[^/]\.[^/]+$/.test(name) ? [name] : [name, `${name}/`],
  );
  return { url: '/api/pulls/clashes', params: { path } };
}

/** The answer about files says nothing of findings: those come from the list of linked ones. */
export function withFindings(pulls: readonly Pull[], linked: readonly Pull[]): Pull[] {
  const known = new Map(linked.map((pull) => [pull.number, pull.findings]));
  return pulls.map((pull) => ({ ...pull, findings: pull.findings ?? known.get(pull.number) }));
}

// ─────────────────────────── the last sync with GitHub ───────────────────────────

export interface Sync {
  last: string | null;
  /** How many were never read from GitHub. */
  never: number;
}

export function syncOf(linked: readonly Pull[]): Sync {
  let last: string | null = null;
  for (const { synced_at } of linked) {
    if (synced_at && (!last || synced_at > last)) last = synced_at;
  }
  return { last, never: linked.filter((pull) => !pull.synced_at).length };
}

/** The list that has exactly the pull requests counted in `never`. */
export const NEVER_SYNCED: AddressChange = { state: 'unsynced', linked: 1 };
