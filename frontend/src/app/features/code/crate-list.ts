import { Component, computed, input } from '@angular/core';
import { MatSortModule, Sort } from '@angular/material/sort';
import { MatTableModule } from '@angular/material/table';
import { RouterLink } from '@angular/router';
import { injectAddress } from '../../core/address';
import { CodeCrate } from '../../core/models';
import { SearchField } from '../../shared/search-field';
import {
  USUAL_DIR,
  amountWords,
  crateOrderFrom,
  crateOrderToAddress,
  cratesInOrder,
  fits,
  sizeOf,
  wayTo,
} from './browse-model';
import { count } from './code-model';

const SIZES = [
  { key: 'files', name: 'Files' },
  { key: 'lines', name: 'Lines' },
  { key: 'symbols', name: 'Symbols' },
] as const;
/** Of its symbols, since the commit compared with. */
const CHANGES = [
  { key: 'added', name: 'New' },
  { key: 'changed', name: 'Changed' },
  { key: 'removed', name: 'Removed' },
] as const;

/** All crates of scx with their sizes: where one comes in without knowing a name. */
@Component({
  selector: 'app-crate-list',
  imports: [MatSortModule, MatTableModule, RouterLink, SearchField],
  template: `
    <h2>Crates</h2>
    <p class="intro">
      A crate leads to its files, and a file to its functions and types. Each of those can be put in
      the middle of a tree, with what refers to it on the left and what it refers to on the right.
      The field above finds a crate or a symbol by its name.
    </p>
    <div class="filters">
      <app-search-field
        class="search"
        label="Narrow the crates"
        [value]="q()"
        (changed)="go({ q: $event || null })"
      />
    </div>
    <p class="count" role="status">{{ said() }}</p>

    @if (rows().length) {
      <div class="scroll" role="region" aria-label="Table of crates" tabindex="0">
        <table
          mat-table
          matSort
          matSortDisableClear
          aria-label="Crates of scx"
          [dataSource]="rows()"
          [trackBy]="byName"
          [matSortActive]="order().sort"
          [matSortDirection]="order().dir"
          (matSortChange)="setSort($event)"
        >
          <ng-container matColumnDef="name">
            <th
              *matHeaderCellDef
              mat-header-cell
              mat-sort-header
              sortActionDescription="Sort by name"
              [start]="usualDir.name"
            >
              Crate
            </th>
            <td *matCellDef="let row" mat-cell class="cell">
              <a
                class="name"
                [attr.data-crate]="row.crate"
                [routerLink]="[]"
                [queryParams]="row.way"
                queryParamsHandling="merge"
                >{{ row.crate }}</a
              >
            </td>
          </ng-container>

          @for (size of sizes; track size.key) {
            <ng-container [matColumnDef]="size.key">
              <th
                *matHeaderCellDef
                mat-header-cell
                mat-sort-header
                [sortActionDescription]="'Sort by ' + size.name.toLowerCase()"
                [start]="usualDir[size.key]"
              >
                {{ size.name }}
              </th>
              <td *matCellDef="let row" mat-cell class="cell">
                <span class="number">{{ row[size.key] }}</span>
              </td>
            </ng-container>
          }

          <tr *matHeaderRowDef="columns()" mat-header-row></tr>
          <tr *matRowDef="let row; columns: columns()" mat-row></tr>
        </table>
      </div>
    } @else {
      <div class="message">
        <p>
          No crate has "{{ q() }}" in its name. The field at the top finds symbols by their names.
        </p>
      </div>
    }
  `,
  styles: `
    @use 'styles/tokens';

    :host {
      @include tokens.page;
      display: block;
    }
    h2 {
      @include tokens.heading(var(--text-xl));
    }
    .intro {
      @include tokens.intro;
    }
    .filters {
      @include tokens.filter-row;
    }
    .search {
      width: min(18rem, 100%);
    }
    .count {
      @include tokens.count-line;
    }
    .scroll {
      @include tokens.table-scroll;
      max-width: 46rem;
    }
    table {
      width: 100%;
    }
    .cell {
      @include tokens.cell;
    }
    .name {
      font-weight: 600;
      white-space: nowrap;
    }
    /* The figures end below each other, and begin where the heading does */
    .number {
      display: inline-block;
      min-width: 3.75rem;
      text-align: end;
    }
    .message {
      @include tokens.message;
      max-width: 46rem;
    }
  `,
})
export class CrateList {
  readonly crates = input.required<readonly CodeCrate[]>();
  /** What the address says: the text that narrows the list, and its order. */
  readonly q = input('');
  readonly sort = input<string>();
  readonly direction = input<string>();
  /** Whether another commit is compared with: then the crates have their changes. */
  readonly comparing = input(false);

  protected readonly go = injectAddress();
  protected readonly sizes = [...SIZES, ...CHANGES];
  protected readonly columns = computed(() => {
    const shown: readonly { key: string }[] = this.comparing() ? this.sizes : SIZES;
    return ['name', ...shown.map((size) => size.key)];
  });
  protected readonly usualDir = USUAL_DIR;

  protected readonly order = computed(() => crateOrderFrom(this.sort(), this.direction()));
  protected readonly rows = computed(() => {
    const some = this.crates().filter(({ crate }) => fits(crate, this.q()));
    return cratesInOrder(some, this.order()).map((one) => ({
      crate: one.crate,
      files: count(one.files),
      lines: count(one.lines),
      symbols: count(one.symbols),
      added: count(sizeOf(one, 'added')),
      changed: count(sizeOf(one, 'changed')),
      removed: count(sizeOf(one, 'removed')),
      way: wayTo({ crate: one.crate }),
    }));
  });
  protected readonly said = computed(() =>
    amountWords(this.rows().length, this.crates().length, 'crate'),
  );

  protected readonly byName = (_: number, row: { crate: string }): string => row.crate;

  protected setSort({ active, direction }: Sort): void {
    this.go(crateOrderToAddress(crateOrderFrom(active, direction)));
  }
}
