/** What the tracker answers, as `app/graph.py` and `app/main.py` write it. */

export type NodeKind = 'finding' | 'file' | 'crate' | 'pr' | 'lead';
export const NODE_KINDS: readonly NodeKind[] = ['finding', 'file', 'pr', 'lead', 'crate'];

export type FindingStatus = 'open' | 'in_review' | 'partial' | 'blocked' | 'done' | 'wontfix';
export type LeadStatus = 'new' | 'promoted' | 'folded' | 'dismissed';
export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'info';

export type EdgeKind =
  | 'depends_on'
  | 'found_during'
  | 'overlaps'
  | 'folded_into'
  | 'supersedes'
  | 'related'
  | 'part_of'
  | 'touches'
  | 'in_crate'
  | 'fixes'
  | 'waits_for'
  | 'related_pr'
  | 'changes'
  | 'promoted_to'
  | 'led_to';

interface NodeBase {
  id: string;
  label: string;
  title: string;
  /** How many edges the node has in the whole graph, not only in the part that was asked for. */
  degree: number;
  /** Steps from the centre, when the graph was asked for around a node. */
  distance?: number;
}

export interface FindingNode extends NodeBase {
  type: 'finding';
  number: number;
  status: FindingStatus;
  severity: Severity;
  tags: string[];
  crates: string[];
  heat: number;
  blocked: boolean;
  active: boolean;
  claimed_by: string;
  legacy_id: string;
}

export interface FileNode extends NodeBase {
  type: 'file';
  path: string;
  crate: string;
}

export interface CrateNode extends NodeBase {
  type: 'crate';
  name: string;
}

export interface PrNode extends NodeBase {
  type: 'pr';
  number: number;
  state: string | null;
  ci: string | null;
  landed: boolean;
  open: boolean;
  author: string;
  unresolved: number;
  url: string;
}

export interface LeadNode extends NodeBase {
  type: 'lead';
  number: number;
  status: LeadStatus;
  source: string;
  severity: Severity | null;
  tags: string[];
}

export type GraphNode = FindingNode | FileNode | CrateNode | PrNode | LeadNode;

export interface GraphEdge {
  source: string;
  target: string;
  kind: EdgeKind;
  note: string;
}

export interface Graph {
  center: string | null;
  depth: number | null;
  nodes: GraphNode[];
  edges: GraphEdge[];
  truncated: boolean;
  counts: Partial<Record<NodeKind, number>>;
}

export interface Neighbour {
  kind: EdgeKind;
  direction: 'out' | 'in';
  note: string;
  node: GraphNode;
}

export interface NodeWithNeighbours {
  node: GraphNode;
  neighbours: Neighbour[];
  counts: Partial<Record<EdgeKind, number>>;
}

export interface Way {
  found: boolean;
  from: string;
  to: string;
  length: number | null;
  nodes: GraphNode[];
  edges: GraphEdge[];
  steps: string[];
}

/** A page of a list with the number of all rows that match. */
export interface Page<T> {
  rows: T[];
  total: number;
}

// ─────────────────────────── what can be chosen ───────────────────────────

/** Every status of a finding, in the order in which work goes on. */
export const FINDING_STATUSES: readonly FindingStatus[] = [
  'open',
  'in_review',
  'partial',
  'blocked',
  'done',
  'wontfix',
];
export const UNFINISHED: readonly FindingStatus[] = ['open', 'in_review', 'partial', 'blocked'];

/** Nothing is left to do on it. */
export function isFinished(status: FindingStatus): boolean {
  return status === 'done' || status === 'wontfix';
}

/** The most severe first. */
export const SEVERITIES: readonly Severity[] = ['critical', 'high', 'medium', 'low', 'info'];

/** The kinds that can be entered by hand: `RelationKind` of `app/schemas.py`. */
export type RelationKind = Extract<
  EdgeKind,
  'depends_on' | 'found_during' | 'overlaps' | 'folded_into' | 'supersedes' | 'related'
>;
export const RELATION_KINDS: readonly RelationKind[] = [
  'depends_on',
  'found_during',
  'overlaps',
  'folded_into',
  'supersedes',
  'related',
];

// ─────────────────────────── pull requests ───────────────────────────

/** What a pull request is to a finding, said from the side of the finding. */
export type PullRole = 'fixes' | 'waits_for' | 'related';

/** A pull request in a finding: `PrOut` of `app/schemas.py`. */
export interface PullOfFinding {
  number: number;
  role: PullRole;
  note: string;
  title: string;
  /** The state on GitHub, or empty as long as it was never synced. */
  state: string;
  ci: string;
  unresolved: number;
  landed_commit: string;
  /** A commit of it is on `main`, whatever its state on GitHub says. */
  landed: boolean;
  url: string;
}

/** A finding in a pull request. */
export interface FindingOfPull {
  id: number;
  role: PullRole;
  status: FindingStatus;
}

/**
 * A pull request by itself: `_pull_out` of `app/workflow.py`. It does not say `landed`;
 * `pullLanded` of `core/look` reads that from the state and the commit, as the tracker does.
 */
export interface Pull {
  number: number;
  title: string;
  author: string;
  /** The state on GitHub, or empty as long as it was never synced. */
  state: string;
  ci: string;
  unresolved: number;
  maintainer_note: string;
  maintainer_at: string | null;
  landed_commit: string;
  changed_files: number;
  synced_at: string | null;
  /** In the list of pull requests, not in the answer about files. */
  findings?: FindingOfPull[];
  /** In the answer about files: those of the files asked for that it changes. */
  files?: string[];
}

// ─────────────────────────── findings ───────────────────────────

/** Whether the files of a finding changed since it was last checked. */
export type Freshness = 'fresh' | 'changed' | 'unknown';

/** The five values of the ranking. The tracker fills in usual ones where nobody rated. */
export interface Rating {
  impact: number;
  confidence: number;
  effort: number;
  conflict_risk: number;
  maintainer_signal: number;
}

/** `HeatBreakdown` of `app/schemas.py`. */
export interface Heat extends Rating {
  score: number;
  unblocks_count: number;
  blocked: boolean;
  overlaps_in_review: boolean;
  clashes_with_open_pr: boolean;
}

/** A finding in a list: `FindingSummary` of `app/schemas.py`. One finding alone has more. */
export interface FindingSummary {
  id: number;
  legacy_id: string | null;
  title: string;
  status: FindingStatus;
  severity: Severity;
  tags: string[];
  advice: string;
  baseline_commit: string;
  last_verified_commit: string;
  source: string;
  upstream_crate: string;
  /** The pull request to name first; all of them are in `prs`. */
  pr_number: number | null;
  pr_url: string;
  pr_state: string;
  pr_ci: string;
  pr_note: string;
  prs: PullOfFinding[];
  issue_number: number | null;
  status_reason: string;
  /** What is left to do. */
  remaining: string;
  landed_commit: string;
  claimed_by: string;
  claimed_at: string | null;
  revision: number;
  freshness: Freshness;
  changed_files: string[];
  crates: string[];
  file_count: number;
  parent_id: number | null;
  child_count: number;
  blocked_by: number[];
  waits_for_prs: number[];
  /** Open pull requests, not its own, that change its files. */
  clashing_prs: number[];
  heat_score: number;
  heat: Heat;
  updated_at: string;
}

/** `GET /api/stats`. */
export interface Stats {
  total_findings: number;
  new_leads: number;
  repo_head: string;
  by_status: Partial<Record<FindingStatus, number>>;
  by_tag: Record<string, number>;
  top_active_crates: { crate: string; count: number }[];
  /** Every crate by name, with its unfinished findings and all of them. */
  crates_all: { name: string; active: number; total: number }[];
  overlapping_files: number;
}

/** A relation with both its findings, as `GET /api/relations` lists it. */
export interface Relation {
  id: number;
  from_id: number;
  from_title: string;
  from_status: FindingStatus;
  kind: RelationKind;
  to_id: number;
  to_title: string;
  to_status: FindingStatus;
  reason: string;
  created_at: string;
}

/** A relation as one finding tells it: `RelationOut` of `app/schemas.py`. */
export interface RelationOfFinding {
  id: number;
  from_id: number;
  to_id: number;
  kind: RelationKind;
  reason: string;
  /** The finding at the other end. */
  other_id: number;
  other_title: string;
  other_status: FindingStatus;
  direction: 'outgoing' | 'incoming';
}

// ─────────────────────────── scx's symbols ───────────────────────────

/** As the index of the code names them. */
export type SymbolKind =
  | 'fn'
  | 'struct'
  | 'enum'
  | 'union'
  | 'trait'
  | 'type'
  | 'const'
  | 'static'
  | 'mod'
  | 'macro'
  | 'variant'
  | 'other';

/** The kinds of relation that a tree can be asked for. */
export type CodeRelation = 'calls' | 'uses' | 'implements';
export const CODE_RELATIONS: readonly CodeRelation[] = ['calls', 'uses', 'implements'];

/** Who wrote a symbol. `generated` is what a derive or a macro of scx wrote. */
export type SymbolOrigin = 'scx' | 'generated' | 'std' | 'crate';

/** A symbol of scx, or one without a file there that scx refers to. */
export interface CodeSymbol {
  /** Its number in the index that is loaded now. The next index may number it otherwise. */
  n: number;
  id: string;
  /** For one without a file only a guess from how its name is written. */
  kind: SymbolKind;
  name: string;
  crate: string;
  /** The type, trait or impl it stands in: `Thing`, `<Thing as Shape>`. */
  owner?: string;
  origin: SymbolOrigin;
  /** It has no file: true for every origin but `scx`. */
  external: boolean;
  path: string | null;
  /** Where the name stands; `start` to `end` is the whole definition. */
  line: number | null;
  start: number | null;
  end: number | null;
  /** Empty for one without a file, as is `doc`. */
  sig: string;
  doc: string;
  /** How many symbols call or use it, and how many it calls or uses. */
  in: number;
  out: number;
  /** How many symbols are similar to it: 0 for most. */
  similar: number;
  /** How alike the most similar of them is, 0 to 1. Only where there is one. */
  similar_score?: number;
  /** Only for a function, and only if the index has scores: it need not. */
  metrics?: CodeScores;
  /** Only where a commit to compare with was named: what happened to it since. */
  change?: CodeChange | '';
}

/** What rust-code-analysis says about a function. */
export interface CodeScores {
  /** How hard it is to follow: branches, and more for each level they are nested. */
  cognitive: number;
  /** The number of ways through it. */
  cyclomatic: number;
  /** Lines with code, without blank ones and comments. */
  ploc: number;
  /** The maintainability index: lower is worse, and it can be below 0. */
  mi: number;
}

/** What happened to a symbol between two commits. Its text counts, not its place. */
export type CodeChange = 'added' | 'changed' | 'removed';
/** How many symbols of a crate or a file it happened to. */
export type CodeChanges = Record<CodeChange, number>;

/** A row of `GET /api/code/diff/symbols`: as it is now, or as it was if it was removed. */
export interface CodeDiffSymbol extends CodeSymbol {
  change: CodeChange;
  /** Only where the signature is another one. */
  sig_was?: string;
  lines_was?: [number, number];
}

/** What came and went on one side of a symbol, 100 of each at most. */
export interface CodeDiffSide {
  added: CodeSymbol[];
  removed: CodeSymbol[];
  /** How many are left out. */
  more?: number | { added: number; removed: number };
}

/** `GET /api/code/diff/symbol`: one symbol in two commits. */
export interface CodeSymbolDiff {
  from: CodeSymbol | null;
  to: CodeSymbol | null;
  change: CodeChange | '';
  callers: CodeDiffSide;
  callees: CodeDiffSide;
}

/**
 * What the scan for duplicates compares. `semantic` is what a model makes of two functions as
 * wholes, `token` the share of the smaller one's lines that a run of equal tokens covers.
 */
export type CodeAlikeBy = 'semantic' | 'token';

/** How alike two symbols are. All shares are 0 to 1. */
export interface CodeAlike {
  /** The highest of `by`. */
  score: number;
  by: Partial<Record<CodeAlikeBy, number>>;
  /** How many lines were compared. */
  lines: number;
  /**
   * The share of the shorter one's text that the other has too. It tells a copy from two that only
   * do alike things, which `score` does not.
   */
  same: number;
}

/** A symbol that is similar to another one, with how alike the two are. */
export interface CodeSimilar extends CodeSymbol, CodeAlike {}

/** A row of `GET /api/code/similar?crate=`: two symbols that are similar to each other. */
export interface CodePair extends CodeAlike {
  a: CodeSymbol;
  b: CodeSymbol;
}

/** What is left out of a tree behind a symbol, and which rule ended it there. */
export interface CodeCut {
  more: number;
  why: 'depth' | 'limit' | 'hub' | 'external' | 'size' | '';
}

/** A symbol on one side of a tree, with the relation that leads to it. */
export interface CodeTreeNode extends CodeSymbol, CodeCut {
  /** Steps from the root. */
  depth: number;
  /** The `n` of the symbol one step nearer the root. */
  parent: number;
  /**
   * `implemented_by` stands on the side `down` only: the parent is a trait's method and this one
   * implements it. `implementation_of` stands on the side `up` only: the parent implements this
   * one, a trait's method, whose callers follow.
   */
  via: CodeRelation | 'implemented_by' | 'implementation_of';
  /** How often the one refers to the other, and the first line of it in the file that refers. */
  times: number;
  at: number | null;
}

/** `GET /api/code/tree`: what refers to a symbol (`up`) and what it refers to (`down`). */
export interface CodeTree {
  index: { commit: string; built_at: string };
  root: CodeSymbol;
  /** What is left out right behind the root. */
  cut: { up: CodeCut; down: CodeCut; similar?: CodeCut };
  up: CodeTreeNode[];
  down: CodeTreeNode[];
  /** What is similar to the root, the most alike first. It is not there when it was not asked for. */
  similar?: CodeSimilar[];
}

/** A row of `GET /api/code/crates`: a crate that has files in scx. */
export interface CodeCrate {
  crate: string;
  files: number;
  lines: number;
  symbols: number;
  kinds: Partial<Record<SymbolKind, number>>;
  /** As `change` of a symbol: only in a comparison. */
  changes?: CodeChanges;
}

/** A row of `GET /api/code/files`. */
export interface CodeFile {
  path: string;
  crate: string;
  lines: number;
  symbols: number;
  changes?: CodeChanges;
}

/** `GET /api/code/outline`: every symbol of a file, in the order of the file. */
export interface CodeOutline {
  index: { commit: string; built_at: string };
  file: CodeFile;
  symbols: CodeSymbol[];
  /** In a comparison: what the file had in the other commit and has no more. */
  removed?: CodeSymbol[];
}

/** Rows of an index. */
export interface CodeAmounts {
  files: number;
  symbols: number;
  edges: number;
}

/** The pairs of similar symbols that were loaded with an index. */
export interface CodePairs {
  pairs: number;
  symbols: number;
  by_kind: Partial<Record<CodeAlikeBy, number>>;
  thresholds: Partial<Record<CodeAlikeBy, number>>;
  reports: { kind: CodeAlikeBy; detected_at: string }[];
  made_at: string;
  loaded_at: string;
}

/** The scores that an index has: of how many of its functions, and when they were made. */
export interface CodeScored {
  symbols: number;
  functions: number | null;
  tool: string;
  made_at: string;
  loaded_at: string;
}

/** One index that is loaded: scx's symbols at one commit. */
export interface CodeIndex {
  id: number;
  commit: string;
  /** Empty for an index that was built before it was kept, as is the subject. */
  commit_date: string;
  commit_subject: string;
  built_at: string;
  loaded_at: string;
  counts: CodeAmounts & { external_symbols: number };
  similar: CodePairs | null;
  metrics: CodeScored | null;
  /** It answers when no commit is named. Only the newest is. */
  default?: boolean;
}

/**
 * `GET /api/code/index`: the index that answers when no commit is named, all that are loaded, the
 * one that is being loaded, and the last load that failed, if it is newer than the current one.
 */
export interface CodeIndexState {
  current: {
    id: number;
    commit: string;
    built_at: string;
    loaded_at: string;
    tool: string;
    counts: CodeAmounts & { external_symbols: number };
    similar: CodePairs | null;
    /** Why there are no pairs although some were there to load, or nothing. */
    similar_note: string;
    metrics: CodeScored | null;
    /** The same for the scores of functions. */
    metrics_note: string;
  } | null;
  /** The newest commit first. */
  indexes: CodeIndex[];
  loading: {
    id: number;
    commit: string;
    started_at: string;
    read: CodeAmounts;
    of: CodeAmounts;
  } | null;
  failed: {
    id: number;
    commit: string;
    started_at: string;
    ended_at: string;
    error: string;
  } | null;
}

/** What has to be done, as the tracker names it. */
export type AttentionKind =
  | 'ci'
  | 'review'
  | 'landed'
  | 'closed'
  | 'maintainer_wrote'
  | 'can_start'
  | 'waits_for_closed'
  | 'no_pr'
  | 'claim_ran_out';

/** One thing that needs somebody: a row of `GET /api/attention`. */
export interface AttentionRow {
  kind: AttentionKind;
  /** 0 is the most urgent. */
  rank: number;
  what: string;
  /** A commit where something landed, otherwise what a maintainer wrote, or empty. */
  detail: string;
  finding_id: number;
  legacy_id: string | null;
  title: string;
  status: FindingStatus;
  pr_number: number | null;
  /** Only with `include_seen`; a time for one that is hidden without it. */
  seen_at?: string | null;
}
