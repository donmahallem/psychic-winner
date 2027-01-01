import { HttpErrorResponse } from '@angular/common/http';
import { symbolWords } from '../../core/look';
import {
  CodeScores,
  CODE_RELATIONS,
  CodeAlike,
  CodeAmounts,
  CodeChange,
  CodeChanges,
  CodeCut,
  CodeRelation,
  CodeSymbol,
  CodeTree,
  CodeTreeNode,
  SymbolKind,
} from '../../core/models';
import { query } from '../../core/paging';

// ─────────────────────────── the address and the request ───────────────────────────

export const MOST_STEPS = 4;
const USUAL_STEPS = 2;
const USUAL_RELATIONS: readonly CodeRelation[] = ['calls', 'implements'];

/** How far a side goes: 0 to 4, and 2 for anything else that stands in the address. */
export function stepsFrom(value: unknown): number {
  if (value == null || value === '') return USUAL_STEPS;
  const steps = Math.trunc(Number(value));
  return Number.isFinite(steps) ? Math.min(Math.max(steps, 0), MOST_STEPS) : USUAL_STEPS;
}

/** For the address: the usual number is left out. */
export function stepsToAddress(steps: number): number | null {
  return steps === USUAL_STEPS ? null : steps;
}

export function relationsFrom(text: string | undefined): readonly CodeRelation[] {
  if (!text) return USUAL_RELATIONS;
  const named = text.split(',');
  return CODE_RELATIONS.filter((relation) => named.includes(relation));
}

/** `none` stands for no relation at all: an address without the word means the usual ones. */
export function relationsToAddress(chosen: readonly string[]): string | null {
  const text = CODE_RELATIONS.filter((relation) => chosen.includes(relation)).join(',');
  return text === USUAL_RELATIONS.join(',') ? null : text || 'none';
}

/**
 * Which code a question is about, as the address says it: `commit` for the index that answers (the
 * newest without one), `since` for the one to compare with. Every question of the page carries it.
 */
export interface Version {
  commit?: string;
  since?: string;
}

/** What a tree is asked for, besides the symbol in its middle. */
export interface Choices {
  up: number;
  down: number;
  relations: readonly CodeRelation[];
  /** With the symbols that have no file in scx. */
  outside: boolean;
  /** With the symbols that are similar to the one in the middle. */
  similar: boolean;
}

/**
 * What to ask the tracker for. An empty list of relations would mean all of them there, so
 * without any relation only the symbol itself is asked for.
 */
export function treeRequest(
  id: string,
  { up, down, relations, outside, similar }: Choices,
  version: Version = {},
) {
  const none = !relations.length;
  return {
    url: '/api/code/tree',
    params: query({
      id,
      up: none ? 0 : up,
      down: none ? 0 : down,
      kinds: relations,
      external: outside ? null : 0,
      similar: similar ? null : 0,
      ...version,
    }),
  };
}

/** The symbols, or files, to pick from when what was asked for fits several, or `null`. */
export function candidatesOf<T = CodeSymbol>(error: unknown): T[] | null {
  if (!(error instanceof HttpErrorResponse) || error.status !== 409) return null;
  const body = error.error as { detail?: { candidates?: unknown } } | null;
  const found = body?.detail?.candidates;
  return Array.isArray(found) && found.length ? (found as T[]) : null;
}

/** One names the commit in full and the other shortened. Nothing is said where one is missing. */
export function sameCommit(a: string | undefined, b: string | undefined): boolean {
  return !a || !b || a.startsWith(b) || b.startsWith(a);
}

/** How far a load is, in per cent of all rows. */
export function loadedPart({ read, of }: { read: CodeAmounts; of: CodeAmounts }): number {
  const all = of.files + of.symbols + of.edges;
  return all ? Math.floor((100 * (read.files + read.symbols + read.edges)) / all) : 0;
}

// ─────────────────────────── the two-sided tree ───────────────────────────

/** `up` is what refers to the symbol in the middle, `down` what it refers to. */
export type Side = 'up' | 'down';
/** The two sides, and the group of what is similar to the middle. Nothing follows from that one. */
export type Part = Side | 'similar';
type PartCut = CodeCut & { side: Part };

/** A symbol in its place in the tree. */
export interface Twig {
  /** Its name in the picture: the same symbol can stand on both sides, and be similar as well. */
  key: string;
  side: Part | 'middle';
  symbol: CodeSymbol;
  /** The relation that leads to it; the middle has none, and what is similar to it neither. */
  link: CodeTreeNode | null;
  /** How alike it and the middle are, for what is similar to the middle. */
  pair: CodeAlike | null;
  parent: Twig | null;
  /** The next symbols outwards. Those of the middle stand in the parts of the tree. */
  children: Twig[];
  /** What is left out behind it: for the middle in every part, for others on their own side. */
  cuts: PartCut[];
  /** The number of similar symbols that its mark says. Where they stand in the tree it has none. */
  marked: number;
}

export interface TwoSides {
  middle: Twig;
  up: Twig[];
  down: Twig[];
  /** What is similar to the middle, the most alike first. */
  similar: Twig[];
  /**
   * Every symbol shown, by its key: the middle, then each side from the middle outwards, then what
   * is similar to the middle.
   */
  all: Map<string, Twig>;
}

export const MIDDLE = 'middle';

/** Makes a tree of the rows of the answer. */
export function grow(answer: CodeTree): TwoSides {
  const alike = answer.similar ?? [];
  const middle: Twig = {
    key: MIDDLE,
    side: 'middle',
    symbol: answer.root,
    link: null,
    pair: null,
    parent: null,
    children: [],
    cuts: (['up', 'down', 'similar'] as const).flatMap((side) => {
      const cut = answer.cut[side];
      return cut?.more ? [{ ...cut, side }] : [];
    }),
    marked: alike.length ? 0 : answer.root.similar,
  };
  const all = new Map<string, Twig>([[MIDDLE, middle]]);

  const growSide = (side: Side): Twig[] => {
    const first: Twig[] = [];
    // A parent comes before its children, whatever the order of the answer
    const rows = [...answer[side]].sort((a, b) => a.depth - b.depth);
    for (const row of rows) {
      const parent = row.depth === 1 ? middle : all.get(`${side}:${row.parent}`);
      if (!parent) continue;
      const twig: Twig = {
        key: `${side}:${row.n}`,
        side,
        symbol: row,
        link: row,
        pair: null,
        parent,
        children: [],
        cuts: row.more ? [{ side, more: row.more, why: row.why }] : [],
        marked: row.similar,
      };
      all.set(twig.key, twig);
      (parent === middle ? first : parent.children).push(twig);
    }
    return first;
  };

  const [up, down] = [growSide('up'), growSide('down')];
  const similar = alike.map((row): Twig => {
    const twig: Twig = {
      key: `similar:${row.n}`,
      side: 'similar',
      symbol: row,
      link: null,
      pair: row,
      parent: middle,
      children: [],
      cuts: [],
      // One of its similar symbols is always the middle: a mark on each would say nothing
      marked: 0,
    };
    all.set(twig.key, twig);
    return twig;
  });
  return { middle, up, down, similar, all };
}

/** The keys of a symbol and of every one between it and the middle. */
export function wayToMiddle(twig: Twig | undefined): Set<string> {
  const way = new Set<string>();
  for (let at: Twig | null = twig ?? null; at; at = at.parent) way.add(at.key);
  return way;
}

// ─────────────────────────── words ───────────────────────────

/** Where a symbol lives, seen from the middle. What a derive wrote lives in its crate of scx. */
export type Home = 'same' | 'scx' | 'outside';

export function homeOf(symbol: CodeSymbol, middle: CodeSymbol): Home {
  if (symbol.origin === 'std' || symbol.origin === 'crate') return 'outside';
  return symbol.crate === middle.crate ? 'same' : 'scx';
}

/**
 * The kind that the mark of a symbol shows. For one without a file the index only guesses it from
 * how the name is written (`Option::Some` is a `type` there), so its mark names no kind.
 */
export function markKind(symbol: CodeSymbol): SymbolKind {
  return symbol.external ? 'other' : symbol.kind;
}

/** The name with what it stands in: `Fillet::point`. Many methods have the same name. */
export function longName(symbol: CodeSymbol): string {
  return symbol.owner ? `${symbol.owner}::${symbol.name}` : symbol.name;
}

/** What a symbol stands in: `<Fillet as CurveFn<2>>` without its outer brackets, or nothing. */
function ownerWords(symbol: CodeSymbol): string {
  return symbol.owner?.replace(/^<(.+ as .+)>$/, '$1') ?? '';
}

/** The small line under a name: what it stands in, and the crate where it is another one. */
export function placeWords(symbol: CodeSymbol, middle: CodeSymbol): string {
  const owner = ownerWords(symbol);
  if (!owner) return symbol.crate;
  return symbol.crate === middle.crate ? owner : `${owner} in ${symbol.crate}`;
}

/** What a symbol is, without its crate. */
function bareKind(symbol: CodeSymbol): string {
  switch (symbol.origin) {
    case 'std':
      return 'Standard library';
    case 'crate':
      return 'Outside crate';
    case 'generated':
      return 'Written by a derive or a macro';
    default:
      return symbolWords(symbol.kind);
  }
}

/** What a symbol is and where: "Function in scx-blend", "Standard library, in core". */
export function kindWords(symbol: CodeSymbol): string {
  const between = { std: ', in ', crate: ' ', generated: ' in ', scx: ' in ' }[symbol.origin];
  return `${bareKind(symbol)}${between}${symbol.crate}`;
}

/** What follows the bare name, in the picture and in the list: "of Curve, Function in scx-curve". */
export function whatWords(symbol: CodeSymbol): string {
  const owner = ownerWords(symbol);
  return owner ? `of ${owner}, ${kindWords(symbol)}` : kindWords(symbol);
}

/** How a symbol hangs on the one before it: "calls floor_profile 2 times". */
export function relationWords(twig: Twig): string {
  const { link, pair, parent } = twig;
  if (!parent) return '';
  const other = longName(parent.symbol);
  if (pair) return `similar to ${other}`;
  if (!link) return '';
  const refers = twig.side === 'up';
  const times = link.times > 1 ? ` ${count(link.times)} times` : '';
  switch (link.via) {
    case 'calls':
      return `${refers ? 'calls' : 'called by'} ${other}${times}`;
    case 'uses':
      return `${refers ? 'uses' : 'used by'} ${other}${times}`;
    case 'implements':
      return `${refers ? 'implements' : 'implemented by'} ${other}`;
    // Which method a call of the trait's method ends in is only known when it runs
    case 'implemented_by':
      return `implements ${other}, so a call of that may end here`;
    case 'implementation_of':
      return `the trait's method that ${other} implements, so a call of this may end there`;
  }
}

/** Where the relation stands: "line 233 of rim.rs", or "first in line 233 of rim.rs". */
export function lineWords(twig: Twig): string {
  const { link, parent, symbol } = twig;
  if (!link?.at || !parent) return '';
  // The line is in the file of the one that refers, and a method refers to what it implements
  const byParent =
    link.via === 'implementation_of' || (twig.side === 'down' && link.via !== 'implemented_by');
  const file = (byParent ? parent.symbol : symbol).path?.split('/').at(-1);
  return `${link.times > 1 ? 'first in line' : 'line'} ${link.at}${file ? ` of ${file}` : ''}`;
}

const CUT_WORDS: Record<CodeCut['why'], string> = {
  depth: 'further away than the steps chosen',
  limit: 'only those used most are shown',
  hub: 'too many to follow, so the branch ends here',
  external: 'nothing is followed from a symbol without a file in scx',
  size: 'there is no room for more on this side',
  '': 'not shown',
};

/** A share for people: "93%". Only what is wholly equal is 100%. */
export function percent(share: number): string {
  return `${share < 1 ? Math.min(Math.round(share * 100), 99) : 100}%`;
}

/** Both numbers of a pair as short as they can be: "93% alike, 46% equal text". */
export function shortAlike({ score, same }: CodeAlike): string {
  return `${percent(score)} alike, ${percent(same)} equal text`;
}

/**
 * How alike two symbols are, a fact each: by what they do, by their lines, by their text, and over
 * how many lines. The first two are what the scan went by; there may be only one of them.
 */
export function alikeWords({ by, same, lines }: CodeAlike): string[] {
  const words = [`${percent(same)} of the text is equal`];
  if (by.token != null) words.unshift(`${percent(by.token)} of the smaller one's lines are equal`);
  if (by.semantic != null) words.unshift(`${percent(by.semantic)} alike in what they do`);
  return [...words, `compared over ${count(lines)} ${lines === 1 ? 'line' : 'lines'}`];
}

/**
 * That a symbol has similar ones, and how one gets to see them, or nothing. `shown` says whether
 * the tree shows what is similar to its middle.
 */
export function similarWords({ side, symbol, parent }: Twig, shown: boolean): string {
  if (side === 'middle') {
    if (!symbol.similar) return '';
    const how = shown ? '' : '. Switch similar symbols on to see them';
    const score = symbol.similar_score;
    const nearest =
      score == null ? '' : `, ${symbol.similar > 1 ? 'the nearest ' : ''}${percent(score)} alike`;
    return `${symbolCount(symbol.similar)}${nearest}${how}`;
  }
  // Of one that is similar to the middle only the others are news, and the nearest may be the middle
  const others = symbol.similar - (side === 'similar' ? 1 : 0);
  if (!(others > 0)) return '';
  const besides = side === 'similar' && parent ? ` besides ${longName(parent.symbol)}` : '';
  const how = `Put it in the middle${shown ? '' : ' and switch similar symbols on'}`;
  const score = side === 'similar' ? undefined : symbol.similar_score;
  const nearest =
    score == null ? '' : `, ${others > 1 ? 'the nearest ' : ''}${percent(score)} alike`;
  return `${symbolCount(others)}${besides}${nearest}. ${how} to see ${others === 1 ? 'it' : 'them'}.`;
}

/** "2 similar, up to 89%" or "1 similar, 89%", to stand beside a symbol; nothing for most. */
export function similarMark({ similar, similar_score: score }: CodeSymbol): string {
  if (!similar) return '';
  const words = `${count(similar)} similar`;
  return score == null ? words : `${words}, ${similar > 1 ? 'up to ' : ''}${percent(score)}`;
}

/** The scores in the order in which they are named, each with what stands above a list by it. */
export const SCORES: { key: keyof CodeScores; label: string; means: string }[] = [
  {
    key: 'cognitive',
    label: 'Cognitive',
    means: 'How hard a function is to follow: its branches, and more for each level of nesting.',
  },
  { key: 'cyclomatic', label: 'Cyclomatic', means: 'How many ways lead through a function.' },
  {
    key: 'ploc',
    label: 'Lines of code',
    means: 'Lines with code, without blank lines and comments.',
  },
  {
    key: 'mi',
    label: 'Maintainability',
    means: 'The maintainability index. The lowest is the worst, and it can be below 0.',
  },
];
/** From here on a function is hard to follow: the report of the metrics lists it from here too. */
const HARD = 25;

export function isHard({ metrics }: CodeSymbol): boolean {
  return (metrics?.cognitive ?? 0) >= HARD;
}

/** "cognitive 34, cyclomatic 12" and "88 lines of code, maintainability index 14.2", or nothing. */
export function scoreWords({ metrics }: CodeSymbol): string[] {
  if (!metrics) return [];
  const { cognitive, cyclomatic, ploc, mi } = metrics;
  return [
    `cognitive ${count(cognitive)}, cyclomatic ${count(cyclomatic)}`,
    `${count(ploc)} ${ploc === 1 ? 'line' : 'lines'} of code, maintainability index ${count(mi)}`,
  ];
}

/** "14 more callers", "1 more callee" or "2 more similar symbols". */
export function moreWords({ side, more }: { side: Part; more: number }): string {
  return `${count(more)} more ${sideWord(side, more)}`;
}

function sideWord(side: Part, n: number): string {
  switch (side) {
    case 'up':
      return n === 1 ? 'caller' : 'callers';
    case 'down':
      return n === 1 ? 'callee' : 'callees';
    case 'similar':
      return n === 1 ? 'similar symbol' : 'similar symbols';
  }
}

const CHANGE_WORDS: Record<CodeChange, string> = {
  added: 'new',
  changed: 'changed',
  removed: 'removed',
};

/** The marks for it in the picture, 8 by 8: a plus, and a wave. */
export const CHANGE_PATH = {
  added: 'M4 0v8M0 4h8',
  changed: 'M0 5.5C1 2 2.8 2 4 4S7 6 8 2.5',
} as const;

/** What happened to a symbol since the commit compared with, or nothing. */
export function changeWords(change: CodeSymbol['change']): string {
  return change ? CHANGE_WORDS[change] : '';
}

/** "2 new, 1 changed, 3 removed", or nothing where nothing happened. */
export function changesWords(changes: CodeChanges | undefined): string {
  return (['added', 'changed', 'removed'] as const)
    .filter((change) => changes?.[change])
    .map((change) => `${count(changes?.[change] ?? 0)} ${CHANGE_WORDS[change]}`)
    .join(', ');
}

/** What the mark of a symbol says in words: "has 2 similar symbols", or nothing. */
export function markedWords({ marked }: Twig): string {
  return marked ? `has ${count(marked)} ${sideWord('similar', marked)}` : '';
}

/** How many symbols are left out behind one, and which rule ended it there, or nothing. */
export function cutWords(twig: Twig): string {
  return twig.cuts.map((cut) => `${moreWords(cut)}: ${whyWords(cut)}.`).join(' ');
}

function whyWords({ side, why }: PartCut): string {
  if (side === 'similar' && why === 'limit') return 'only the most alike are shown';
  return CUT_WORDS[why] ?? CUT_WORDS[''];
}

/** The texts that the picture draws for a symbol, in their order. Long ones are shortened. */
export interface Drawn {
  name: string;
  /** The second line: `placeWords`, as far as there is room. */
  under: string;
  /**
   * What stands after the two lines: how alike it is, the number of its similar symbols, and what
   * is left out ("+2", or under the middle "14 more callers").
   */
  rest: readonly string[];
}

/**
 * The name of a symbol in the picture for a screen reader. It begins with all the texts that are
 * drawn, exactly as they are: who speaks to the computer says what they see (WCAG 2.5.3). Then
 * comes only what these do not say.
 */
export function spokenWords(twig: Twig, drawn: Drawn, middle: CodeSymbol): string {
  const { symbol, side, cuts } = twig;
  const cutShort = drawn.under !== placeWords(symbol, middle);
  // The second line names the crate, except for a method in the crate of the middle
  const crateDrawn = !cutShort && (!symbol.owner || symbol.crate !== middle.crate);
  const what = cutShort ? whatWords(symbol) : crateDrawn ? bareKind(symbol) : kindWords(symbol);
  const facts = [
    drawn.name === symbol.name ? '' : symbol.name,
    what,
    relationWords(twig),
    side === 'middle' ? 'in the middle' : '',
    changeWords(symbol.change),
    markedWords(twig),
  ];
  return [
    `${[drawn.name, drawn.under, ...drawn.rest].join(' ')}.`,
    `${facts.filter(Boolean).join(', ')}.`,
    // Under the middle the numbers are drawn in words, so only the reasons are missing
    side === 'middle'
      ? cuts.map((cut) => `More ${sideWord(cut.side, 2)}: ${whyWords(cut)}.`).join(' ')
      : cutWords(twig),
  ]
    .filter(Boolean)
    .join(' ');
}

/** All that is known of a symbol in its place, in one text: what the pointer shows. */
export function fullWords(twig: Twig): string {
  const { symbol } = twig;
  const named = `${symbol.name}${symbol.owner ? ' ' : ', '}${whatWords(symbol)}`;
  const facts = [named, relationWords(twig)];
  if (twig.pair) facts.push(...alikeWords(twig.pair));
  if (twig.side === 'middle') facts.push('in the middle');
  facts.push(changeWords(symbol.change), markedWords(twig));
  return [`${facts.filter(Boolean).join(', ')}.`, cutWords(twig)].filter(Boolean).join(' ');
}

/** Why nothing stands on a side, or nothing if something does. */
export function emptyWords(tree: TwoSides, side: Side, choices: Choices): string {
  if (tree[side].length) return '';
  if (!choices[side]) return 'This side is switched off: its steps are 0.';
  const { symbol } = tree.middle;
  if (side === 'down' && symbol.external) {
    return `${symbol.name} has no file in scx, so what it refers to is not in the index.`;
  }
  const there = side === 'up' ? symbol.in : symbol.out;
  if (!there) {
    // The numbers of a symbol count calls and uses only
    if (choices.relations.includes('implements')) {
      return side === 'up'
        ? `Nothing in scx refers to ${symbol.name}.`
        : `${symbol.name} refers to no other symbol.`;
    }
    const nothing =
      side === 'up'
        ? `Nothing in scx calls or uses ${symbol.name}.`
        : `${symbol.name} calls and uses no other symbol.`;
    return `${nothing} What implements what is switched off.`;
  }
  const known =
    side === 'up'
      ? `${symbolCount(there)} ${there === 1 ? 'calls or uses' : 'call or use'} ${symbol.name}`
      : `${symbol.name} calls or uses ${symbolCount(there)}`;
  if (!choices.relations.length) return `${known}. Choose a kind of relation to see them.`;
  const outside = choices.outside ? '' : ', or switch outside symbols on';
  return `${known}, none of them by the kinds of relation chosen. Choose more of them${outside}.`;
}

/** "12 callers, 1 callee, 2 similar symbols, outside symbols hidden". */
export function shownWords(
  tree: TwoSides,
  { outside, similar }: Pick<Choices, 'outside' | 'similar'>,
): string {
  const all = [...tree.all.values()];
  const words = (['up', 'down'] as const).map((side) => {
    const n = all.filter((twig) => twig.side === side).length;
    return `${count(n)} ${sideWord(side, n)}`;
  });
  const alike = tree.similar.length;
  if (alike) words.push(`${count(alike)} ${sideWord('similar', alike)}`);
  if (!outside) words.push('outside symbols hidden');
  // Most symbols have none, and then there is nothing to hide
  if (!similar && tree.middle.symbol.similar) words.push('similar symbols hidden');
  return words.join(', ');
}

/** The lines of a whole definition: "118 to 124". */
export function spanWords({ start, end, line }: CodeSymbol): string {
  if (start == null || end == null) return `${line ?? 'not known'}`;
  return start === end ? `${start}` : `${start} to ${end}`;
}

/** The first line of a doc comment that says something. */
export function firstLine(doc: string | undefined): string {
  return (
    doc
      ?.split('\n')
      .map((line) => line.trim())
      .find(Boolean) ?? ''
  );
}

const NUMBER = new Intl.NumberFormat('en');

export function count(n: number): string {
  return NUMBER.format(n);
}

export function symbolCount(n: number): string {
  return `${count(n)} ${n === 1 ? 'symbol' : 'symbols'}`;
}
