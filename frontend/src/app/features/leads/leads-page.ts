import { BreakpointObserver } from '@angular/cdk/layout';
import { httpResource } from '@angular/common/http';
import {
  Component,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatChipsModule } from '@angular/material/chips';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatPaginatorModule, PageEvent } from '@angular/material/paginator';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatSortModule, Sort } from '@angular/material/sort';
import { MatTableModule } from '@angular/material/table';
import { Observable, firstValueFrom, map } from 'rxjs';
import { AddressChange, injectAddress } from '../../core/address';
import { Api } from '../../core/api';
import { Notify } from '../../core/errors';
import { leadState } from '../../core/look';
import { Page } from '../../core/models';
import { PAGE_SIZES, pageToAddress, totalOf } from '../../core/paging';
import { Ask } from '../../shared/ask';
import { Glyph } from '../../shared/glyph';
import { LoadState } from '../../shared/load-state';
import { Ref } from '../../shared/ref';
import { SearchField } from '../../shared/search-field';
import { StateTag } from '../../shared/state-tag';
import { When } from '../../shared/when';
import { LeadAsks } from './lead-asks';
import { LeadDetail } from './lead-detail';
import {
  Facets,
  Ingested,
  LEAD_STATUSES,
  Lead,
  LeadSelection,
  Meeting,
  ORDERS,
  Outcome,
  Target,
  canDismiss,
  canFold,
  canPromote,
  choiceFrom,
  count,
  filePlaces,
  ingestWords,
  lastPage,
  nameOf,
  openedFrom,
  openedToAddress,
  optionsFrom,
  outcomeWords,
  requestFor,
  runEach,
  sortToAddress,
  statusesToAddress,
  targetsNear,
  waysToLoosen,
} from './leads-model';
import { MeetingsPanel } from './meetings-panel';
import { SlowTests } from './slow-tests';

/** What is being done now, and how far it is. */
interface Work {
  words: string;
  tried: number;
  all: number;
}

/** What came of the last action, with the findings it led to: their leads may be off the list. */
interface Result {
  text: string;
  findings: number[];
}

interface FindingAnswer {
  id: number;
}

interface Action<T> {
  /** "Dismissing", while it runs. */
  doing: string;
  /** "Dismissed", when it is done. */
  verb: string;
  act: (id: number) => Observable<T>;
  /** What follows the leads in the message: " into F153". */
  tail?: (outcome: Outcome<T>) => string;
  /** The findings that the leads are part of now. */
  findings?: (outcome: Outcome<T>) => number[];
}

/** Source and severity stand under the title: they are the same in most rows. */
const WIDE = ['select', 'id', 'title', 'status', 'updated'] as const;
/** On a narrow window the time of the last change is under the title too. */
const NARROW = ['select', 'id', 'title', 'status'] as const;
/** So many files stand in a row; the others are counted. */
const FILES_IN_ROW = 2;

/** The leads: raw hits of the scanners, to read and to decide on, one or many at a time. */
@Component({
  selector: 'app-leads-page',
  imports: [
    MatButtonModule,
    MatCheckboxModule,
    MatChipsModule,
    MatFormFieldModule,
    MatIconModule,
    MatPaginatorModule,
    MatProgressBarModule,
    MatSelectModule,
    MatSortModule,
    MatTableModule,
    Glyph,
    LeadDetail,
    LoadState,
    MeetingsPanel,
    Ref,
    SearchField,
    SlowTests,
    StateTag,
    When,
  ],
  templateUrl: './leads-page.html',
  styleUrl: './leads-page.scss',
})
export class LeadsPage {
  // What is shown is in the address.
  readonly q = input<string>();
  readonly status = input<string>();
  readonly source = input<string>();
  readonly tag = input<string>();
  readonly sort = input<string>();
  readonly dir = input<string>();
  readonly page = input<string>();
  readonly size = input<string>();
  /** The lead that is open to read: `L-5`, or `none` where the search would open one. */
  readonly open = input<string>();

  private readonly go = injectAddress();
  private readonly api = inject(Api);
  private readonly ask = inject(Ask);
  private readonly asks = inject(LeadAsks);
  private readonly notify = inject(Notify);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly bar = viewChild.required<ElementRef<HTMLElement>>('bar');
  private readonly search = viewChild.required(SearchField);
  private readonly slowTests = viewChild(SlowTests);

  protected readonly sizes = PAGE_SIZES;
  protected readonly statuses = LEAD_STATUSES;
  protected readonly orders = ORDERS;

  protected readonly choice = computed(() =>
    choiceFrom({
      q: this.q(),
      status: this.status(),
      source: this.source(),
      tag: this.tag(),
      sort: this.sort(),
      dir: this.dir(),
      page: this.page(),
      size: this.size(),
    }),
  );
  protected readonly orderKey = computed(() => `${this.choice().sort}-${this.choice().dir}`);
  protected readonly opened = computed(() => openedFrom(this.open(), this.q()));

  protected readonly leads = httpResource<Lead[]>(() => ({
    url: '/api/leads',
    params: requestFor(this.choice()),
  }));
  private readonly facets = httpResource<Facets>(() => '/api/leads/facets');
  protected readonly collisions = httpResource<Meeting[]>(() => '/api/collisions');

  /** The page that was loaded last: it stays until the next one is there. */
  protected readonly shown = linkedSignal<Page<Lead> | undefined, Page<Lead> | undefined>({
    source: () => {
      if (this.leads.status() !== 'resolved' || !this.leads.hasValue()) return undefined;
      const rows = this.leads.value();
      return { rows, total: totalOf(this.leads.headers(), rows.length) };
    },
    computation: (loaded, before) => loaded ?? before?.value,
  });
  protected readonly rows = computed(() => this.shown()?.rows ?? []);

  protected readonly counts = computed(() =>
    this.facets.hasValue() ? this.facets.value() : undefined,
  );
  protected readonly sources = computed(() =>
    optionsFrom(this.counts()?.by_source, this.choice().source),
  );
  protected readonly tags = computed(() => optionsFrom(this.counts()?.by_tag, this.choice().tag));
  protected readonly loosen = computed(() => waysToLoosen(this.choice()));

  protected readonly meetings = computed(() =>
    this.collisions.hasValue() ? this.collisions.value() : [],
  );
  protected readonly meetingsOf = computed(() => {
    const byLead = new Map<number, Meeting[]>();
    for (const m of this.meetings()) byLead.set(m.lead.id, [...(byLead.get(m.lead.id) ?? []), m]);
    return byLead;
  });
  /** The findings that a lead meets, each once: it can meet one in several files. */
  protected readonly targetsOf = computed(
    () =>
      new Map<number, Target[]>(
        [...this.meetingsOf()].map(([id, all]) => [id, targetsNear(all, [{ id }])] as const),
      ),
  );

  private readonly selection = new LeadSelection();
  protected readonly ticked = this.selection.ids;
  /** The leads of this page that something can be done with. */
  protected readonly tickable = computed(() => this.rows().filter(canFold));
  protected readonly selected = computed(() =>
    this.rows().filter((lead) => this.ticked().has(lead.id)),
  );
  protected readonly toDismiss = computed(() => this.selected().filter(canDismiss));
  protected readonly toPromote = computed(() => this.selected().filter(canPromote));
  protected readonly allTicked = computed(
    () => this.tickable().length > 0 && this.selected().length === this.tickable().length,
  );

  protected readonly work = signal<Work | null>(null);
  protected readonly result = signal<Result | null>(null);

  protected readonly narrow = toSignal(
    inject(BreakpointObserver)
      .observe('(max-width: 60rem)')
      .pipe(map((state) => state.matches)),
    { initialValue: false },
  );
  protected readonly columns = computed<readonly string[]>(() => (this.narrow() ? NARROW : WIDE));

  protected readonly stateOf = leadState;
  protected readonly nameOf = nameOf;
  protected readonly count = count;
  protected readonly canFold = canFold;

  constructor() {
    // What is ticked belongs to the page that is shown
    effect(() => {
      this.choice();
      untracked(() => this.selection.clear());
    });
    effect(() => {
      const ids = this.rows().map((lead) => lead.id);
      untracked(() => this.selection.keepOnly(ids));
    });

    // The last page can be emptied by an action: then the one before it is the last
    effect(() => {
      const { window } = this.choice();
      const shown = this.shown();
      if (this.leads.status() !== 'resolved' || !shown) return;
      if (window.index > 0 && !shown.rows.length) {
        this.go({ page: pageAt(lastPage(shown.total, window.size)) });
      }
    });
  }

  // ---- what is shown ---------------------------------------------------------------------

  /** Another choice starts at the first page, with nothing open. */
  protected choose(change: AddressChange): void {
    this.go({ page: null, open: null, ...change });
  }

  /** Takes a filter back. Text that was typed and not sent yet must not come after it. */
  protected takeBack(change: AddressChange): void {
    if ('q' in change) this.search().reset();
    this.choose(change);
  }

  protected chooseStatuses(chosen: string[]): void {
    this.choose({ status: statusesToAddress(chosen) });
  }

  protected order(sort: Sort): void {
    this.choose(sortToAddress(sort.active, sort.direction));
  }

  protected chooseOrder(key: string): void {
    const order = ORDERS.find((o) => o.key === key);
    if (order) this.choose(sortToAddress(order.sort, order.dir));
  }

  protected turn(event: PageEvent): void {
    const window = pageToAddress({ index: event.pageIndex, size: event.pageSize });
    this.go({ ...window, open: null }, 'step');
    this.host.nativeElement.scrollIntoView?.({ block: 'start' });
  }

  protected toggle(lead: Lead): void {
    const id = this.opened() === lead.id ? null : lead.id;
    this.go({ open: openedToAddress(id, this.q()) }, 'step');
  }

  protected readonly byId = (_: number, lead: Lead): number => lead.id;

  protected places(lead: Lead): { shown: string[]; more: number } {
    const files = filePlaces(lead.files);
    return {
      shown: files
        .slice(0, FILES_IN_ROW)
        .map((f) => (f.places.length ? `${f.path}: ${f.places.join('; ')}` : f.path)),
      more: Math.max(files.length - FILES_IN_ROW, 0),
    };
  }

  // ---- the selection ---------------------------------------------------------------------

  protected tick(lead: Lead): void {
    this.selection.toggle(lead.id);
  }

  protected tickAll(): void {
    this.selection.toggleAll(this.tickable().map((lead) => lead.id));
  }

  protected untick(): void {
    this.selection.clear();
    this.bar().nativeElement.focus();
  }

  // ---- the actions -----------------------------------------------------------------------

  protected async dismiss(leads: readonly Lead[]): Promise<void> {
    const what = nameOf(leads);
    const reason = await this.ask.text({
      title: `Dismiss ${what}?`,
      text: 'The reason is kept. A scanner hit that is dismissed does not come up again.',
      label:
        leads.length === 1 ? 'Why is it not worth a finding?' : 'Why are they not worth a finding?',
      yes: `Dismiss ${what}`,
      required: true,
    });
    if (!reason) return;
    await this.run(leads, {
      doing: 'Dismissing',
      verb: 'Dismissed',
      act: (id) => this.api.send<Lead>('POST', `leads/${id}/dismiss`, { reason }),
    });
  }

  protected async fold(leads: readonly Lead[]): Promise<void> {
    const near = targetsNear(this.meetings(), leads);
    const target = await this.asks.fold({ leads, near });
    if (target) await this.foldInto(leads, target);
  }

  /** A lead and a finding that meet are folded with one click, as both are named on the button. */
  protected foldMeeting({ lead, finding }: Meeting): void {
    void this.foldInto([lead], finding);
  }

  private async foldInto(
    leads: readonly { id: number }[],
    target: Pick<Target, 'id'>,
  ): Promise<void> {
    await this.run(leads, {
      doing: 'Folding',
      verb: 'Folded',
      // The tracker takes the bare number here, not "F153"
      act: (id) => this.api.send<FindingAnswer>('POST', `leads/${id}/fold/${target.id}`),
      tail: () => ` into F${target.id}`,
      findings: () => [target.id],
    });
  }

  protected async promote(leads: readonly Lead[]): Promise<void> {
    let body = {};
    if (leads.length === 1) {
      const answer = await this.asks.promote(leads[0]);
      if (!answer) return;
      body = answer;
    } else {
      const what = nameOf(leads);
      const sure = await this.ask.confirm({
        title: `Promote ${what} to findings?`,
        text: 'Each becomes a finding of its own, with the title, text, severity and tags it has. Promote them one by one to change these first.',
        yes: `Promote ${what}`,
      });
      if (!sure) return;
    }
    await this.run(leads, {
      doing: 'Promoting',
      verb: 'Promoted',
      act: (id) => this.api.send<FindingAnswer>('POST', `leads/${id}/promote`, body),
      tail: ({ done }) =>
        leads.length === 1 && done.length ? ` to F${done[0].answer.id}` : ' to findings',
      findings: ({ done }) => done.map((d) => d.answer.id),
    });
  }

  protected async expectSlow(lead: Lead): Promise<void> {
    const body = await this.asks.slow(lead);
    if (!body) return;
    await this.run([lead], {
      doing: 'Marking',
      verb: 'Marked',
      act: (id) => this.api.send<unknown>('POST', `leads/${id}/expect-slow`, body),
      tail: () => ' as slow on purpose',
    });
  }

  protected async takeIn(): Promise<void> {
    if (this.work()) return;
    const sure = await this.ask.confirm({
      title: 'Take in scanner hits?',
      text: 'The strongest hits in the reports that are not known yet become new leads: at most 30 each from coverage, complexity and duplicates.',
      yes: 'Take in scanner hits',
    });
    if (!sure || this.work()) return;
    this.work.set({ words: 'Taking in scanner hits', tried: 0, all: 0 });
    try {
      const result = await firstValueFrom(
        this.api.send<Ingested>('POST', 'leads/ingest', {
          tools: ['crap', 'rca', 'jscpd'],
          min_crap: 30,
          min_cognitive: 25,
          min_lines: 20,
          limit_per_tool: 30,
        }),
      );
      const text = ingestWords(result);
      this.result.set({ text, findings: [] });
      this.notify.done(text);
      this.loadAgain();
    } catch (error) {
      this.notify.failed('The scanner hits were not taken in', error);
    } finally {
      this.work.set(null);
    }
  }

  /** Does it to each lead, says what came of it, and loads the list and the counts again. */
  private async run<T>(leads: readonly { id: number }[], action: Action<T>): Promise<void> {
    if (this.work() || !leads.length) return;
    const all = leads.length;
    const words = `${action.doing} ${nameOf(leads)}`;
    this.work.set({ words, tried: 0, all });
    const outcome = await runEach(
      leads.map((lead) => lead.id),
      action.act,
      (tried) => this.work.set({ words, tried, all }),
    );
    this.work.set(null);

    const text = outcomeWords(action.verb, leads, outcome, action.tail?.(outcome));
    if (outcome.failed.length) this.notify.failed(text, outcome.failed[0].error);
    else this.notify.done(text);

    // The button that was pressed may be gone with its lead, or was disabled meanwhile
    this.bar().nativeElement.focus();
    if (!outcome.done.length) return;
    // What failed stays ticked, to be tried again
    this.selection.drop(outcome.done.map((d) => d.id));
    this.result.set({ text, findings: action.findings?.(outcome) ?? [] });
    this.loadAgain();
  }

  protected loadAgain(): void {
    this.leads.reload();
    this.facets.reload();
    this.collisions.reload();
    this.slowTests()?.reload();
  }
}

function pageAt(number: number): number | null {
  return number > 1 ? number : null;
}
