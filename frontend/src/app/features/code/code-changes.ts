import { httpResource } from '@angular/common/http';
import { Component, computed, input, linkedSignal } from '@angular/core';
import { MatChipsModule } from '@angular/material/chips';
import { MatPaginatorModule, PageEvent } from '@angular/material/paginator';
import { RouterLink } from '@angular/router';
import { AddressChange, injectAddress } from '../../core/address';
import { symbolWords } from '../../core/look';
import { CodeDiffSymbol } from '../../core/models';
import { pageFrom, pageToAddress, query, slice, totalOf } from '../../core/paging';
import { LoadState } from '../../shared/load-state';
import { amountWords, onNewIndex, wayTo } from './browse-model';
import { Version, changeWords, longName, spanWords } from './code-model';
import { shortSha } from './commit-model';

const KINDS = [
  { change: 'added', words: 'New' },
  { change: 'changed', words: 'Changed' },
  { change: 'removed', words: 'Removed' },
] as const;

/** What a row of the changes shows. */
interface Row {
  key: string;
  change: CodeDiffSymbol['change'];
  word: string;
  name: string;
  kind: string;
  lines: string;
  sig: string;
  sigWas: string;
  /** Into the tree of the commit shown; one that was removed is not in it. */
  way: AddressChange | null;
}

/** The symbols of a crate or a file that came, went or changed between two commits, by file. */
@Component({
  selector: 'app-code-changes',
  imports: [LoadState, MatChipsModule, MatPaginatorModule, RouterLink],
  template: `
    <h2>{{ file() || crate() }}: changes since commit {{ sha() }}</h2>
    <p>
      <a data-back [routerLink]="[]" [queryParams]="back()" queryParamsHandling="merge">{{
        file() ? 'Back to the outline' : 'Back to the crate'
      }}</a>
    </p>
    <div class="filters">
      <mat-chip-listbox
        aria-label="Only one kind of change"
        (change)="go({ change: $event.value || null, page: null })"
      >
        @for (one of kinds; track one.change) {
          <mat-chip-option [value]="one.change" [selected]="one.change === change()">
            {{ one.words }}
          </mat-chip-option>
        }
      </mat-chip-listbox>
    </div>
    <p class="count" role="status">{{ said() }}</p>
    <app-load-state
      what="the changes"
      [loading]="answer.isLoading()"
      [error]="answer.error()"
      (again)="answer.reload()"
    />

    @for (group of groups(); track group.path) {
      <section [attr.aria-label]="group.path">
        <h3>
          @if (group.way) {
            <a [routerLink]="[]" [queryParams]="group.way" queryParamsHandling="merge">{{
              group.path
            }}</a>
          } @else {
            {{ group.path }}
          }
        </h3>
        <ul>
          @for (row of group.rows; track row.key) {
            <li [attr.data-change]="row.change">
              <b>{{ row.word }}</b>&ngsp;
              @if (row.way) {
                <a
                  class="name"
                  [attr.data-symbol]="row.key"
                  [routerLink]="[]"
                  [queryParams]="row.way"
                  queryParamsHandling="merge"
                  >{{ row.name }}</a
                >
              } @else {
                <span class="name">{{ row.name }}</span>
              }
              &ngsp;<span class="facts">{{ row.kind }}, {{ row.lines }}</span>
              @if (row.sigWas) {
                <p class="sig">Now: {{ row.sig }}</p>
                <p class="sig">Before: {{ row.sigWas }}</p>
              }
            </li>
          }
        </ul>
      </section>
    }
    @if (answer.hasValue() && !groups().length) {
      <div class="message"><p>Nothing here has changed in this way.</p></div>
    }
    @if (total() > window().size) {
      <mat-paginator
        aria-label="Pages of the changes"
        hidePageSize
        showFirstLastButtons
        [length]="total()"
        [pageIndex]="window().index"
        [pageSize]="window().size"
        (page)="turn($event)"
      />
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
      overflow-wrap: anywhere;
    }
    h3 {
      font: 600 var(--text-s) / 1.5rem var(--font-code);
      margin: 0.9rem 0 0.2rem;
      overflow-wrap: anywhere;
    }
    .filters {
      @include tokens.filter-row;
    }
    .count {
      @include tokens.count-line;
    }
    .message {
      @include tokens.message;
      max-width: 46rem;
    }
    ul {
      list-style: none;
      margin: 0;
      padding: 0;
    }
    li {
      border-top: 1px solid var(--rule);
      padding: 0.25rem 0;
    }
    b {
      display: inline-block;
      font-size: var(--text-s);
      font-weight: 600;
      min-width: 5rem;
    }
    .name {
      font-family: var(--font-code);
      font-size: var(--text-s);
      font-weight: 600;
      line-height: 1.5rem;
      margin-inline-end: 0.5rem;
      overflow-wrap: anywhere;
    }
    .facts {
      @include tokens.quiet;
    }
    .sig {
      @include tokens.path-text;
      margin: 0 0 0 5rem;
    }
    mat-paginator {
      background: none;
    }
  `,
})
export class CodeChangesView {
  readonly crate = input('');
  readonly file = input('');
  /** What the address says: one kind of change, and the page. */
  readonly change = input('');
  readonly page = input<string>();
  readonly version = input.required<Version>();
  readonly index = input<number | null>();

  protected readonly go = injectAddress();
  protected readonly kinds = KINDS;
  protected readonly sha = computed(() => shortSha(this.version().since ?? ''));
  protected readonly window = computed(() => pageFrom(this.page(), null));
  protected readonly back = computed(() =>
    this.file() ? wayTo({ file: this.file() }) : wayTo({ crate: this.crate() }),
  );

  protected readonly answer = httpResource<CodeDiffSymbol[]>(() => ({
    url: '/api/code/diff/symbols',
    params: query({
      from: this.version().since,
      to: this.version().commit,
      // A file says its crate itself
      crate: this.file() ? null : this.crate(),
      file: this.file(),
      change: this.change(),
      ...slice(this.window()),
    }),
  }));

  /** Kept while another page loads, so that the pages do not jump away under the pointer. */
  protected readonly total = linkedSignal<number | undefined, number>({
    source: () =>
      this.answer.hasValue()
        ? totalOf(this.answer.headers(), this.answer.value().length)
        : undefined,
    computation: (now, before) => now ?? before?.value ?? 0,
  });
  protected readonly said = computed(() =>
    this.answer.hasValue() ? amountWords(this.total(), this.total(), 'symbol') : '',
  );

  protected readonly groups = computed(() => {
    const groups: { path: string; way: AddressChange | null; rows: Row[] }[] = [];
    for (const symbol of this.answer.hasValue() ? this.answer.value() : []) {
      const path = symbol.path ?? 'Without a file';
      let group = groups.at(-1);
      if (group?.path !== path) {
        group = { path, way: null, rows: [] };
        groups.push(group);
      }
      // A file of which only removed symbols are left may be gone as well
      if (symbol.path && !this.file() && symbol.change !== 'removed') {
        group.way ??= wayTo({ file: symbol.path });
      }
      group.rows.push(rowOf(symbol));
    }
    return groups;
  });

  constructor() {
    onNewIndex(this.index, () => this.answer.reload());
  }

  protected turn({ pageIndex }: PageEvent): void {
    const { size } = this.window();
    this.go({ page: pageToAddress({ index: pageIndex, size }).page }, 'step');
  }
}

function rowOf(symbol: CodeDiffSymbol): Row {
  const { change, id } = symbol;
  const were = symbol.lines_was;
  const lines = `lines ${spanWords(symbol)}`;
  const before = were ? `${were[0]} to ${were[1]}` : '';
  return {
    key: id,
    change,
    word: changeWords(change),
    name: longName(symbol),
    kind: symbolWords(symbol.kind),
    lines:
      change === 'removed'
        ? `was in ${lines}`
        : before && before !== spanWords(symbol)
          ? `${lines}, before ${before}`
          : lines,
    sig: symbol.sig,
    sigWas: symbol.sig_was ?? '',
    way: change === 'removed' ? null : wayTo({ at: id }),
  };
}
