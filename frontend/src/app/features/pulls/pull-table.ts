import { Component, computed, input, output, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatSortModule, Sort } from '@angular/material/sort';
import { MatTableModule } from '@angular/material/table';
import { PullLink } from '../../shared/pull-link';
import { Ref } from '../../shared/ref';
import { StateTag } from '../../shared/state-tag';
import { When } from '../../shared/when';
import { Order, PullRow, orderFrom } from './pulls-model';

const FILES_AT_FIRST = 5;

/** Pull requests as a table. On a narrow window the small columns move under the title. */
@Component({
  selector: 'app-pull-table',
  imports: [MatButtonModule, MatSortModule, MatTableModule, PullLink, Ref, StateTag, When],
  templateUrl: './pull-table.html',
  styleUrl: './pull-table.scss',
})
export class PullTable {
  readonly rows = input.required<PullRow[]>();
  readonly label = input.required<string>();
  readonly narrow = input(false);
  /** Shows which of the files asked for each of them changes. */
  readonly files = input(false);
  /** The order that the tracker gave them. Without one, the headers do not sort. */
  readonly order = input<Order | null>(null);
  readonly ordered = output<Order>();

  private readonly opened = signal<ReadonlySet<number>>(new Set());

  protected readonly columns = computed(() => {
    const last = this.files() ? ['findings', 'files'] : ['findings'];
    return this.narrow()
      ? ['title', 'state', ...last]
      : ['number', 'title', 'author', 'state', 'threads', ...last, 'wrote'];
  });

  protected readonly byNumber = (_index: number, row: PullRow): number => row.number;

  /** An empty cell: there is none, or, as long as it was never synced, nobody knows. */
  protected none(row: PullRow): string {
    return row.known ? 'None' : 'Not known';
  }

  protected sort({ active, direction }: Sort): void {
    this.ordered.emit(orderFrom(active, direction));
  }

  protected shownFiles(row: PullRow): string[] {
    return this.opened().has(row.number) ? row.files : row.files.slice(0, FILES_AT_FIRST);
  }

  protected showAll(number: number): void {
    this.opened.update((had) => new Set(had).add(number));
  }
}
