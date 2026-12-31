import { BreakpointObserver } from '@angular/cdk/layout';
import { NgTemplateOutlet } from '@angular/common';
import { httpResource } from '@angular/common/http';
import { Component, ElementRef, computed, inject, input, signal, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatSelectModule } from '@angular/material/select';
import { MatSortModule, Sort } from '@angular/material/sort';
import { MatTableModule } from '@angular/material/table';
import { map } from 'rxjs';
import { injectAddress } from '../../core/address';
import { Api } from '../../core/api';
import { Notify } from '../../core/errors';
import { edgePhrase } from '../../core/look';
import { RELATION_KINDS, Relation } from '../../core/models';
import { Ask } from '../../shared/ask';
import { FindingLine } from '../../shared/finding-line';
import { LoadState } from '../../shared/load-state';
import { SearchField } from '../../shared/search-field';
import { When } from '../../shared/when';
import { RelationForm } from './relation-form';
import {
  ORDERS,
  Order,
  USUAL_DIR,
  countKinds,
  inOrder,
  kindFrom,
  orderFrom,
  orderToAddress,
  pick,
  sentence,
} from './relations-model';

/** Below this width the columns would be too narrow to read: a relation is one cell then. */
const TIGHT = '(max-width: 80rem)';

const keyOf = ({ sort, dir }: Order): string => `${sort} ${dir}`;

/** All relations between findings, where one can be added and removed. */
@Component({
  selector: 'app-relations-page',
  imports: [
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatSelectModule,
    MatSortModule,
    MatTableModule,
    NgTemplateOutlet,
    FindingLine,
    LoadState,
    RelationForm,
    SearchField,
    When,
  ],
  templateUrl: './relations-page.html',
  styleUrl: './relations-page.scss',
})
export class RelationsPage {
  // The address says what is shown.
  readonly kind = input<string>();
  /** The number of a finding, or a word. */
  readonly q = input<string>();
  readonly sort = input<string>();
  readonly dir = input<string>();

  private readonly api = inject(Api);
  private readonly ask = inject(Ask);
  private readonly notify = inject(Notify);
  private readonly countLine = viewChild<ElementRef<HTMLElement>>('countLine');

  protected readonly go = injectAddress();
  protected readonly usualDir = USUAL_DIR;
  protected readonly orders = ORDERS.map((order) => ({ key: keyOf(order), words: order.words }));
  protected readonly adding = signal(false);
  protected readonly tight = toSignal(
    inject(BreakpointObserver)
      .observe(TIGHT)
      .pipe(map((state) => state.matches)),
    { initialValue: false },
  );
  protected readonly columns = computed(() =>
    this.tight() ? ['relation'] : ['from', 'kind', 'to', 'note', 'entered', 'remove'],
  );
  protected readonly byId = (_: number, row: Relation): number => row.id;

  protected readonly list = httpResource<Relation[]>(() => '/api/relations');
  protected readonly all = computed(() => (this.list.hasValue() ? this.list.value() : []));
  protected readonly chosenKind = computed(() => kindFrom(this.kind()));
  protected readonly order = computed(() => orderFrom(this.sort(), this.dir()));
  protected readonly orderKey = computed(() => keyOf(this.order()));
  protected readonly rows = computed(() =>
    inOrder(pick(this.all(), this.chosenKind(), this.q()), this.order()),
  );
  protected readonly kinds = computed(() => {
    const counts = countKinds(this.all());
    return RELATION_KINDS.map((kind) => ({
      kind,
      phrase: edgePhrase(kind, 'out'),
      count: counts[kind],
    }));
  });
  /** Empty until the relations are there: the line keeps its place. */
  protected readonly count = computed(() => {
    if (!this.list.hasValue()) return '';
    const all = this.all().length;
    const shown = this.rows().length;
    const words = `${all} ${all === 1 ? 'relation' : 'relations'}`;
    return shown === all ? words : `${shown} of ${words}`;
  });

  protected phrase(row: Relation): string {
    return edgePhrase(row.kind, 'out');
  }

  protected words(row: Relation): string {
    return sentence(row.from_id, row.kind, row.to_id);
  }

  /** A heading of the table was pressed. */
  protected setSort({ active, direction }: Sort): void {
    this.go({ ...orderToAddress(orderFrom(active, direction)) });
  }

  /** An order was chosen in words. */
  protected setOrder(key: string): void {
    const order = ORDERS.find((one) => keyOf(one) === key);
    if (order) this.go({ ...orderToAddress(order) });
  }

  /** The form goes away with the button that was pressed in it, so the focus goes back first. */
  protected close(opener: { focus(): void }): void {
    opener.focus();
    this.adding.set(false);
  }

  protected added(opener: { focus(): void }): void {
    this.close(opener);
    this.list.reload();
  }

  protected async remove(row: Relation): Promise<void> {
    const words = this.words(row);
    const yes = await this.ask.confirm({
      title: 'Remove this relation?',
      text: `${words}. The two findings stay as they are.`,
      yes: 'Remove the relation',
      danger: true,
    });
    if (!yes) return;
    this.api.send<void>('DELETE', `relations/${row.id}`).subscribe({
      next: () => {
        this.notify.done(`Removed the relation: ${words}`);
        // The row goes away with its button: the focus moves to the line above the table.
        this.countLine()?.nativeElement.focus();
        this.list.reload();
      },
      error: (error: unknown) => this.notify.failed('The relation was not removed', error),
    });
  }
}
