import { EdgeKind, FindingStatus, GraphNode, LeadStatus, NodeKind, SymbolKind } from './models';

/** Shape says what a node is. */
export type Shape = 'disc' | 'square' | 'diamond' | 'triangle' | 'ring';

export const SHAPE: Record<NodeKind, Shape> = {
  finding: 'disc',
  file: 'square',
  pr: 'diamond',
  lead: 'triangle',
  crate: 'ring',
};

export const KIND_NAME: Record<NodeKind, { one: string; many: string }> = {
  finding: { one: 'Finding', many: 'Findings' },
  file: { one: 'File', many: 'Files' },
  pr: { one: 'Pull request', many: 'Pull requests' },
  lead: { one: 'Lead', many: 'Leads' },
  crate: { one: 'Crate', many: 'Crates' },
};

/**
 * Colour says the state of a node. The names are those of the colours in `_tokens.scss`:
 * `--mark-<state>` on the plate, `--state-<state>` on a panel. `plain` has no state.
 */
export type State = 'open' | 'review' | 'partial' | 'blocked' | 'done' | 'off' | 'plain';

const FINDING_STATE: Record<FindingStatus, State> = {
  open: 'open',
  in_review: 'review',
  partial: 'partial',
  blocked: 'blocked',
  done: 'done',
  wontfix: 'off',
};

const LEAD_STATE: Record<LeadStatus, State> = {
  new: 'open',
  promoted: 'done',
  folded: 'off',
  dismissed: 'off',
};

export function findingState(status: FindingStatus): State {
  return FINDING_STATE[status] ?? 'plain';
}

export function leadState(status: LeadStatus): State {
  return LEAD_STATE[status] ?? 'plain';
}

// ─────────────────────────── pull requests ───────────────────────────

/**
 * What every answer of the tracker says about a pull request: a node of the graph, a row of
 * `/api/pulls`, an entry of `finding.prs`. The functions below take any of them.
 */
export interface PullFacts {
  /** As GitHub names it, `OPEN`; empty or `null` as long as it was never synced. */
  state: string | null;
  /** `pass`, `fail`, `pending`, or empty where nothing is known. */
  ci?: string | null;
  landed?: boolean;
  landed_commit?: string;
  unresolved?: number;
}

/** As `PR_URL` of `app/links.py`. */
export function pullUrl(number: number): string {
  return `https://github.com/tangency-labs/scx/pull/${number}`;
}

/**
 * On `main`, by the rule of `has_landed` in `app/links.py`: the maintainers put commits there
 * themselves and close the pull request, so its state alone does not tell.
 */
export function pullLanded(pull: PullFacts): boolean {
  return pull.landed ?? (pull.state === 'MERGED' || !!pull.landed_commit);
}

/** Still to be merged; a draft is open too. */
export function pullOpen(pull: PullFacts): boolean {
  return !pullLanded(pull) && (pull.state === 'OPEN' || pull.state === 'DRAFT');
}

export function pullState(pull: PullFacts): State {
  if (pullLanded(pull)) return 'done';
  // Nothing is known of it, which is not the same as closed
  if (!pull.state) return 'plain';
  if (!pullOpen(pull)) return 'off';
  return pull.ci === 'fail' ? 'blocked' : 'review';
}

/**
 * "on main", "closed", "open", "draft, CI pending", "not synced". That CI passed is what one
 * expects of an open one, so it is not said.
 */
export function pullWords(pull: PullFacts): string {
  if (pullLanded(pull)) return 'on main';
  if (!pull.state) return 'not synced';
  const state = pull.state.toLowerCase();
  return pullOpen(pull) && pull.ci && pull.ci !== 'pass' ? `${state}, CI ${pull.ci}` : state;
}

/** "2 open review threads", or nothing. On one that is closed or on main nobody has to answer. */
export function pullThreads(pull: PullFacts): string {
  const count = pullOpen(pull) ? (pull.unresolved ?? 0) : 0;
  if (!count) return '';
  return count === 1 ? '1 open review thread' : `${count} open review threads`;
}

export function stateOf(node: GraphNode): State {
  switch (node.type) {
    case 'finding':
      return findingState(node.status);
    case 'lead':
      return leadState(node.status);
    case 'pr':
      return pullState(node);
    default:
      return 'plain';
  }
}

/** The state in words, for wherever colour alone would say it. */
export function stateWords(node: GraphNode): string {
  switch (node.type) {
    case 'finding':
      return findingWords(node.status);
    case 'lead':
      return node.status;
    case 'pr':
      return pullWords(node);
    default:
      return '';
  }
}

/** The status of a finding in words; one that this page does not know yet as it is. */
export function findingWords(status: FindingStatus): string {
  return FINDING_WORDS[status] ?? status;
}

const FINDING_WORDS: Record<FindingStatus, string> = {
  open: 'open',
  in_review: 'in review',
  partial: 'partly done',
  blocked: 'blocked',
  done: 'done',
  wontfix: "won't fix",
};

/** A finding that has to wait is drawn hollow: nothing can be done on it now. */
export function isHollow(node: GraphNode): boolean {
  return node.type === 'finding' && node.blocked && node.status !== 'blocked';
}

/** Size says how pressing a node is: the heat of a finding, 0 to 100. Others have one size. */
export function sizeOf(node: GraphNode): number {
  switch (node.type) {
    case 'finding':
      return 10 + Math.min(Math.max(node.heat, 0), 100) * 0.12;
    case 'crate':
      return 18;
    case 'pr':
      return 11;
    default:
      return 8;
  }
}

// ─────────────────────────── scx's symbols ───────────────────────────

/** Shape says what a symbol is. A ring is not among them: hollow says that it is not scx's. */
export type SymbolShape =
  'disc' | 'square' | 'diamond' | 'triangle' | 'hexagon' | 'cross' | 'tag' | 'bar';

const SYMBOL_SHAPE: Record<SymbolKind, SymbolShape> = {
  fn: 'disc',
  struct: 'square',
  enum: 'square',
  union: 'square',
  type: 'square',
  trait: 'diamond',
  const: 'triangle',
  static: 'triangle',
  mod: 'hexagon',
  macro: 'cross',
  variant: 'tag',
  other: 'bar',
};

export function symbolShape(kind: SymbolKind): SymbolShape {
  return SYMBOL_SHAPE[kind] ?? 'bar';
}

/** The shapes as paths in a box of 16 by 16 around the point 8, 8. */
export const SYMBOL_PATH: Record<SymbolShape, string> = {
  disc: 'M8 2.5a5.5 5.5 0 1 1 0 11a5.5 5.5 0 1 1 0-11Z',
  square: 'M3.25 3.25h9.5v9.5h-9.5Z',
  diamond: 'M8 1.75 14.25 8 8 14.25 1.75 8Z',
  triangle: 'M8 2.5 14 13H2Z',
  hexagon: 'M8 1.75 13.5 4.9v6.2L8 14.25 2.5 11.1V4.9Z',
  cross: 'M6 2h4v4h4v4h-4v4H6v-4H2V6h4Z',
  tag: 'M1.75 8 6 3.5h7.75v9H6Z',
  bar: 'M2 6h12v4H2Z',
};

const SYMBOL_WORDS: Record<SymbolKind, string> = {
  fn: 'Function',
  struct: 'Struct',
  enum: 'Enum',
  union: 'Union',
  trait: 'Trait',
  type: 'Type alias',
  const: 'Constant',
  static: 'Static',
  mod: 'Module',
  macro: 'Macro',
  variant: 'Enum variant',
  other: 'Symbol',
};

export function symbolWords(kind: SymbolKind): string {
  return SYMBOL_WORDS[kind] ?? 'Symbol';
}

interface Phrase {
  out: string;
  in: string;
  /** The edge has a direction worth an arrow. */
  arrow: boolean;
}

/** An edge in words, read from the node it starts at (`out`) and from the node it ends at. */
export const EDGE_PHRASE: Record<EdgeKind, Phrase> = {
  depends_on: { out: 'Depends on', in: 'Is needed by', arrow: true },
  found_during: { out: 'Found during', in: 'Led to', arrow: true },
  overlaps: { out: 'Overlaps with', in: 'Overlaps with', arrow: false },
  folded_into: { out: 'Folded into', in: 'Took in', arrow: true },
  supersedes: { out: 'Replaces', in: 'Replaced by', arrow: true },
  related: { out: 'Related to', in: 'Related to', arrow: false },
  part_of: { out: 'Part of', in: 'Has the part', arrow: true },
  touches: { out: 'Touches', in: 'Touched by', arrow: false },
  in_crate: { out: 'In crate', in: 'Contains', arrow: false },
  fixes: { out: 'Fixes', in: 'Fixed by', arrow: true },
  waits_for: { out: 'Waits for', in: 'Awaited by', arrow: true },
  related_pr: { out: 'Related pull request', in: 'Related to', arrow: false },
  changes: { out: 'Changes', in: 'Changed by', arrow: false },
  promoted_to: { out: 'Promoted to', in: 'Came from', arrow: true },
  led_to: { out: 'Led to', in: 'Came from', arrow: true },
};

export function edgePhrase(kind: EdgeKind, direction: 'out' | 'in'): string {
  return EDGE_PHRASE[kind]?.[direction] ?? kind.replaceAll('_', ' ');
}

/** How an edge is drawn: which family of line it belongs to. */
export type Line = 'between-findings' | 'to-file' | 'to-pr' | 'clash' | 'to-crate' | 'from-lead';

const LINE: Record<EdgeKind, Line> = {
  depends_on: 'between-findings',
  found_during: 'between-findings',
  overlaps: 'between-findings',
  folded_into: 'between-findings',
  supersedes: 'between-findings',
  related: 'between-findings',
  part_of: 'between-findings',
  touches: 'to-file',
  in_crate: 'to-crate',
  fixes: 'to-pr',
  waits_for: 'to-pr',
  related_pr: 'to-pr',
  changes: 'clash',
  promoted_to: 'from-lead',
  led_to: 'from-lead',
};

export function lineOf(kind: EdgeKind): Line {
  return LINE[kind] ?? 'to-file';
}
