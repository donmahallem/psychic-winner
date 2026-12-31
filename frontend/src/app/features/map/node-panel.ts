import { Component, computed, input, output, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { RouterLink } from '@angular/router';
import { KIND_NAME, edgePhrase, stateOf, stateWords } from '../../core/look';
import { GraphEdge, GraphNode, Neighbour, NodeWithNeighbours, Way } from '../../core/models';
import { CommandLine } from '../../shared/command-line';
import { Glyph } from '../../shared/glyph';
import { Jump } from '../../shared/jump';
import { StateTag } from '../../shared/state-tag';

interface Group {
  key: string;
  phrase: string;
  all: Neighbour[];
  shown: Neighbour[];
}

interface Step {
  node: GraphNode;
  /** How the way got here from the node before. */
  by: string;
}

const AT_FIRST = 12;

/** Everything about the chosen node, and the list of its connections to walk on from. */
@Component({
  selector: 'app-node-panel',
  imports: [
    MatButtonModule,
    MatIconModule,
    MatProgressBarModule,
    RouterLink,
    CommandLine,
    Glyph,
    Jump,
    StateTag,
  ],
  templateUrl: './node-panel.html',
  styleUrl: './node-panel.scss',
})
export class NodePanel {
  readonly detail = input.required<NodeWithNeighbours>();
  /** Neighbours that are not on the map, because there are very many. */
  readonly leftOut = input(0);
  readonly way = input<Way | null>(null);
  readonly wayBusy = input(false);

  readonly walk = output<string>();
  readonly bringAll = output<void>();
  readonly around = output<string>();
  readonly findWay = output<string>();
  readonly clearWay = output<void>();
  readonly closed = output<void>();

  private readonly opened = signal<ReadonlySet<string>>(new Set());

  protected readonly node = computed(() => this.detail().node);
  protected readonly kind = computed(() => KIND_NAME[this.node().type].one);
  protected readonly state = computed(() => stateWords(this.node()));
  protected readonly stateName = computed(() => stateOf(this.node()));
  protected readonly name = computed(() => {
    const node = this.node();
    return node.type === 'file' || node.type === 'crate' ? node.label : node.id;
  });
  protected readonly command = computed(() => `python cli.py neighbors ${this.node().id}`);

  protected readonly groups = computed<Group[]>(() => {
    const opened = this.opened();
    const groups = new Map<string, Group>();
    for (const n of this.detail().neighbours) {
      const key = `${n.kind}|${n.direction}`;
      let group = groups.get(key);
      if (!group) {
        group = { key, phrase: edgePhrase(n.kind, n.direction), all: [], shown: [] };
        groups.set(key, group);
      }
      group.all.push(n);
    }
    for (const group of groups.values()) {
      group.shown = opened.has(group.key) ? group.all : group.all.slice(0, AT_FIRST);
    }
    return [...groups.values()];
  });

  protected readonly steps = computed<Step[]>(() => {
    const way = this.way();
    if (!way?.found) return [];
    return way.nodes.map((node, i) => ({
      node,
      by: i === 0 ? '' : this.by(way.edges[i - 1], way.nodes[i - 1].id),
    }));
  });

  protected nameOf(node: GraphNode): string {
    return node.type === 'file' || node.type === 'crate' ? node.label : node.id;
  }

  protected words(node: GraphNode): string {
    return stateWords(node);
  }

  protected showAll(key: string): void {
    this.opened.update((had) => new Set(had).add(key));
  }

  private by(edge: GraphEdge, from: string): string {
    return edgePhrase(edge.kind, edge.source === from ? 'out' : 'in').toLowerCase();
  }
}
