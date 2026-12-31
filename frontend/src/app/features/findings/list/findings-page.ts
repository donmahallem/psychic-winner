import { BreakpointObserver } from '@angular/cdk/layout';
import { NgTemplateOutlet } from '@angular/common';
import { httpResource } from '@angular/common/http';
import {
  Component,
  ElementRef,
  computed,
  inject,
  input,
  linkedSignal,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatChipsModule } from '@angular/material/chips';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatPaginatorModule, PageEvent } from '@angular/material/paginator';
import { MatSelectModule } from '@angular/material/select';
import { MatSortModule, Sort } from '@angular/material/sort';
import { MatTableModule } from '@angular/material/table';
import { RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { injectAddress } from '../../../core/address';
import { findingState, findingWords } from '../../../core/look';
import {
  FINDING_STATUSES,
  FindingStatus,
  FindingSummary,
  SEVERITIES,
  Stats,
  UNFINISHED,
} from '../../../core/models';
import { PAGE_SIZES, totalOf } from '../../../core/paging';
import { Glyph } from '../../../shared/glyph';
import { LoadState } from '../../../shared/load-state';
import { MapLink } from '../../../shared/map-link';
import { PullLink } from '../../../shared/pull-link';
import { Ref } from '../../../shared/ref';
import { SearchField } from '../../../shared/search-field';
import { When } from '../../../shared/when';
import { Room, Row, columnsFor, rowOf } from './finding-row';
import { FindingStanding } from './finding-standing';
import {
  AT_FIRST,
  ORDERS,
  Option,
  SORT_KEYS,
  USUAL_DIR,
  View,
  addressChange,
  crateOptions,
  looseningsOf,
  optionsOf,
  orderKey,
  presetOf,
  rangeWords,
  requestOf,
  viewFrom,
} from './findings-view';

/** What was loaded last, with the view it was loaded for. */
interface Held {
  findings: FindingSummary[];
  total: number;
  view: View;
}

interface Filter {
  label: string;
  /** Stands above the options and says what their numbers count. */
  about: string;
  chosen: readonly string[];
  options: Option[];
  change: (values: string[]) => Partial<View>;
}

const NARROW = '(max-width: 50rem)';
const MIDDLE = '(max-width: 80rem)';

/** The list of findings: paged, sorted and filtered by the tracker, all of it in the address. */
@Component({
  selector: 'app-findings-page',
  imports: [
    MatButtonModule,
    MatButtonToggleModule,
    MatCheckboxModule,
    MatChipsModule,
    MatFormFieldModule,
    MatIconModule,
    MatPaginatorModule,
    MatSelectModule,
    MatSortModule,
    MatTableModule,
    NgTemplateOutlet,
    RouterLink,
    FindingStanding,
    Glyph,
    LoadState,
    MapLink,
    PullLink,
    Ref,
    SearchField,
    When,
  ],
  templateUrl: './findings-page.html',
  styleUrl: './findings-page.scss',
})
export class FindingsPage {
  // The query parameters of the address, see `viewFrom`
  readonly q = input<string>();
  readonly status = input<string>();
  readonly severity = input<string>();
  readonly tag = input<string>();
  readonly crate = input<string>();
  readonly unblocked = input<string>();
  readonly stale = input<string>();
  readonly sort = input<string>();
  readonly dir = input<string>();
  readonly page = input<string>();
  readonly size = input<string>();

  private readonly address = injectAddress();
  private readonly search = viewChild(SearchField);
  private readonly countLine = viewChild<ElementRef<HTMLElement>>('countLine');

  protected readonly orders = ORDERS;
  protected readonly usualDir = USUAL_DIR;
  protected readonly pageSizes = [...PAGE_SIZES];
  protected readonly numberOf = (_: number, row: Row): number => row.number;

  protected readonly view = computed(() =>
    viewFrom({
      q: this.q(),
      status: this.status(),
      severity: this.severity(),
      tag: this.tag(),
      crate: this.crate(),
      unblocked: this.unblocked(),
      stale: this.stale(),
      sort: this.sort(),
      dir: this.dir(),
      page: this.page(),
      size: this.size(),
    }),
  );

  protected readonly list = httpResource<FindingSummary[]>(() => ({
    url: '/api/findings',
    params: requestOf(this.view()),
  }));
  protected readonly stats = httpResource<Stats>(() => '/api/stats');

  /** A new request empties the resource; the rows from before stay until the new ones are in. */
  protected readonly held = linkedSignal<Held | undefined, Held | undefined>({
    source: () => {
      if (!this.list.hasValue()) return undefined;
      const findings = this.list.value();
      const total = totalOf(this.list.headers(), findings.length);
      return { findings, total, view: this.view() };
    },
    computation: (now, before) => now ?? before?.value,
  });
  protected readonly rows = computed(() => this.held()?.findings.map(rowOf) ?? []);
  protected readonly range = computed(() => {
    const held = this.held();
    if (!held) return '';
    return rangeWords(held.findings.length, held.total, held.view.window, held.view);
  });
  protected readonly counts = computed(() =>
    this.stats.hasValue() ? this.stats.value() : undefined,
  );

  protected readonly states = computed(() => {
    const chosen = new Set(this.view().statuses);
    const counts = this.counts();
    return FINDING_STATUSES.map((status) => ({
      status,
      state: findingState(status),
      words: findingWords(status),
      chosen: chosen.has(status),
      count: counts ? (counts.by_status[status] ?? 0) : null,
    }));
  });
  protected readonly preset = computed(() => presetOf(this.view()));

  protected readonly filters = computed<Filter[]>(() => {
    const view = this.view();
    const counts = this.counts();
    const tags = Object.entries(counts?.by_tag ?? {}).sort(([a], [b]) => a.localeCompare(b));
    return [
      {
        label: 'Severity',
        about: 'Most severe first',
        chosen: view.severities,
        options: SEVERITIES.map((value) => ({ value, count: null })),
        change: (values) => ({ severities: SEVERITIES.filter((s) => values.includes(s)) }),
      },
      {
        label: 'Tags',
        about: 'With the number of all findings',
        chosen: view.tags,
        options: optionsOf(tags, view.tags),
        change: (values) => ({ tags: values }),
      },
      {
        label: 'Crates',
        about: 'With the number of unfinished findings',
        chosen: view.crates,
        options: crateOptions(counts?.crates_all ?? [], view.crates),
        change: (values) => ({ crates: values }),
      },
    ];
  });

  protected readonly loosenings = computed(() => looseningsOf(this.view()));
  /** Whether something other than the order and the page is not as it was at first. */
  protected readonly narrowed = computed(
    () => this.loosenings().length > 1 || this.preset() !== 'unfinished',
  );
  protected readonly order = computed(() => orderKey(this.view()));

  protected readonly room = toSignal(
    inject(BreakpointObserver)
      .observe([NARROW, MIDDLE])
      .pipe(
        map(({ breakpoints }): Room => {
          if (breakpoints[NARROW]) return 'narrow';
          return breakpoints[MIDDLE] ? 'middle' : 'wide';
        }),
      ),
    { initialValue: 'wide' },
  );
  protected readonly columns = computed(() => columnsFor(this.room()));

  /** Changes what is chosen, through the address. */
  protected go(change: Partial<View>, how?: 'replace' | 'step'): void {
    this.address(addressChange(this.view(), change), how);
  }

  protected clear(): void {
    const { sort, dir, window } = this.view();
    this.go({ ...AT_FIRST, sort, dir, window: { ...window, index: 0 } });
    // What was typed and not sent yet goes too
    this.search()?.reset();
  }

  protected setStates(statuses: FindingStatus[]): void {
    this.go({ statuses });
  }

  protected setPreset(preset: 'unfinished' | 'all'): void {
    this.go({ statuses: preset === 'all' ? [] : UNFINISHED });
  }

  protected setSort({ active, direction }: Sort): void {
    const sort = SORT_KEYS.find((key) => key === active);
    if (sort) this.go({ sort, dir: direction || USUAL_DIR[sort] });
  }

  protected setOrder(key: string): void {
    const order = ORDERS.find((o) => o.key === key);
    if (order) this.go({ sort: order.sort, dir: order.dir });
  }

  protected turn({ pageIndex, pageSize }: PageEvent): void {
    const turned = pageIndex !== this.view().window.index;
    this.go({ window: { index: pageIndex, size: pageSize } }, turned ? 'step' : 'replace');
    // The buttons are at the foot of the list, its next page is read from the top.
    if (turned) this.countLine()?.nativeElement.focus();
  }

  protected firstPage(): void {
    this.go({ window: { ...this.view().window, index: 0 } }, 'step');
  }
}
