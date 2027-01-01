import { HttpErrorResponse } from '@angular/common/http';
import { Signal, effect, untracked } from '@angular/core';
import { AddressChange } from '../../core/address';
import { SYMBOL_PATH, symbolShape, symbolWords } from '../../core/look';
import { CodeChange, CodeCrate, CodeFile, CodeSymbol, SymbolKind } from '../../core/models';
import {
  changeWords,
  count,
  isHard,
  longName,
  scoreWords,
  similarMark,
  spanWords,
} from './code-model';

// The browser of the code page: from the crates to a crate, to a file, to a symbol of it.

// ─────────────────────────── where one is ───────────────────────────

export type Place = 'tree' | 'file' | 'crate' | 'crates';

/** What the address names. A symbol counts before a file, and a file before a crate. */
export function placeOf(at?: string, file?: string, crate?: string): Place {
  if (at) return 'tree';
  if (file) return 'file';
  return crate ? 'crate' : 'crates';
}

const NOWHERE: AddressChange = {
  at: null,
  file: null,
  crate: null,
  q: null,
  kind: null,
  sort: null,
  dir: null,
  alike: null,
  changed: null,
  show: null,
  change: null,
  page: null,
};

/**
 * The change of the address that leads to a symbol, a file or a crate, or without any to all
 * crates. What narrowed the list before does not come along; how a tree is shown stays, and so do
 * the commit and the one it is compared with.
 */
export function wayTo(
  place: { at: string } | { file: string } | { crate: string } | Record<string, never> = {},
): AddressChange {
  return { ...NOWHERE, ...place };
}

/** The way to what changed in a crate or a file since the commit compared with. */
export function wayToChanges(place: { file: string } | { crate: string }): AddressChange {
  return { ...wayTo(place), show: 'changes' };
}

/** Whether the tracker says that there is no such thing. */
export function isMissing(error: unknown): boolean {
  return error instanceof HttpErrorResponse && error.status === 404;
}

/** Runs when another index has taken the place of the one before. Call it where `inject` works. */
export function onNewIndex(id: Signal<number | null | undefined>, then: () => void): void {
  let before: number | null | undefined;
  effect(() => {
    const now = id();
    // Not known yet
    if (now === undefined) return;
    const isNew = before !== undefined && now !== null && now !== before;
    before = now;
    if (isNew) untracked(then);
  });
}

// ─────────────────────────── narrowing ───────────────────────────

/** Whether each word of a question stands somewhere in a text. */
export function fits(text: string, q: string): boolean {
  const low = text.toLowerCase();
  return q
    .toLowerCase()
    .split(/\s+/)
    .every((word) => low.includes(word));
}

/** "63 crates", or "3 of 63 crates" when the list is narrowed. */
export function amountWords(shown: number, all: number, one: string): string {
  const of = `${count(all)} ${all === 1 ? one : `${one}s`}`;
  return shown === all ? of : `${count(shown)} of ${of}`;
}

// ─────────────────────────── crates ───────────────────────────

export type CrateSort = 'name' | 'files' | 'lines' | 'symbols' | CodeChange;

export interface CrateOrder {
  sort: CrateSort;
  dir: 'asc' | 'desc';
}

/** The direction that a column starts with: names from A, sizes from the largest. */
export const USUAL_DIR: Record<CrateSort, 'asc' | 'desc'> = {
  name: 'asc',
  files: 'desc',
  lines: 'desc',
  symbols: 'desc',
  added: 'desc',
  changed: 'desc',
  removed: 'desc',
};

/** A number of a crate that its table can be sorted by. */
export function sizeOf(crate: CodeCrate, size: Exclude<CrateSort, 'name'>): number {
  switch (size) {
    case 'added':
    case 'changed':
    case 'removed':
      return crate.changes?.[size] ?? 0;
    default:
      return crate[size];
  }
}

/** The order that the address names, `?sort=lines&dir=asc`; without one it is by name. */
export function crateOrderFrom(sort: string | undefined, dir: string | undefined): CrateOrder {
  const key = Object.hasOwn(USUAL_DIR, sort ?? '') ? (sort as CrateSort) : 'name';
  return { sort: key, dir: dir === 'asc' || dir === 'desc' ? dir : USUAL_DIR[key] };
}

/** For the address: what is usual is left out. */
export function crateOrderToAddress({ sort, dir }: CrateOrder): AddressChange {
  return { sort: sort === 'name' ? null : sort, dir: dir === USUAL_DIR[sort] ? null : dir };
}

export function cratesInOrder(
  crates: readonly CodeCrate[],
  { sort, dir }: CrateOrder,
): CodeCrate[] {
  const way = dir === 'asc' ? 1 : -1;
  const byName = (a: CodeCrate, b: CodeCrate) => a.crate.localeCompare(b.crate);
  return [...crates].sort((a, b) =>
    sort === 'name'
      ? way * byName(a, b)
      : way * (sizeOf(a, sort) - sizeOf(b, sort)) || byName(a, b),
  );
}

/**
 * The crates that the search offers before the symbols, best first: the name itself, then names
 * that begin with the question, with or without `scx-`, then names that have it somewhere.
 */
export function cratesFor(q: string, crates: readonly CodeCrate[], most: number): CodeCrate[] {
  const asked = q.trim().toLowerCase();
  if (!asked) return [];
  const rank = ({ crate }: CodeCrate) => {
    const bare = crate.replace(/^scx-/, '');
    if (crate === asked || bare === asked) return 0;
    return crate.startsWith(asked) || bare.startsWith(asked) ? 1 : 2;
  };
  return crates
    .filter(({ crate }) => fits(crate, asked))
    .sort((a, b) => rank(a) - rank(b))
    .slice(0, most);
}

// ─────────────────────────── files ───────────────────────────

/** The crate that a full path names, or nothing for an ending such as `vector3d.rs`. */
export function crateIn(path: string): string {
  return /^crates\/([^/]+)\//.exec(path)?.[1] ?? '';
}

/** A path from the folder of its crate on: `src/fmath/trig.rs`. */
export function pathInCrate(path: string, crate: string): string {
  const folder = `/${crate}/`;
  const at = `/${path}`.indexOf(folder);
  return crate && at >= 0 ? path.slice(at + folder.length - 1) : path;
}

export interface Folder {
  /** From the folder of the crate on, with a slash at its end. Empty for that folder itself. */
  path: string;
  files: { file: CodeFile; name: string; way: AddressChange }[];
  lines: number;
}

/** The files of a crate that fit a question, by their folders. */
export function foldersOf(files: readonly CodeFile[], crate: string, q = ''): Folder[] {
  const folders = new Map<string, Folder>();
  for (const file of files) {
    const inside = pathInCrate(file.path, crate);
    if (!fits(inside, q)) continue;
    const end = inside.lastIndexOf('/') + 1;
    const path = inside.slice(0, end);
    const folder = folders.get(path) ?? { path, files: [], lines: 0 };
    folders.set(path, folder);
    folder.files.push({ file, name: inside.slice(end), way: wayTo({ file: file.path }) });
    folder.lines += file.lines;
  }
  return [...folders.values()].sort((a, b) => a.path.localeCompare(b.path));
}

// ─────────────────────────── the outline of a file ───────────────────────────

/** What a row of the outline shows, worked out once: a file has up to 1,248 of them. */
export interface OutlineRow {
  symbol: CodeSymbol;
  kind: string;
  mark: string;
  lines: string;
  usedBy: string;
  /** "2 similar, up to 89%", and "new" or "changed"; nothing for most. */
  similar: string;
  change: string;
  /** "cognitive 34", and all four scores; nothing for what is no function or has none. */
  score: string;
  scores: string;
  hard: boolean;
  way: AddressChange;
}

export interface OutlineGroup {
  /** The number of its first symbol. */
  key: number;
  /** The type or the impl that its symbols stand in, or nothing. */
  owner: string;
  rows: OutlineRow[];
}

/**
 * The symbols of a file in its order, those beside each other with the same owner together. The
 * same owner can come again further down: that is another impl of it.
 */
export function outlineOf(symbols: readonly CodeSymbol[]): OutlineGroup[] {
  const groups: OutlineGroup[] = [];
  for (const symbol of symbols) {
    const owner = symbol.owner ?? '';
    let group = groups.at(-1);
    if (group?.owner !== owner) {
      group = { key: symbol.n, owner, rows: [] };
      groups.push(group);
    }
    group.rows.push({
      symbol,
      kind: symbolWords(symbol.kind),
      mark: SYMBOL_PATH[symbolShape(symbol.kind)],
      lines: `${symbol.start === symbol.end ? 'line' : 'lines'} ${spanWords(symbol)}`,
      usedBy: `used by ${count(symbol.in)}`,
      similar: similarMark(symbol),
      change: changeWords(symbol.change),
      score: symbol.metrics ? `cognitive ${count(symbol.metrics.cognitive)}` : '',
      scores: scoreWords(symbol).join(', '),
      hard: isHard(symbol),
      way: wayTo({ at: symbol.id }),
    });
  }
  return groups;
}

/** What narrows an outline, besides the kind and the name: both may be on. */
export interface OnlySome {
  /** Only symbols that have a similar one. */
  alike?: boolean;
  /** Only symbols that are new or changed. */
  changed?: boolean;
}

/** The outline with only the symbols whose name, or that of their owner, fits, of one kind. */
export function narrowOutline(
  groups: readonly OutlineGroup[],
  q: string,
  kind: string,
  { alike, changed }: OnlySome = {},
): OutlineGroup[] {
  if (!q && !kind && !alike && !changed) return [...groups];
  return groups
    .map((group) => ({
      ...group,
      rows: group.rows.filter(
        ({ symbol }) =>
          (!kind || symbol.kind === kind) &&
          (!alike || symbol.similar) &&
          (!changed || symbol.change) &&
          fits(longName(symbol), q),
      ),
    }))
    .filter((group) => group.rows.length);
}

/** In the order in which they are offered. */
const KINDS: Record<SymbolKind, string> = {
  fn: 'functions',
  struct: 'structs',
  enum: 'enums',
  union: 'unions',
  trait: 'traits',
  type: 'type aliases',
  const: 'constants',
  static: 'statics',
  macro: 'macros',
  mod: 'modules',
  variant: 'enum variants',
  other: 'others',
};

/** The kinds of symbol that a file has, each with its number: "87 functions". */
export function kindsIn(symbols: readonly CodeSymbol[]): { kind: SymbolKind; words: string }[] {
  const numbers = new Map<SymbolKind, number>();
  for (const { kind } of symbols) numbers.set(kind, (numbers.get(kind) ?? 0) + 1);
  return (Object.keys(KINDS) as SymbolKind[]).flatMap((kind) => {
    const n = numbers.get(kind);
    if (!n) return [];
    return {
      kind,
      words: `${count(n)} ${n === 1 ? symbolWords(kind).toLowerCase() : KINDS[kind]}`,
    };
  });
}
