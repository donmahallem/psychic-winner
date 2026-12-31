import { CodeTreeNode } from '../../core/models';
import { MIDDLE, Side, Twig, TwoSides } from './code-model';

/** The size of a symbol in the picture, in the units of the drawing. */
export const NODE = { width: 190, height: 38 } as const;
/** From the middle of one column to the next, and from one row to the next. */
export const COLUMN = 240;
export const ROW = 46;
/** A similar symbol has a line more, below the two that every symbol has: how alike it is. */
const SIMILAR_HEIGHT = NODE.height + 14;
const SIMILAR_ROW = SIMILAR_HEIGHT + ROW - NODE.height;
/** From the middle to the first of them: what is left out of the sides stands in between. */
const SIMILAR_START = 1.5 * ROW;
/** The line down to them runs between the symbols and the trunks of the two sides. */
const RAIL = -NODE.width / 2 - 7;
const RAIL_CORNER = 5;
/** Where it leaves the middle: below the lines of the callers. */
const RAIL_START = 13;
/** The room around all of it. */
export const EDGE = 20;
/** Lines to symbols that stand further apart than this share a trunk. */
const SPREAD = 10 * ROW;
const CORNER = 8;

/** A symbol and the middle of its place, or of the upper lines of a similar one. */
export interface Placed {
  twig: Twig;
  x: number;
  y: number;
  /** From the usual upper edge down. */
  height: number;
}

/** The line from a symbol to the one before it. */
export interface Bow {
  /** The key of the outer symbol: each has one line towards the middle. */
  key: string;
  via: CodeTreeNode['via'] | 'similar';
  path: string;
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Picture {
  /** The middle first, then each side branch by branch, then what is similar to the middle. */
  nodes: Placed[];
  /** In the order of the symbols: those to similar ones are the last. */
  bows: Bow[];
  /** What the drawing covers, with some room around it. */
  box: Box;
}

/**
 * Lays the tree out with its middle at 0, 0: what refers to it on the left, what it refers to on
 * the right, a column for each step. The ends of the branches stand one below the other, a row
 * each, and every other symbol at the middle of what follows it.
 *
 * What is similar to the middle stands below it in the middle's own column, which the sides leave
 * free however high they are.
 */
export function layOut(tree: TwoSides): Picture {
  const nodes: Placed[] = [{ twig: tree.middle, x: 0, y: 0, height: NODE.height }];
  const bows: Bow[] = [];

  for (const side of ['up', 'down'] as const) {
    const placed = placeSide(tree[side], side);
    nodes.push(...placed);
    const at = new Map(placed.map((node) => [node.twig.key, node]));
    const height = (twig: Twig | undefined) => at.get(twig?.key ?? '')?.y ?? 0;
    for (const node of placed) {
      const { key, link } = node.twig;
      if (!link) continue;
      const parent = at.get(node.twig.parent?.key ?? '') ?? nodes[0];
      const beside = parent === nodes[0] ? tree[side] : parent.twig.children;
      const line = height(beside.at(-1)) - height(beside[0]) > SPREAD ? trunk : bow;
      bows.push({ key, via: link.via, path: line(parent, node, side) });
    }
  }
  for (const [i, twig] of tree.similar.entries()) {
    const y = SIMILAR_START + i * SIMILAR_ROW;
    nodes.push({ twig, x: 0, y, height: SIMILAR_HEIGHT });
    bows.push({ key: twig.key, via: 'similar', path: rail(y) });
  }
  return { nodes, bows, box: around(nodes) };
}

function placeSide(first: readonly Twig[], side: Side): Placed[] {
  const placed: Placed[] = [];
  let row = 0;

  /** Places a branch and gives the height of its first symbol. */
  const place = (twig: Twig, depth: number): number => {
    const x = outwards(side) * depth * COLUMN;
    const node: Placed = { twig, x, y: 0, height: NODE.height };
    placed.push(node);
    node.y = twig.children.length ? middleOf(twig.children, depth + 1) : row++ * ROW;
    return node.y;
  };
  const middleOf = (twigs: readonly Twig[], depth: number): number => {
    const heights = twigs.map((twig) => place(twig, depth));
    return (heights[0] + heights[heights.length - 1]) / 2;
  };

  if (first.length) {
    // The middle of the picture is at the middle of what follows it, as any other symbol
    const height = middleOf(first, 1);
    for (const node of placed) node.y -= height;
  }
  return placed;
}

function outwards(side: Side): 1 | -1 {
  return side === 'up' ? -1 : 1;
}

/** Where a line leaves the one, where it reaches the other, and the middle of the gap. */
function ends(parent: Placed, child: Placed, side: Side) {
  const half = (outwards(side) * NODE.width) / 2;
  const from = parent.x + half;
  const to = child.x - half;
  return { from, to, bend: (from + to) / 2 };
}

function bow(parent: Placed, child: Placed, side: Side): string {
  const { from, to, bend } = ends(parent, child, side);
  return `M${from} ${parent.y}C${bend} ${parent.y} ${bend} ${child.y} ${to} ${child.y}`;
}

/**
 * The line where many go far up and down. Curves would run beside each other there and melt into
 * a thick band; these lie on one another, dash on dash, until each turns off to its symbol.
 */
function trunk(parent: Placed, child: Placed, side: Side): string {
  const { from, to, bend } = ends(parent, child, side);
  const way = child.y - parent.y;
  if (!way) return `M${from} ${parent.y}H${to}`;
  const corner = Math.min(CORNER, Math.abs(way) / 2);
  const across = outwards(side) * corner;
  const along = Math.sign(way) * corner;
  return [
    `M${from} ${parent.y}H${bend - across}`,
    `Q${bend} ${parent.y} ${bend} ${parent.y + along}V${child.y - along}`,
    `Q${bend} ${child.y} ${bend + across} ${child.y}H${to}`,
  ].join('');
}

/** From the left edge of the middle down to a similar symbol. All of them lie on one another. */
function rail(y: number): string {
  const [edge, turn] = [-NODE.width / 2, RAIL + RAIL_CORNER];
  return [
    `M${edge} ${RAIL_START}H${turn}`,
    `Q${RAIL} ${RAIL_START} ${RAIL} ${RAIL_START + RAIL_CORNER}V${y - RAIL_CORNER}`,
    `Q${RAIL} ${y} ${turn} ${y}H${edge}`,
  ].join('');
}

function around(nodes: readonly Placed[]): Box {
  let [left, right, top, bottom] = [0, 0, 0, 0];
  for (const { x, y, height, twig } of nodes) {
    // What is left out of the similar ones is written below the last of them
    const under = twig.key === MIDDLE && twig.cuts.some((cut) => cut.side === 'similar');
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y - NODE.height / 2);
    bottom = Math.max(bottom, y - NODE.height / 2 + height);
    if (under) bottom = Math.max(bottom, underSimilar(nodes));
  }
  return {
    x: left - NODE.width / 2 - EDGE,
    y: top - EDGE,
    width: right - left + NODE.width + 2 * EDGE,
    height: bottom - top + 2 * EDGE,
  };
}

/** The height for the line that says how many similar symbols are left out. */
export function underSimilar(nodes: readonly Placed[]): number {
  const last = nodes.at(-1);
  const bottom = last?.twig.side === 'similar' ? last.y - NODE.height / 2 + last.height : 0;
  return bottom + 14;
}

export type Arrow = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown';

/**
 * The symbol that an arrow key leads to: sideways to the one before it or to the middle one of
 * those after it, up and down within the column, from one branch into the next. What is similar to
 * the middle stands in the middle's column, so down leads to it, and sideways back to the middle.
 * Without one there it is `null`.
 */
export function neighbour(picture: Picture, key: string, arrow: Arrow): Placed | null {
  const from = picture.nodes.find((node) => node.twig.key === key);
  if (!from) return null;

  if (arrow === 'ArrowUp' || arrow === 'ArrowDown') {
    const column = picture.nodes.filter((node) => node.x === from.x).sort((a, b) => a.y - b.y);
    return column[column.indexOf(from) + (arrow === 'ArrowUp' ? -1 : 1)] ?? null;
  }

  const side: Side = arrow === 'ArrowLeft' ? 'up' : 'down';
  if (from.twig.side !== MIDDLE && from.twig.side !== side) {
    const parent = from.twig.parent?.key;
    return picture.nodes.find((node) => node.twig.key === parent) ?? null;
  }
  const next = picture.nodes
    .filter((node) => node.twig.side === side && node.twig.parent === from.twig)
    .sort((a, b) => a.y - b.y);
  return next[Math.floor((next.length - 1) / 2)] ?? null;
}
