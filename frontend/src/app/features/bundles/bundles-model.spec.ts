import { BundleNode, bundlesRequest, sortOut, toBundle } from './bundles-model';

const node = (id: number, over: Partial<BundleNode> = {}): BundleNode => ({
  id,
  legacy_id: null,
  title: `Finding ${id}`,
  status: 'open',
  severity: 'medium',
  tags: [],
  heat_score: 50,
  pr_number: null,
  parent_id: null,
  crates: [],
  file_count: 1,
  children: [],
  ...over,
});

describe('a bundle', () => {
  it('keeps the order of the tracker, with finished findings last at each level', () => {
    const bundle = toBundle(
      node(1, {
        children: [
          node(2, { status: 'done' }),
          node(3, { children: [node(5, { status: 'wontfix' }), node(6)] }),
          node(4),
        ],
      }),
    );
    expect(bundle.head.number).toBe(1);
    expect(bundle.under.map((m) => [m.number, m.depth])).toEqual([
      [3, 1],
      [6, 2],
      [5, 2],
      [4, 1],
      [2, 1],
    ]);
  });

  it('counts what is finished, its head too', () => {
    const bundle = toBundle(
      node(1, {
        status: 'done',
        children: [node(2, { status: 'wontfix' }), node(3, { status: 'partial' })],
      }),
    );
    expect([bundle.finished, bundle.total]).toEqual([2, 3]);
  });

  it('names the crates that two of its findings have', () => {
    const bundle = toBundle(
      node(1, {
        crates: ['scx-ssi', 'scx-mass'],
        children: [node(2, { crates: ['scx-ssi'] }), node(3, { crates: ['scx-lab', 'scx-mass'] })],
      }),
    );
    expect(bundle.crates).toEqual(['scx-mass', 'scx-ssi']);
  });
});

describe('the bundles to show', () => {
  const roots = [
    node(1, { status: 'done', children: [node(2)] }),
    node(3, { status: 'done', children: [node(4, { status: 'done' })] }),
    node(5),
    node(6, { status: 'wontfix' }),
  ];

  it('are those with something left to do, unless all are asked for', () => {
    const some = sortOut(roots, false);
    expect(some.bundles.map((b) => b.head.number)).toEqual([1]);
    expect(some.alone.map((m) => m.number)).toEqual([5]);
    const all = sortOut(roots, true);
    expect(all.bundles.map((b) => b.head.number)).toEqual([1, 3]);
    expect(all.alone.map((m) => m.number)).toEqual([5, 6]);
  });

  it('are always asked for with their finished findings', () => {
    expect(bundlesRequest(false).params).toEqual({ include_resolved: true, bundled_only: true });
    expect(bundlesRequest(true).params).toEqual({ include_resolved: true, bundled_only: false });
  });
});
