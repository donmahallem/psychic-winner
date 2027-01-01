import { BreakpointObserver } from '@angular/cdk/layout';
import { httpResource } from '@angular/common/http';
import {
  Component,
  DOCUMENT,
  afterRenderEffect,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  untracked,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatChipsModule } from '@angular/material/chips';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { map } from 'rxjs';
import { injectAddress } from '../../core/address';
import {
  CODE_RELATIONS,
  CodeCrate,
  CodeIndexState,
  CodeRelation,
  CodeTree,
} from '../../core/models';
import { query } from '../../core/paging';
import { CommandLine } from '../../shared/command-line';
import { LoadState } from '../../shared/load-state';
import { When } from '../../shared/when';
import { crateIn, onNewIndex, placeOf, wayTo } from './browse-model';
import {
  Choices,
  MIDDLE,
  MOST_STEPS,
  TwoSides,
  Version,
  candidatesOf,
  emptyWords,
  grow,
  loadedPart,
  relationsFrom,
  relationsToAddress,
  sameCommit,
  shownWords,
  stepsFrom,
  stepsToAddress,
  treeRequest,
} from './code-model';
import { CodeChangesView } from './code-changes';
import { CodeTrail } from './code-trail';
import { CommitChoice } from './commit-choice';
import { commitWords, indexFor, toCommit } from './commit-model';
import { CrateList } from './crate-list';
import { CrateView } from './crate-view';
import { FileOutline } from './file-outline';
import { PictureLegend } from './picture-legend';
import { Stepper } from './stepper';
import { SymbolFacts } from './symbol-facts';
import { SymbolLine } from './symbol-line';
import { SymbolSearch } from './symbol-search';
import { TreeList } from './tree-list';
import { TreePicture } from './tree-picture';

const RELATION_NAME: Record<CodeRelation, string> = {
  calls: 'Calls',
  uses: 'Uses',
  implements: 'Implements',
};
/** How long to wait, in milliseconds, before asking again how far a load is. */
const LOOK_AGAIN = 1500;

interface Held {
  answer: CodeTree;
  choices: Choices;
}

/**
 * scx's code without its text: the crates, the files of one, the outline of a file, and for one
 * symbol a tree to both sides of what refers to it and what it refers to.
 */
@Component({
  selector: 'app-code-page',
  imports: [
    MatButtonModule,
    MatButtonToggleModule,
    MatChipsModule,
    MatSlideToggleModule,
    CodeChangesView,
    CodeTrail,
    CommandLine,
    CommitChoice,
    CrateList,
    CrateView,
    FileOutline,
    LoadState,
    PictureLegend,
    Stepper,
    SymbolFacts,
    SymbolLine,
    SymbolSearch,
    TreeList,
    TreePicture,
    When,
  ],
  templateUrl: './code-page.html',
  styleUrl: './code-page.scss',
  // The tree is as high as the window, a list as long as it needs to be
  host: { '[class.browsing]': "place() !== 'tree'" },
})
export class CodePage {
  // The address says what is shown. What is left out of it has its usual value.
  /** The symbol in the middle: its id, or a name that the tracker can find. */
  readonly at = input<string>();
  readonly up = input(stepsFrom(null), { transform: stepsFrom });
  readonly down = input(stepsFrom(null), { transform: stepsFrom });
  readonly kinds = input<string>();
  /** `0` leaves out the symbols from outside scx. */
  readonly outside = input<string>();
  /** `0` leaves out what is similar to the symbol in the middle. */
  readonly similar = input<string>();
  /** The commit whose code is shown, the newest without it, and the one to compare it with. */
  readonly commit = input<string>();
  readonly since = input<string>();
  /** `picture` or `list`; without it the width of the window decides. */
  readonly view = input<string>();

  // Without a symbol in the middle the page is a browser of the code
  readonly crate = input<string>();
  /** The path of a file, or the end of it. */
  readonly file = input<string>();
  /** What narrows a list of the browser, and the order of the crates. */
  readonly q = input<string>();
  readonly kind = input<string>();
  readonly sort = input<string>();
  readonly dir = input<string>();
  /** `1` narrows an outline to symbols with a similar one, and to new or changed ones. */
  readonly alike = input<string>();
  readonly changed = input<string>();
  /** `changes` shows what changed in the crate or the file: all, or one kind of it, in pages. */
  readonly show = input<string>();
  readonly change = input<string>();
  readonly page = input<string>();
  protected readonly place = computed(() => placeOf(this.at(), this.file(), this.crate()));
  protected readonly showsChanges = computed(
    () =>
      this.show() === 'changes' &&
      !!this.since() &&
      (this.place() === 'file' || this.place() === 'crate'),
  );
  /** Every question to the tracker carries it. */
  protected readonly version = computed<Version>(
    () => ({ commit: this.commit() || undefined, since: this.since() || undefined }),
    { equal: (a, b) => a.commit === b.commit && a.since === b.since },
  );

  private readonly document = inject(DOCUMENT);
  private readonly trail = viewChild(CodeTrail);
  protected readonly go = injectAddress();
  protected readonly mostSteps = MOST_STEPS;
  protected readonly allRelations = CODE_RELATIONS;
  protected readonly relationName = RELATION_NAME;
  protected readonly toAddress = stepsToAddress;

  protected readonly relations = computed(() => relationsFrom(this.kinds()));
  protected readonly withOutside = computed(() => this.outside() !== '0');
  protected readonly withSimilar = computed(() => this.similar() !== '0');
  private readonly asked = computed<Choices>(() => ({
    up: this.up(),
    down: this.down(),
    relations: this.relations(),
    outside: this.withOutside(),
    similar: this.withSimilar(),
  }));
  private readonly narrow = toSignal(
    inject(BreakpointObserver)
      .observe('(max-width: 699.98px)')
      .pipe(map((state) => state.matches)),
    { initialValue: false },
  );
  protected readonly asList = computed(() => {
    const view = this.view();
    return view === 'list' || (view !== 'picture' && this.narrow());
  });

  protected readonly index = httpResource<CodeIndexState>(() => '/api/code/index');
  /** All that are loaded, the newest commit first. */
  protected readonly indexes = computed(() =>
    this.index.hasValue() ? (this.index.value().indexes ?? []) : [],
  );
  /**
   * The index that was loaded last, for whatever has to ask again when there is a new one; nothing
   * as long as that is not known. Which commit is shown does not count: that is in the questions.
   */
  protected readonly indexId = computed(() => {
    if (!this.index.hasValue()) return undefined;
    const { current } = this.index.value();
    return current ? Math.max(current.id, ...this.indexes().map((one) => one.id)) : null;
  });
  /** The index of the commit that is shown, and of the one compared with. */
  protected readonly shownIndex = computed(() => indexFor(this.indexes(), this.commit()));
  protected readonly sinceIndex = computed(() =>
    this.since() ? indexFor(this.indexes(), this.since()) : null,
  );
  /** The one that is chosen, where there is a choice. */
  protected readonly chosenIndex = computed(() =>
    this.indexes().length > 1 ? this.shownIndex() : null,
  );
  /** A commit that the address names and that is not loaded, or nothing. */
  protected readonly missingCommit = computed(() => {
    if (!this.indexes().length) return '';
    if (this.commit() && !this.shownIndex()) return this.commit() ?? '';
    return this.since() && !this.sinceIndex() ? (this.since() ?? '') : '';
  });
  protected readonly commitWords = commitWords;
  /** Whether the index that is shown knows similar symbols, and if not, why not. */
  protected readonly hasPairs = computed(() => {
    const current = this.index.hasValue() ? this.index.value().current : null;
    return !!(this.shownIndex() ?? current)?.similar;
  });
  protected readonly similarNote = computed(() => {
    const current = this.index.hasValue() ? this.index.value().current : null;
    const isShown = !this.shownIndex() || this.shownIndex()?.id === current?.id;
    return isShown && !this.hasPairs() ? (current?.similar_note ?? '') : '';
  });
  /** The same for the scores of functions. */
  protected readonly hasScores = computed(() => {
    const current = this.index.hasValue() ? this.index.value().current : null;
    return !!(this.shownIndex() ?? current)?.metrics;
  });
  protected readonly scoresNote = computed(() => {
    const current = this.index.hasValue() ? this.index.value().current : null;
    const isShown = !this.shownIndex() || this.shownIndex()?.id === current?.id;
    return isShown && !this.hasScores() ? (current?.metrics_note ?? '') : '';
  });
  /** Loaded once for a commit: the search offers them on every place of the page. */
  protected readonly crates = httpResource<CodeCrate[]>(() => ({
    url: '/api/code/crates',
    params: query({ ...this.version() }),
  }));
  protected readonly allCrates = computed(() =>
    this.crates.hasValue() ? this.crates.value() : [],
  );
  private readonly health = httpResource<{ repo_head: string }>(() => '/api/health');
  protected readonly answer = httpResource<CodeTree>(() => {
    const at = this.at();
    return at ? treeRequest(at, this.asked(), this.version()) : undefined;
  });

  /**
   * The last answer with what it was asked for, kept while the next one loads, so that the
   * picture does not blink and its words belong to it.
   */
  private readonly held = linkedSignal<
    { now: CodeTree | undefined; none: boolean; choices: Choices },
    Held | undefined
  >({
    source: () => ({
      now: this.answer.hasValue() ? this.answer.value() : undefined,
      none: !this.at() || !!this.answer.error(),
      choices: this.asked(),
    }),
    computation: ({ now, none, choices }, before) => {
      if (none) return undefined;
      return now ? { answer: now, choices } : before?.value;
    },
  });
  protected readonly tree = computed(() => {
    const held = this.held();
    return held ? grow(held.answer) : null;
  });
  protected readonly choices = computed(() => this.held()?.choices ?? this.asked());

  /** The symbol whose facts are shown. A new middle takes its place; more steps leave it. */
  protected readonly chosen = linkedSignal<TwoSides | null, string>({
    source: this.tree,
    computation: (tree, before) => {
      const same = before?.source?.middle.symbol.id === tree?.middle.symbol.id;
      return before && same && tree?.all.has(before.value) ? before.value : MIDDLE;
    },
  });
  protected readonly chosenTwig = computed(() => this.tree()?.all.get(this.chosen()) ?? null);

  protected readonly candidates = computed(() => candidatesOf(this.answer.error()));
  protected readonly noIndex = computed(
    () => this.index.hasValue() && this.index.value().current === null,
  );
  /** How far the load is that runs, or nothing. */
  protected readonly loadingIndex = computed(() => {
    const loading = this.index.hasValue() ? this.index.value().loading : null;
    return loading ? `${loadedPart(loading)}%` : '';
  });
  protected readonly failedIndex = computed(() =>
    this.index.hasValue() ? this.index.value().failed : null,
  );
  /** Which index the page shows: that of the tree, or before there is one the current. */
  protected readonly built = computed(
    () => this.held()?.answer.index ?? (this.index.hasValue() ? this.index.value().current : null),
  );
  /** The commit of the clone, where the newest index is of another one. */
  protected readonly newer = computed(() => {
    // Of an older commit the page says that it is not the newest
    if (this.commit() && this.shownIndex()?.id !== indexFor(this.indexes(), undefined)?.id) {
      return '';
    }
    const head = this.health.hasValue() ? this.health.value().repo_head : '';
    return sameCommit(head, this.built()?.commit) ? '' : head;
  });

  /** Where one is, for the trail. An address may hold only the end of a path or of an id. */
  protected readonly path = linkedSignal(() => this.file() ?? '');
  protected readonly where = computed(() => {
    switch (this.place()) {
      case 'tree': {
        const middle = this.tree()?.middle.symbol;
        return {
          crate: middle?.crate ?? '',
          file: middle?.path ?? '',
          symbol: middle?.name ?? this.at() ?? '',
        };
      }
      case 'file':
        return { crate: crateIn(this.path()), file: this.path(), symbol: '' };
      default:
        return { crate: this.crate() ?? '', file: '', symbol: '' };
    }
  });

  protected readonly shown = computed(() => {
    const tree = this.tree();
    return tree ? shownWords(tree, this.choices()) : '';
  });
  /** Why a side is empty. The list says it at the side itself. */
  protected readonly empty = computed(() => {
    const tree = this.tree();
    const choices = this.choices();
    if (!tree) return [];
    return (['up', 'down'] as const)
      .filter((side) => choices[side])
      .map((side) => emptyWords(tree, side, choices))
      .filter(Boolean);
  });

  constructor() {
    // While an index is being loaded, the page asks how far it is until it is done
    effect((onCleanup) => {
      if (!this.index.hasValue() || !this.index.value().loading) return;
      const timer = setTimeout(() => this.index.reload(), LOOK_AGAIN);
      onCleanup(() => clearTimeout(timer));
    });

    // The tree, and the crates, may be others in a new index
    onNewIndex(this.indexId, () => {
      this.crates.reload();
      if (this.at()) this.answer.reload();
    });

    // What was pressed to come here is mostly gone, and the focus with it. It goes to the end of
    // the trail then: that says where one is, and what is there follows it.
    const { document } = this;
    let before: string | undefined;
    afterRenderEffect(() => {
      const changes = this.showsChanges() ? ' changes' : '';
      const here = (this.at() || this.file() || this.crate() || '') + changes;
      const moved = before !== undefined && before !== here;
      before = here;
      const lost = !document.activeElement || document.activeElement === document.body;
      if (moved && lost) untracked(() => this.trail()?.focus());
    });
  }

  /** Each symbol put in the middle is a step that the back button takes back. */
  protected open(id: string): void {
    if (id !== this.at()) this.go(wayTo({ at: id }), 'step');
  }

  protected openCrate(crate: string): void {
    this.go(wayTo({ crate }), 'step');
  }

  protected putInMiddle(key: string): void {
    const twig = this.tree()?.all.get(key);
    if (twig && twig.key !== MIDDLE) this.open(twig.symbol.id);
  }

  /** Shows a loaded commit in place of one that is not, without a comparison. */
  protected showCommit(id: number): void {
    this.go({ ...toCommit(this.indexes(), id, null), since: null });
  }

  protected setRelations(chosen: string[]): void {
    this.go({ kinds: relationsToAddress(chosen) });
  }
}
