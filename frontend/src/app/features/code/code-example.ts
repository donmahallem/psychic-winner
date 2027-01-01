import {
  CodeScored,
  CodeCrate,
  CodeFile,
  CodeIndex,
  CodeIndexState,
  CodeOutline,
  CodePairs,
  CodeSymbol,
  CodeTree,
  CodeTreeNode,
} from '../../core/models';

// A small tree for the tests, in the shape of the tracker's answers.

export function symbol(n: number, name: string, over: Partial<CodeSymbol> = {}): CodeSymbol {
  const crate = over.crate ?? 'scx-blend';
  return {
    n,
    id: `${crate}::rim::${over.owner ? `${over.owner}::` : ''}${name}`,
    kind: 'fn',
    name,
    crate,
    origin: 'scx',
    external: false,
    path: `crates/${crate}/src/rim.rs`,
    line: n * 10,
    start: n * 10,
    end: n * 10 + 5,
    sig: `fn ${name}()`,
    doc: '',
    in: 1,
    out: 1,
    similar: 0,
    ...over,
  };
}

/** What the index says of every symbol that has no file. */
export const NO_FILE = {
  external: true,
  path: null,
  line: null,
  start: null,
  end: null,
  sig: '',
  doc: '',
  out: 0,
} as const;

export function row(
  n: number,
  name: string,
  parent: number,
  over: Partial<CodeTreeNode> = {},
): CodeTreeNode {
  return {
    ...symbol(n, name, over),
    depth: 1,
    parent,
    via: 'calls',
    times: 1,
    at: n * 10 + 1,
    more: 0,
    why: '',
    ...over,
  };
}

/**
 * `floor_profile` (1) is called by `fill` (2), which `blend` (3) and `close` (4) call. It calls
 * `Curve::offset` (5) of another crate, a hub, and `Vec::push` (6) of the standard library.
 */
export const TREE: CodeTree = {
  index: { commit: '73563c1eec8ed6df9621c04ff5d14b9319b362fd', built_at: '2026-12-31T17:31:37Z' },
  root: symbol(1, 'floor_profile', {
    sig: 'fn floor_profile(rim: &Rim) -> Result<Profile>',
    doc: 'Follows the rim.',
    in: 1,
    out: 2,
  }),
  cut: { up: { more: 0, why: '' }, down: { more: 0, why: '' } },
  up: [
    row(2, 'fill', 1, { times: 2 }),
    row(3, 'blend', 2, { depth: 2, more: 14, why: 'depth' }),
    row(4, 'close', 2, { depth: 2 }),
  ],
  down: [
    row(5, 'offset', 1, { crate: 'scx-curve', owner: 'Curve', more: 1400, why: 'hub' }),
    row(6, 'push', 1, {
      ...NO_FILE,
      id: 'alloc::vec::Vec<T, A>::push',
      crate: 'alloc',
      owner: 'Vec<T, A>',
      origin: 'std',
    }),
  ],
};

/** `floor_profile` with two similar ones: a copy, and one that only does alike things. */
export const SIMILAR_TREE: CodeTree = {
  ...TREE,
  root: { ...TREE.root, similar: 3, similar_score: 0.93 },
  cut: { ...TREE.cut, similar: { more: 1, why: 'limit' } },
  up: [{ ...TREE.up[0], similar: 2, similar_score: 0.886 }, ...TREE.up.slice(1)],
  similar: [
    {
      ...symbol(7, 'roof_profile', { similar: 1, similar_score: 0.93 }),
      score: 0.93,
      by: { semantic: 0.93, token: 0.75 },
      lines: 14,
      same: 0.95,
    },
    {
      ...symbol(8, 'wall_profile', { crate: 'scx-curve', similar: 3, similar_score: 0.9 }),
      score: 0.83,
      by: { semantic: 0.83 },
      lines: 20,
      same: 0.04,
    },
  ],
};

const COUNTS = { files: 2940, symbols: 103485, external_symbols: 4278, edges: 1452512 };
const PAIRS: CodePairs = {
  pairs: 2973,
  symbols: 2980,
  by_kind: { semantic: 2844, token: 136 },
  thresholds: { semantic: 0.8, token: 0.5 },
  reports: [{ kind: 'semantic', detected_at: '2026-12-31T18:50:37Z' }],
  made_at: '2026-12-31T18:51:55Z',
  loaded_at: '2026-12-31T19:05:00Z',
};

const NEWEST: CodeIndex = {
  id: 1,
  ...TREE.index,
  commit_date: '2026-12-29T10:00:00Z',
  commit_subject: 'Round the rim',
  loaded_at: '2026-12-31T17:35:51Z',
  counts: COUNTS,
  similar: null,
  metrics: null,
  default: true,
};
const OLDER: CodeIndex = {
  ...NEWEST,
  id: 2,
  commit: 'aaaa3c1eec8ed6df9621c04ff5d14b9319b362fd',
  commit_date: '2026-12-01T10:00:00Z',
  commit_subject: '',
  default: false,
};

export const INDEX: CodeIndexState = {
  current: {
    id: 1,
    ...TREE.index,
    loaded_at: NEWEST.loaded_at,
    tool: 'rust-analyzer 1.100.0',
    counts: COUNTS,
    similar: null,
    similar_note: '',
    metrics: null,
    metrics_note: '',
  },
  indexes: [NEWEST],
  loading: null,
  failed: null,
};
/** With pairs of similar symbols. */
export const PAIRS_INDEX: CodeIndexState = {
  ...INDEX,
  current: INDEX.current && { ...INDEX.current, similar: PAIRS },
  indexes: [{ ...NEWEST, similar: PAIRS }],
};
const SCORED: CodeScored = {
  symbols: 64920,
  functions: 65660,
  tool: 'rust-code-analysis',
  made_at: '2026-12-31T18:55:00Z',
  loaded_at: '2026-12-31T19:06:00Z',
};
/** With scores of functions. */
export const SCORED_INDEX: CodeIndexState = {
  ...INDEX,
  current: INDEX.current && { ...INDEX.current, metrics: SCORED },
  indexes: [{ ...NEWEST, metrics: SCORED }],
};
/** With the indexes of two commits. */
export const TWO_INDEXES: CodeIndexState = { ...INDEX, indexes: [NEWEST, OLDER] };

// The browser: some rows of what the tracker answered for the real index.

export const CRATES: CodeCrate[] = [
  { crate: 'scx-base', files: 4, lines: 821, symbols: 47, kinds: { fn: 28, struct: 6, enum: 1 } },
  { crate: 'scx-blend', files: 380, lines: 546828, symbols: 16285, kinds: { fn: 10654 } },
  { crate: 'scx-gears-scx', files: 1, lines: 400, symbols: 30, kinds: { fn: 20 } },
  { crate: 'scx-nurbs', files: 58, lines: 40000, symbols: 2000, kinds: { fn: 1500 } },
  { crate: 'scx-nurbs-surface', files: 71, lines: 50000, symbols: 2500, kinds: { fn: 1900 } },
];

const file = (path: string, lines: number, symbols: number): CodeFile => ({
  path: `crates/scx-num/${path}`,
  crate: 'scx-num',
  lines,
  symbols,
});
export const FILES: CodeFile[] = [
  file('src/cert.rs', 300, 20),
  file('src/cert/debts.rs', 200, 10),
  file('src/cert/fork.rs', 1150, 1),
  file('src/fmath/trig.rs', 500, 40),
  file('src/vector3d.rs', 2450, 165),
];

const inError = (n: number, name: string, over: Partial<CodeSymbol> = {}): CodeSymbol =>
  symbol(n, name, {
    id: `scx-base::error::${over.owner ? `${over.owner}::` : ''}${name}`,
    crate: 'scx-base',
    path: 'crates/scx-base/src/error.rs',
    ...over,
  });
export const OUTLINE: CodeOutline = {
  index: TREE.index,
  file: { path: 'crates/scx-base/src/error.rs', crate: 'scx-base', lines: 166, symbols: 7 },
  symbols: [
    inError(1, 'ErrorKind', {
      kind: 'enum',
      sig: 'pub enum ErrorKind',
      start: 11,
      end: 26,
      in: 544,
    }),
    inError(2, 'Refused', { kind: 'variant', owner: 'ErrorKind', sig: 'Refused', in: 328 }),
    inError(3, 'Defect', { kind: 'variant', owner: 'ErrorKind', sig: 'Defect', in: 119 }),
    inError(4, 'name', { owner: 'ErrorKind', sig: "pub const fn name(self) -> &'static str" }),
    inError(5, 'fmt', { owner: '<ErrorKind as Display>', in: 0 }),
    inError(6, 'chain', { start: 48, end: 80, in: 6 }),
    inError(7, 'Chain', { kind: 'struct', start: 82, end: 82, in: 2 }),
  ],
};

export const LOADING: CodeIndexState['loading'] = {
  id: 2,
  commit: 'aaaaaaaaaa',
  started_at: '2026-12-31T18:00:00Z',
  read: { files: 100, symbols: 300, edges: 0 },
  of: { files: 100, symbols: 300, edges: 600 },
};
