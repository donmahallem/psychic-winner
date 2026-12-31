import { GraphEdge, GraphNode, NodeKind, NodeWithNeighbours, Way } from '../../core/models';

export const edgeKey = (e: GraphEdge): string => `${e.source}|${e.kind}|${e.target}`;

/** Neighbours of a node are put on the map by themselves up to this many. */
export const ADD_BY_ITSELF = 40;

export interface View {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

/** The edges of a node with its neighbours, as the graph has them. */
export function edgesOf(detail: NodeWithNeighbours): GraphEdge[] {
  const me = detail.node.id;
  return detail.neighbours.map((n) => ({
    source: n.direction === 'out' ? me : n.node.id,
    target: n.direction === 'out' ? n.node.id : me,
    kind: n.kind,
    note: n.note,
  }));
}

/**
 * What is on the map: the part of the graph that was loaded, and what a walk added to it.
 * It holds no positions and draws nothing, so it can be tested without a canvas.
 */
export class MapModel {
  private readonly nodes = new Map<string, GraphNode>();
  private readonly edges = new Map<string, GraphEdge>();

  get size(): number {
    return this.nodes.size;
  }

  has(id: string): boolean {
    return this.nodes.has(id);
  }

  get(id: string): GraphNode | undefined {
    return this.nodes.get(id);
  }

  reset(graph?: View): void {
    this.nodes.clear();
    this.edges.clear();
    if (graph) this.add(graph.nodes, graph.edges);
  }

  /** Adds nodes and the edges whose two ends are then on the map. Says how many nodes are new. */
  add(nodes: readonly GraphNode[], edges: readonly GraphEdge[]): number {
    let fresh = 0;
    for (const node of nodes) {
      if (!this.nodes.has(node.id)) fresh += 1;
      // A newer answer knows the node better (its state may have changed)
      this.nodes.set(node.id, { ...this.nodes.get(node.id), ...node });
    }
    for (const edge of edges) {
      if (this.nodes.has(edge.source) && this.nodes.has(edge.target)) {
        this.edges.set(edgeKey(edge), edge);
      }
    }
    return fresh;
  }

  /**
   * Puts a node and its neighbours on the map. A node with very many neighbours that are not
   * there yet (a crate) brings none of them unless `all` is set. Returns how many were left out.
   */
  visit(detail: NodeWithNeighbours, all = false): number {
    const missing = detail.neighbours.filter((n) => !this.nodes.has(n.node.id));
    const bring = all || missing.length <= ADD_BY_ITSELF;
    const neighbours = detail.neighbours
      .filter((n) => bring || this.nodes.has(n.node.id))
      .map((n) => n.node);
    this.add([detail.node, ...neighbours], edgesOf(detail));
    return bring ? 0 : missing.length;
  }

  /** Puts a way between two nodes on the map and names its nodes and edges. */
  lay(way: Way): { nodes: Set<string>; edges: Set<string> } {
    this.add(way.nodes, way.edges);
    return { nodes: new Set(way.nodes.map((n) => n.id)), edges: new Set(way.edges.map(edgeKey)) };
  }

  /** The nodes one step away from `id`, among what is on the map. */
  near(id: string): Set<string> {
    const out = new Set<string>();
    for (const edge of this.edges.values()) {
      if (edge.source === id) out.add(edge.target);
      else if (edge.target === id) out.add(edge.source);
    }
    return out;
  }

  /** The nodes of the kinds that are shown, with the edges between them. */
  view(kinds: ReadonlySet<NodeKind>, always?: string | null): View {
    const shown = new Set<string>();
    const nodes: GraphNode[] = [];
    for (const node of this.nodes.values()) {
      if (kinds.has(node.type) || node.id === always) {
        shown.add(node.id);
        nodes.push(node);
      }
    }
    const edges = [...this.edges.values()].filter(
      (e) => shown.has(e.source) && shown.has(e.target),
    );
    return { nodes, edges };
  }

  /** Values of findings on the map, most frequent first: for the choice of crate and of tag. */
  inUse(field: 'crates' | 'tags'): string[] {
    const count = new Map<string, number>();
    for (const node of this.nodes.values()) {
      if (node.type !== 'finding') continue;
      for (const value of node[field]) count.set(value, (count.get(value) ?? 0) + 1);
    }
    return [...count.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([v]) => v);
  }
}

/** A walk: the nodes that were visited, in order. The same node is not written twice in a row. */
export function step(trail: readonly string[], id: string, keep = 14): string[] {
  if (trail.at(-1) === id) return [...trail];
  return [...trail, id].slice(-keep);
}

const KINDS: readonly NodeKind[] = ['finding', 'file', 'pr', 'lead', 'crate'];
export const SHOWN_AT_FIRST: readonly NodeKind[] = ['finding', 'file', 'pr'];

/** The kinds named in the address (`show=finding,pr`); without it, the ones shown at first. */
export function kindsFrom(show: string | undefined): NodeKind[] {
  if (show == null) return [...SHOWN_AT_FIRST];
  const named = show.split(',').filter((k): k is NodeKind => KINDS.includes(k as NodeKind));
  return KINDS.filter((k) => named.includes(k));
}

export function kindsToText(kinds: readonly NodeKind[]): string | null {
  const ordered = KINDS.filter((k) => kinds.includes(k));
  return ordered.join(',') === SHOWN_AT_FIRST.join(',') ? null : ordered.join(',');
}
