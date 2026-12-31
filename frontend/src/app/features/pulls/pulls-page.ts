import { LiveAnnouncer } from '@angular/cdk/a11y';
import { BreakpointObserver } from '@angular/cdk/layout';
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
import { MatChipsModule } from '@angular/material/chips';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatPaginatorModule, PageEvent } from '@angular/material/paginator';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { AddressChange, injectAddress } from '../../core/address';
import { Page, Pull } from '../../core/models';
import { PAGE_SIZES, pageFrom, pageToAddress, totalOf } from '../../core/paging';
import { LoadState } from '../../shared/load-state';
import { SearchField } from '../../shared/search-field';
import { PullTable } from './pull-table';
import { PullsByFile } from './pulls-by-file';
import {
  LINKED_REQUEST,
  ORDERS,
  Order,
  PullRow,
  STATE_CHOICES,
  STATE_NAME,
  listRequest,
  orderFrom,
  orderId,
  orderToAddress,
  orderWords,
  rowOf,
  statesFrom,
  statesToText,
} from './pulls-model';
import { SyncNote } from './sync-note';

/** Every pull request the tracker knows, and those that change a file. */
@Component({
  selector: 'app-pulls-page',
  imports: [
    MatButtonModule,
    MatButtonToggleModule,
    MatChipsModule,
    MatFormFieldModule,
    MatPaginatorModule,
    MatSelectModule,
    MatSlideToggleModule,
    RouterLink,
    LoadState,
    PullTable,
    PullsByFile,
    SearchField,
    SyncNote,
  ],
  templateUrl: './pulls-page.html',
  styleUrl: './pulls-page.scss',
})
export class PullsPage {
  // The address says what is shown
  readonly view = input<string>();
  readonly q = input<string>();
  readonly state = input<string>();
  readonly linked = input<string>();
  readonly sort = input<string>();
  readonly dir = input<string>();
  readonly page = input<string>();
  readonly size = input<string>();
  /** For the view by file: what to look for. */
  readonly path = input<string | string[]>();

  protected readonly go = injectAddress();
  private readonly announcer = inject(LiveAnnouncer);
  private readonly field = viewChild(SearchField);
  private readonly top = viewChild<ElementRef<HTMLElement>>('top');

  protected readonly choices = STATE_CHOICES;
  protected readonly stateName = STATE_NAME;
  protected readonly sizes = [...PAGE_SIZES];
  protected readonly orders = ORDERS;
  protected readonly orderId = orderId;
  protected readonly orderWords = orderWords;

  protected readonly byFile = computed(() => this.view() === 'files');
  protected readonly states = computed(() => statesFrom(this.state()));
  protected readonly onlyLinked = computed(() => this.linked() === '1');
  protected readonly order = computed(() => orderFrom(this.sort(), this.dir()));
  protected readonly window = computed(() => pageFrom(this.page(), this.size()));

  protected readonly list = httpResource<Pull[]>(() =>
    this.byFile()
      ? undefined
      : listRequest({
          q: this.q(),
          states: this.states(),
          linked: this.onlyLinked(),
          order: this.order(),
          page: this.window(),
        }),
  );
  private readonly ofFindings = httpResource<Pull[]>(() => LINKED_REQUEST);
  protected readonly linkedPulls = computed(() =>
    this.ofFindings.hasValue() ? this.ofFindings.value() : null,
  );

  private readonly answer = computed<Page<PullRow> | null>(() => {
    if (!this.list.hasValue()) return null;
    const pulls = this.list.value();
    return { rows: pulls.map(rowOf), total: totalOf(this.list.headers(), pulls.length) };
  });
  /** The last answer stays while the next one loads, so that the page does not jump. */
  private readonly held = linkedSignal<Page<PullRow> | null, Page<PullRow> | null>({
    source: this.answer,
    computation: (now, before) => now ?? before?.value ?? null,
  });
  /** Nothing where it did not load: the last answer was to another question. */
  protected readonly shown = computed(() => (this.list.error() ? null : this.held()));
  protected readonly count = computed(() => {
    const total = this.shown()?.total;
    if (total == null) return '';
    return total === 1 ? '1 pull request' : `${total} pull requests`;
  });

  protected readonly narrow = toSignal(
    inject(BreakpointObserver)
      .observe('(max-width: 70rem)')
      .pipe(map((state) => state.matches)),
    { initialValue: false },
  );

  /** Another choice starts at the first page again. */
  protected choose(change: AddressChange): void {
    this.go({ ...change, page: null });
  }

  protected setStates(chosen: string[] | null): void {
    this.choose({ state: statesToText(chosen ?? []) });
  }

  /** The tracker sorts, so that the order holds over all pages. */
  protected setOrder(order: Order): void {
    this.choose(orderToAddress(order));
    // Screen readers do not say by themselves that a table was sorted
    void this.announcer.announce(`Sorted: ${orderWords(order)}`);
  }

  protected pickOrder(id: string): void {
    const order = ORDERS.find((one) => orderId(one) === id);
    if (order) this.setOrder(order);
  }

  /** Back to the open ones; the field also drops what was typed and not sent yet. */
  protected clear(): void {
    this.field()?.reset();
    this.choose({ q: null, state: null, linked: null });
  }

  protected turn(event: PageEvent): void {
    this.go(pageToAddress({ index: event.pageIndex, size: event.pageSize }), 'step');
    this.top()?.nativeElement.scrollIntoView?.({ block: 'start' });
  }
}
