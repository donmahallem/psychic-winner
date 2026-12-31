import { findingNumber } from '../../core/ids';
import { edgePhrase } from '../../core/look';
import { RELATION_KINDS, Relation, RelationKind } from '../../core/models';

/** The tracker keeps this many characters of a note and cuts off the rest. */
export const NOTE_LENGTH = 255;

export interface Draft {
  /** The number of a finding. */
  from: number | null;
  to: number | null;
  kind: RelationKind;
  note: string;
}

export interface NewRelation {
  from_id: number;
  to_id: number;
  kind: RelationKind;
  reason: string;
}

export function kindFrom(address: string | undefined): RelationKind | null {
  return RELATION_KINDS.find((kind) => kind === address) ?? null;
}

/** "F160 depends on F102" */
export function sentence(from: number, kind: RelationKind, to: number): string {
  return `F${from} ${edgePhrase(kind, 'out').toLowerCase()} F${to}`;
}

/** What a kind means, said of the two findings, so that it is not entered the wrong way round. */
export function meaning(kind: RelationKind, from: number | null, to: number | null): string {
  const a = from === null ? 'the first finding' : `F${from}`;
  const b = to === null ? 'the second finding' : `F${to}`;
  const text: Record<RelationKind, string> = {
    depends_on: `${a} cannot start before ${b} is finished.`,
    found_during: `${a} came up while somebody worked on ${b}.`,
    overlaps: `${a} and ${b} are about some of the same code. Both ways round say the same.`,
    folded_into: `${a} is now a part of ${b} and goes on there.`,
    supersedes: `${a} takes the place of ${b}.`,
    related: `${a} and ${b} are worth reading together. Neither waits for the other.`,
  };
  return text[kind].charAt(0).toUpperCase() + text[kind].slice(1);
}

/** What still keeps a relation from being added, or nothing. */
export function missing(draft: Draft): string {
  if (draft.from === null && draft.to === null) return 'Pick the two findings first.';
  if (draft.from === null) return 'Pick the first finding.';
  if (draft.to === null) return 'Pick the second finding.';
  if (draft.from === draft.to) return 'A finding has no relation to itself. Pick another one.';
  return '';
}

/** What to send to `POST /api/relations`, or `null` while something is missing. */
export function toSend(draft: Draft): NewRelation | null {
  if (draft.from === null || draft.to === null || missing(draft)) return null;
  return {
    from_id: draft.from,
    to_id: draft.to,
    kind: draft.kind,
    reason: draft.note.trim().slice(0, NOTE_LENGTH),
  };
}

/** The same relation in the list: adding it again only changes its note. */
export function already(rows: readonly Relation[], draft: Draft): Relation | null {
  return (
    rows.find(
      (row) => row.from_id === draft.from && row.to_id === draft.to && row.kind === draft.kind,
    ) ?? null
  );
}

/** The rows of a kind that name a finding, or have a word. */
export function pick(rows: readonly Relation[], kind: RelationKind | null, q = ''): Relation[] {
  const number = findingNumber(q);
  const word = q.trim().toLowerCase();
  return rows.filter((row) => {
    if (kind && row.kind !== kind) return false;
    if (number !== null) return row.from_id === number || row.to_id === number;
    return [row.from_title, row.to_title, row.reason].some((text) =>
      text.toLowerCase().includes(word),
    );
  });
}

/** What the list can be sorted by. The names are those of the columns, and stand in the address. */
export type SortKey = 'entered' | 'from' | 'kind' | 'to';

export interface Order {
  sort: SortKey;
  dir: 'asc' | 'desc';
}

/** The way round that is wanted first: the newest, the lowest number, the first letter. */
export const USUAL_DIR: Record<SortKey, 'asc' | 'desc'> = {
  entered: 'desc',
  from: 'asc',
  kind: 'asc',
  to: 'asc',
};

/** Every order in words, to choose from where the table has no headings to press. */
export const ORDERS: readonly (Order & { words: string })[] = [
  { sort: 'entered', dir: 'desc', words: 'Newest first' },
  { sort: 'entered', dir: 'asc', words: 'Oldest first' },
  { sort: 'from', dir: 'asc', words: 'First finding, lowest number' },
  { sort: 'from', dir: 'desc', words: 'First finding, highest number' },
  { sort: 'kind', dir: 'asc', words: 'Relation, A to Z' },
  { sort: 'kind', dir: 'desc', words: 'Relation, Z to A' },
  { sort: 'to', dir: 'asc', words: 'Second finding, lowest number' },
  { sort: 'to', dir: 'desc', words: 'Second finding, highest number' },
];

/** The order that the address names, `?sort=kind&dir=desc`; without one the newest come first. */
export function orderFrom(sort: string | undefined, dir: string | undefined): Order {
  const key = ORDERS.find((order) => order.sort === sort)?.sort ?? 'entered';
  return { sort: key, dir: dir === 'asc' || dir === 'desc' ? dir : USUAL_DIR[key] };
}

/** The same for the address: what is usual is left out (`null`). */
export function orderToAddress({ sort, dir }: Order): { sort: string | null; dir: string | null } {
  return {
    sort: sort === 'entered' ? null : sort,
    dir: dir === USUAL_DIR[sort] ? null : dir,
  };
}

const COMPARE: Record<SortKey, (a: Relation, b: Relation) => number> = {
  // The times are written alike, so that their text sorts as they do
  entered: (a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0),
  from: (a, b) => a.from_id - b.from_id,
  kind: (a, b) => edgePhrase(a.kind, 'out').localeCompare(edgePhrase(b.kind, 'out')),
  to: (a, b) => a.to_id - b.to_id,
};

/**
 * The rows in an order. Of those that are alike in it, the one entered last comes first; with the
 * oldest first, those of the same second stand in the order they were entered, too.
 */
export function inOrder(rows: readonly Relation[], { sort, dir }: Order): Relation[] {
  const way = dir === 'asc' ? 1 : -1;
  const compare = COMPARE[sort];
  const byId = sort === 'entered' ? way : -1;
  return [...rows].sort((a, b) => way * compare(a, b) || byId * (a.id - b.id));
}

export function countKinds(rows: readonly Relation[]): Record<RelationKind, number> {
  const counts = Object.fromEntries(RELATION_KINDS.map((kind) => [kind, 0])) as Record<
    RelationKind,
    number
  >;
  for (const row of rows) counts[row.kind] = (counts[row.kind] ?? 0) + 1;
  return counts;
}
