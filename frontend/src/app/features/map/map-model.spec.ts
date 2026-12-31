import { FileNode, FindingNode, GraphEdge, GraphNode, NodeWithNeighbours } from '../../core/models';
import { MapModel, edgesOf, kindsFrom, kindsToText, step } from './map-model';

const finding = (n: number, over: Partial<FindingNode> = {}): FindingNode => ({
  id: `F${n}`,
  type: 'finding',
  label: `F${n}`,
  title: `Finding ${n}`,
  number: n,
  status: 'open',
  severity: 'medium',
  tags: ['bug'],
  crates: ['scx-make'],
  heat: 30,
  blocked: false,
  active: true,
  claimed_by: '',
  legacy_id: '',
  degree: 2,
  ...over,
});

const file = (path: string): FileNode => ({
  id: `file:${path}`,
  type: 'file',
  label: path.split('/').at(-1) ?? path,
  title: path,
  path,
  crate: 'scx-make',
  degree: 2,
});

const edge = (source: string, kind: GraphEdge['kind'], target: string): GraphEdge => ({
  source,
  target,
  kind,
  note: '',
});

function around(node: GraphNode, out: GraphNode[], into: GraphNode[] = []): NodeWithNeighbours {
  return {
    node,
    neighbours: [
      ...out.map((n) => ({
        kind: 'touches' as const,
        direction: 'out' as const,
        note: '',
        node: n,
      })),
      ...into.map((n) => ({
        kind: 'depends_on' as const,
        direction: 'in' as const,
        note: 'first',
        node: n,
      })),
    ],
    counts: {},
  };
}

describe('MapModel', () => {
  it('keeps an edge only when both of its ends are on the map', () => {
    const map = new MapModel();
    const fresh = map.add(
      [finding(1), file('a.rs')],
      [edge('F1', 'touches', 'file:a.rs'), edge('F1', 'related', 'F2')],
    );
    expect(fresh).toBe(2);
    expect(map.view(new Set(['finding', 'file'])).edges).toEqual([
      edge('F1', 'touches', 'file:a.rs'),
    ]);
    // The same again adds nothing, and an edge is held once
    expect(map.add([finding(1)], [edge('F1', 'touches', 'file:a.rs')])).toBe(0);
    expect(map.view(new Set(['finding', 'file'])).edges).toHaveLength(1);
  });

  it('shows the kinds that are asked for, and the edges between them', () => {
    const map = new MapModel();
    map.add(
      [finding(1), finding(2), file('a.rs')],
      [edge('F1', 'touches', 'file:a.rs'), edge('F2', 'depends_on', 'F1')],
    );
    const onlyFindings = map.view(new Set(['finding']));
    expect(onlyFindings.nodes.map((n) => n.id)).toEqual(['F1', 'F2']);
    expect(onlyFindings.edges).toEqual([edge('F2', 'depends_on', 'F1')]);
    // The chosen node stays, whatever its kind
    expect(map.view(new Set(['finding']), 'file:a.rs').nodes).toHaveLength(3);
    expect(map.near('F1')).toEqual(new Set(['file:a.rs', 'F2']));
  });

  it('brings the neighbours of a visited node, with the edges the right way round', () => {
    const map = new MapModel();
    map.add([finding(1)], []);
    const detail = around(finding(1), [file('a.rs')], [finding(2)]);
    expect(edgesOf(detail)).toEqual([
      edge('F1', 'touches', 'file:a.rs'),
      { ...edge('F2', 'depends_on', 'F1'), note: 'first' },
    ]);
    expect(map.visit(detail)).toBe(0);
    expect(map.size).toBe(3);
  });

  it('leaves the neighbours of a hub off the map until they are asked for', () => {
    const map = new MapModel();
    const many = Array.from({ length: 60 }, (_, i) => finding(i + 10));
    map.add([many[0]], []);
    const hub = around(file('lib.rs'), many);
    expect(map.visit(hub)).toBe(59);
    // The hub itself and its edge to what was there already
    expect(map.size).toBe(2);
    expect(map.near('file:lib.rs')).toEqual(new Set(['F10']));
    expect(map.visit(hub, true)).toBe(0);
    expect(map.size).toBe(61);
  });

  it('lays a way on the map and names its parts', () => {
    const map = new MapModel();
    const way = map.lay({
      found: true,
      from: 'F1',
      to: 'F2',
      length: 2,
      nodes: [finding(1), file('a.rs'), finding(2)],
      edges: [edge('F1', 'touches', 'file:a.rs'), edge('F2', 'touches', 'file:a.rs')],
      steps: [],
    });
    expect(way.nodes).toEqual(new Set(['F1', 'file:a.rs', 'F2']));
    expect(way.edges).toEqual(new Set(['F1|touches|file:a.rs', 'F2|touches|file:a.rs']));
    expect(map.size).toBe(3);
  });

  it('counts the crates and tags of the findings on the map', () => {
    const map = new MapModel();
    map.add(
      [finding(1), finding(2, { crates: ['scx-blend', 'scx-make'], tags: ['perf'] }), file('a')],
      [],
    );
    expect(map.inUse('crates')).toEqual(['scx-make', 'scx-blend']);
    expect(map.inUse('tags')).toEqual(['bug', 'perf']);
  });

  it('takes a newer answer for a node it holds', () => {
    const map = new MapModel();
    map.add([finding(1)], []);
    map.add([finding(1, { status: 'done' })], []);
    expect((map.get('F1') as FindingNode).status).toBe('done');
  });
});

describe('the walk and the address', () => {
  it('writes a node once when it is visited twice in a row', () => {
    expect(step(['F1'], 'F1')).toEqual(['F1']);
    expect(step(['F1'], 'F2')).toEqual(['F1', 'F2']);
    expect(step(['F1', 'F2', 'F3'], 'F4', 3)).toEqual(['F2', 'F3', 'F4']);
  });

  it('reads the kinds to show from the address', () => {
    expect(kindsFrom(undefined)).toEqual(['finding', 'file', 'pr']);
    expect(kindsFrom('crate,finding,nonsense')).toEqual(['finding', 'crate']);
    expect(kindsFrom('')).toEqual([]);
    expect(kindsToText(['pr', 'finding', 'file'])).toBeNull();
    expect(kindsToText(['finding', 'lead'])).toBe('finding,lead');
  });
});
