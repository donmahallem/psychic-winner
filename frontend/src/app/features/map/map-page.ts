import { BreakpointObserver } from '@angular/cdk/layout';
import { HttpErrorResponse, httpResource } from '@angular/common/http';
import {
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatChipsModule } from '@angular/material/chips';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatSidenavModule } from '@angular/material/sidenav';
import { MatTooltipModule } from '@angular/material/tooltip';
import { map } from 'rxjs';
import { AddressChange, injectAddress } from '../../core/address';
import { Api } from '../../core/api';
import { Notify, explain } from '../../core/errors';
import { KIND_NAME, State, pullUrl } from '../../core/look';
import { Graph, GraphNode, NODE_KINDS, NodeKind, NodeWithNeighbours, Way } from '../../core/models';
import { query } from '../../core/paging';
import { Glyph } from '../../shared/glyph';
import { MapModel, kindsFrom, kindsToText, step } from './map-model';
import { NodePanel } from './node-panel';
import { PLATE, Plate } from './plate';

const LEGEND: readonly { state: State; words: string }[] = [
  { state: 'open', words: 'open' },
  { state: 'review', words: 'in review' },
  { state: 'partial', words: 'partly done' },
  { state: 'blocked', words: 'blocked' },
  { state: 'done', words: 'done' },
  { state: 'off', words: 'closed' },
];

/** The map of relations: findings, files, pull requests, leads and crates, to walk through. */
@Component({
  selector: 'app-map-page',
  imports: [
    MatButtonModule,
    MatButtonToggleModule,
    MatChipsModule,
    MatFormFieldModule,
    MatIconModule,
    MatProgressBarModule,
    MatSelectModule,
    MatSidenavModule,
    MatTooltipModule,
    Glyph,
    NodePanel,
  ],
  templateUrl: './map-page.html',
  styleUrl: './map-page.scss',
})
export class MapPage {
  // The address says what is shown, so that a view can be sent to somebody, or to an agent.
  /** The chosen node. */
  readonly at = input<string>();
  /** Only what is around this node is on the map, `depth` steps far. */
  readonly around = input<string>();
  readonly depth = input(2, {
    transform: (v: unknown) => Math.min(Math.max(Math.trunc(Number(v)) || 2, 1), 4),
  });
  readonly show = input<string>();
  readonly status = input<string>();
  readonly crate = input<string>();
  readonly tag = input<string>();
  readonly files = input<string>();
  readonly clashes = input<string>();
  readonly flat = input<string>();

  protected readonly go = injectAddress();
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);
  private readonly loadPlate = inject(PLATE);
  private readonly model = new MapModel();
  private readonly host = viewChild.required<ElementRef<HTMLElement>>('plate');
  private readonly plate = signal<Plate | null>(null);
  /** Counts the changes of the model, which is no signal itself. */
  private readonly drawn = signal(0);
  private held: Graph | undefined;
  private wantAll = '';

  protected readonly kinds = NODE_KINDS;
  protected readonly kindName = KIND_NAME;
  protected readonly legend = LEGEND;
  protected readonly depths = [1, 2, 3] as const;

  protected readonly shown = computed(() => new Set(kindsFrom(this.show())));
  protected readonly everything = computed(() => this.status() === 'all');
  protected readonly fileChoice = computed(() => (this.files() === 'all' ? 'all' : 'shared'));
  protected readonly isFlat = computed(() => this.flat() === '1');

  protected readonly graph = httpResource<Graph>(() => {
    const around = this.around();
    const params = around
      ? query({ center: around, depth: this.depth() })
      : query({
          types: [...this.shown()],
          status: this.everything() ? 'all' : null,
          crate: this.crate(),
          tag: this.tag(),
          files: this.fileChoice() === 'shared' ? null : this.fileChoice(),
          clashes: this.clashes() === '1' || null,
        });
    return { url: '/api/graph', params };
  });

  protected readonly detail = httpResource<NodeWithNeighbours>(() => {
    const id = this.at();
    return id ? { url: '/api/graph/node', params: { id } } : undefined;
  });

  /**
   * The two answers, or nothing while they load and after they failed. A resource throws when
   * its value is read after a failure, so nothing here reads `value()` without asking first.
   */
  protected readonly loaded = computed(() =>
    this.graph.hasValue() ? this.graph.value() : undefined,
  );
  protected readonly node = computed(() =>
    this.detail.hasValue() ? this.detail.value() : undefined,
  );

  protected readonly chosen = computed(() => (this.at() ? (this.node()?.node.id ?? null) : null));
  /** A pull request that was asked for and that the tracker does not have: `#N` may be an issue. */
  protected readonly unknownPull = computed(() => {
    const error = this.detail.error();
    const number = /^PR(\d+)$/i.exec(this.at() ?? '')?.[1];
    if (!number || !(error instanceof HttpErrorResponse) || error.status !== 404) return null;
    return { number: Number(number), url: pullUrl(Number(number)) };
  });
  protected readonly leftOut = signal(0);
  protected readonly way = signal<Way | null>(null);
  protected readonly wayBusy = signal(false);
  protected readonly trail = signal<GraphNode[]>([]);
  protected readonly noWebgl = signal('');
  protected readonly crates = signal<string[]>([]);
  protected readonly tags = signal<string[]>([]);

  protected readonly view = computed(() => {
    this.drawn();
    return this.model.view(this.shown(), this.chosen());
  });
  protected readonly failure = computed(() => {
    const error = this.graph.error() ?? this.detail.error();
    return error ? explain(error) : '';
  });
  protected readonly summary = computed(() => {
    const { nodes, edges } = this.view();
    return `Map of ${nodes.length} nodes and ${edges.length} connections. The search field above and the list of connections of a node walk it without the picture.`;
  });
  protected readonly narrow = toSignal(
    inject(BreakpointObserver)
      .observe('(max-width: 60rem)')
      .pipe(map((state) => state.matches)),
    { initialValue: false },
  );

  constructor() {
    // What was loaded, and what the walk brought, goes into the model.
    effect(() => {
      const graph = this.loaded();
      const detail = this.at() ? this.node() : undefined;
      const way = this.way();
      untracked(() => {
        if (graph && graph !== this.held) {
          this.held = graph;
          this.model.reset(graph);
          this.offer();
        }
        if (!graph) return;
        if (detail) {
          this.leftOut.set(this.model.visit(detail, this.wantAll === detail.node.id));
          this.trail.update((trail) => {
            const ids = step(
              trail.map((n) => n.id),
              detail.node.id,
            );
            return ids.map((id) => this.model.get(id) ?? detail.node);
          });
        }
        if (way?.found) this.model.lay(way);
        this.drawn.update((n) => n + 1);
      });
    });

    // The model goes onto the plate.
    effect(() => {
      const plate = this.plate();
      if (!plate) return;
      const { nodes, edges } = this.view();
      const chosen = this.chosen();
      const way = this.way();
      untracked(() => {
        plate.show(nodes, edges);
        plate.mark({
          chosen,
          near: chosen ? this.model.near(chosen) : new Set(),
          wayNodes: new Set(way?.found ? way.nodes.map((n) => n.id) : []),
          wayEdges: new Set(
            way?.found ? way.edges.map((e) => `${e.source}|${e.kind}|${e.target}`) : [],
          ),
        });
      });
    });

    effect(() => {
      const plate = this.plate();
      const chosen = this.chosen();
      this.drawn();
      if (plate && chosen) untracked(() => this.lookAt(plate, chosen));
    });

    effect(() => this.plate()?.dimensions(this.isFlat() ? 2 : 3));

    const destroyRef = inject(DestroyRef);
    afterNextRender(async () => {
      const host = this.host().nativeElement;
      let alive = true;
      destroyRef.onDestroy(() => (alive = false));
      try {
        const make = await this.loadPlate();
        if (!alive) return;
        const plate = make(host, { pick: (id) => this.choose(id) });
        const watch = new ResizeObserver(([entry]) =>
          plate.resize(entry.contentRect.width, entry.contentRect.height),
        );
        watch.observe(host);
        destroyRef.onDestroy(() => {
          watch.disconnect();
          plate.destroy();
        });
        this.plate.set(plate);
      } catch (error) {
        this.noWebgl.set(explain(error));
      }
    });
  }

  /** Chooses a node, or none. Each choice is a step in the history of the browser. */
  protected choose(id: string | null): void {
    // What the address asks for counts too: a node that did not load must still be closable
    if (id === (this.chosen() ?? this.at() ?? null)) return;
    this.go({ at: id }, 'step');
  }

  /** The chips name the kinds of node, and with `others` the pull requests of other people. */
  protected setKinds(chosen: string[]): void {
    const kinds = chosen.filter((k): k is NodeKind => k !== 'others');
    const change: AddressChange = { show: kindsToText(kinds) };
    if (!this.around()) change['clashes'] = chosen.includes('others') ? 1 : null;
    this.go(change);
  }

  protected onlyAround(id: string): void {
    this.go({ around: id, depth: 2, at: id }, 'step');
  }

  protected bringAll(): void {
    const detail = this.node();
    if (!detail) return;
    this.wantAll = detail.node.id;
    this.leftOut.set(this.model.visit(detail, true));
    this.drawn.update((n) => n + 1);
  }

  protected findWay(to: string): void {
    const from = this.chosen();
    if (!from) return;
    this.wayBusy.set(true);
    this.api.way(from, to).subscribe({
      next: (way) => {
        this.wayBusy.set(false);
        this.way.set(way);
      },
      error: (error: unknown) => {
        this.wayBusy.set(false);
        this.notify.failed('The way was not found', error);
      },
    });
  }

  protected fit(): void {
    this.plate()?.fit();
  }

  protected nameOf(node: GraphNode): string {
    return node.type === 'file' || node.type === 'crate' ? node.label : node.id;
  }

  /** The crates and tags to choose from: all that were seen on the map so far. */
  private offer(): void {
    const merge = (had: string[], now: string[]) => [...new Set([...had, ...now])];
    this.crates.update((had) => merge(had, this.model.inUse('crates')).sort());
    this.tags.update((had) => merge(had, this.model.inUse('tags')).sort());
  }

  /** Moves the view to a node, once the layout has given it a place. */
  private lookAt(plate: Plate, id: string, tries = 20): void {
    requestAnimationFrame(() => {
      if (this.chosen() !== id) return;
      if (tries > 0 && !this.model.has(id)) this.lookAt(plate, id, tries - 1);
      else plate.goTo(id);
    });
  }
}
