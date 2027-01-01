import { httpResource } from '@angular/common/http';
import { Component, computed, effect, input, output, untracked } from '@angular/core';
import { MatChipsModule } from '@angular/material/chips';
import { RouterLink } from '@angular/router';
import { injectAddress } from '../../core/address';
import { CodeFile, CodeOutline } from '../../core/models';
import { query } from '../../core/paging';
import { LoadState } from '../../shared/load-state';
import { SearchField } from '../../shared/search-field';
import {
  OnlySome,
  amountWords,
  isMissing,
  kindsIn,
  narrowOutline,
  onNewIndex,
  outlineOf,
  wayTo,
  wayToChanges,
} from './browse-model';
import { Version, candidatesOf, changesWords, count, longName } from './code-model';
import { SymbolMark } from './symbol-mark';

/**
 * Every symbol of a file in the order of the file, to read in place of it. The rows are plain
 * HTML, without a component for the mark: the largest file has 1,248 of them.
 */
@Component({
  selector: 'app-file-outline',
  imports: [LoadState, MatChipsModule, RouterLink, SearchField, SymbolMark],
  template: `
    <h2>{{ path() }}</h2>
    <app-load-state
      what="the outline"
      [loading]="outline.isLoading()"
      [error]="candidates() || missing() ? null : outline.error()"
      (again)="outline.reload()"
    />

    @if (candidates(); as several) {
      <div class="message">
        <p>{{ several.length }} files end in "{{ file() }}". Which one?</p>
        <ul>
          @for (one of several; track one.path) {
            <li>
              <a
                class="candidate"
                [attr.data-file]="one.path"
                [routerLink]="[]"
                [queryParams]="one.way"
                queryParamsHandling="merge"
                >{{ one.path }}</a
              >
            </li>
          }
        </ul>
      </div>
    } @else if (missing()) {
      <div class="message">
        <p>The index has no file "{{ file() }}". It may have moved since, or have been removed.</p>
        <p>
          <a [routerLink]="[]" [queryParams]="toAll" queryParamsHandling="merge">See all crates</a>
        </p>
      </div>
    } @else if (outline.hasValue()) {
      <div class="filters">
        <app-search-field
          class="search"
          label="Narrow by name"
          [value]="q()"
          (changed)="go({ q: $event || null })"
        />
        <mat-chip-listbox
          aria-label="Only one kind of symbol"
          (change)="go({ kind: $event.value || null })"
        >
          @for (one of kinds(); track one.kind) {
            <mat-chip-option [value]="one.kind" [selected]="one.kind === kind()">
              <app-symbol-mark [kind]="one.kind" /> {{ one.words }}
            </mat-chip-option>
          }
        </mat-chip-listbox>
        @if (some().length) {
          <mat-chip-listbox
            multiple
            class="some"
            aria-label="Only some of the symbols"
            (change)="setSome($event.value ?? [])"
          >
            @for (one of some(); track one.key) {
              <mat-chip-option [value]="one.key" [selected]="one.on" [attr.data-only]="one.key">
                {{ one.words }}
              </mat-chip-option>
            }
          </mat-chip-listbox>
        }
      </div>
      <p class="count" role="status">{{ said() }}</p>
      @if (version().since) {
        <p class="changes">
          @if (changes(); as words) {
            {{ words }}.
            <a
              data-changes
              [routerLink]="[]"
              [queryParams]="toChanges()"
              queryParamsHandling="merge"
              >See what changed in this file</a
            >
          } @else {
            Nothing in this file has changed since the commit compared with.
          }
        </p>
      }

      @for (group of groups(); track group.key) {
        @if (group.owner) {
          <h3>{{ group.owner }}</h3>
        }
        <ul [class.inside]="group.owner" [class.scored]="scored()">
          @for (row of group.rows; track row.symbol.n) {
            <li class="row" [attr.data-change]="row.symbol.change || null">
              <svg class="mark" viewBox="0 0 16 16" role="img" [attr.aria-label]="row.kind">
                <path [attr.d]="row.mark" /></svg
              >&ngsp;<a
                class="name"
                [attr.data-symbol]="row.symbol.id"
                [routerLink]="[]"
                [queryParams]="row.way"
                queryParamsHandling="merge"
                >{{ row.symbol.name }}</a
              >&ngsp;<span class="sig" [title]="row.symbol.sig">{{ row.symbol.sig }}</span
              >&ngsp;<span class="lines">{{ row.lines }}</span
              >&ngsp;<span class="used">{{ row.usedBy }}</span>
              @if (row.similar || row.change) {
                &ngsp;<span class="news">
                  @if (row.change) {
                    <b>{{ row.change }}</b>&ngsp;
                  }
                  @if (row.similar) {
                    <span [attr.data-similar]="row.symbol.similar">{{ row.similar }}</span>
                  }
                </span>
              }
              @if (row.score) {
                &ngsp;<span
                  class="score"
                  [class.hard]="row.hard"
                  [attr.data-score]="row.symbol.metrics?.cognitive"
                  [title]="row.scores"
                  >{{ row.score }}</span
                >
              }
            </li>
          }
        </ul>
      } @empty {
        <div class="message">
          <p>No symbol of this file fits. Try another word, or all kinds.</p>
        </div>
      }

      @if (removed().length) {
        <h3>Removed since the commit compared with</h3>
        <ul>
          @for (row of removed(); track row.symbol.id) {
            <li class="row" data-change="removed">
              <svg class="mark" viewBox="0 0 16 16" role="img" [attr.aria-label]="row.kind">
                <path [attr.d]="row.mark" /></svg
              >&ngsp;<span class="name">{{ long(row.symbol) }}</span
              >&ngsp;<span class="sig" [title]="row.symbol.sig">{{ row.symbol.sig }}</span
              >&ngsp;<span class="lines">was in {{ row.lines }}</span>
            </li>
          }
        </ul>
      }
    }
  `,
  styles: `
    @use 'styles/tokens';

    :host {
      @include tokens.page;
      display: block;
    }
    h2 {
      font: 600 var(--text-l) / 1.3 var(--font-code);
      margin: 0 0 0.25rem;
      overflow-wrap: anywhere;
    }
    h3 {
      font: 600 var(--text-s) / 1.4 var(--font-code);
      margin: 0.9rem 0 0.2rem;
      overflow-wrap: anywhere;
    }
    .message {
      @include tokens.message;
      max-width: 46rem;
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
    ul {
      list-style: none;
      margin: 0;
      padding: 0;
    }
    /* A line along what belongs to a type or an impl, as beside a branch of the tree */
    .inside {
      border-inline-start: 1px solid var(--rule);
      margin-inline-start: 0.45rem;
      padding-inline-start: 0.75rem;
    }
    .candidate {
      font-family: var(--font-code);
      line-height: 1.5rem;
      overflow-wrap: anywhere;
    }
    .row {
      align-items: baseline;
      display: grid;
      gap: 0 0.6rem;
      grid-template:
        'mark name sig news lines used' auto / 1em minmax(0, 15rem) minmax(0, 1fr)
        auto 11rem 6.5rem;
      padding-block: 0.1rem;
    }
    .scored .row {
      grid-template:
        'mark name sig news score lines used' auto / 1em minmax(0, 15rem) minmax(0, 1fr)
        auto 7rem 11rem 6.5rem;
    }
    .row:hover {
      background: var(--panel);
    }
    .mark {
      align-self: start;
      fill: var(--dye);
      grid-area: mark;
      height: 1em;
      margin-top: 0.3rem;
      stroke: var(--dye);
      stroke-linejoin: round;
      stroke-width: 1.5;
      width: 1em;
    }
    .name {
      font-family: var(--font-code);
      font-size: var(--text-s);
      font-weight: 600;
      grid-area: name;
      justify-self: start;
      line-height: 1.5rem;
      min-width: 1.5rem;
      overflow-wrap: anywhere;
    }
    .sig {
      font-family: var(--font-code);
      font-size: var(--text-xs);
      grid-area: sig;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .lines,
    .used,
    .score {
      @include tokens.quiet;
      text-align: end;
      white-space: nowrap;
    }
    .lines {
      grid-area: lines;
    }
    .score {
      grid-area: score;
    }
    .hard {
      color: var(--ink);
      font-weight: 600;
    }
    .used {
      grid-area: used;
    }
    .news {
      font-size: var(--text-s);
      grid-area: news;
      white-space: nowrap;
    }
    .news b {
      font-weight: 600;
      margin-inline-end: 0.5rem;
    }
    .changes {
      margin: 0 0 0.6rem;
    }

    /* Too narrow for one line: the signature goes below the name */
    @media (max-width: 60rem) {
      .row {
        grid-template:
          'mark name used' auto
          '. sig lines' auto
          '. news news' auto / 1em minmax(0, 1fr) auto;
        padding-block: 0.25rem;
      }
      .scored .row {
        grid-template:
          'mark name used' auto
          '. sig lines' auto
          '. news score' auto / 1em minmax(0, 1fr) auto;
      }
    }
  `,
})
export class FileOutline {
  /** The path of the file, or the end of it. */
  readonly file = input.required<string>();
  /** What the address says: the text and the kind that narrow the outline. */
  readonly q = input('');
  readonly kind = input('');
  /** `1` for only those that have a similar symbol, and for only those that are new or changed. */
  readonly alike = input('');
  readonly changed = input('');
  /** Which commit is shown, and which one it is compared with. */
  readonly version = input<Version>({});
  /** The id of the index that answers now. */
  readonly index = input<number | null>();
  /** The whole path, once the tracker has found the file. */
  readonly found = output<string>();

  protected readonly go = injectAddress();
  protected readonly toAll = wayTo();

  protected readonly outline = httpResource<CodeOutline>(() => ({
    url: '/api/code/outline',
    params: query({ file: this.file(), ...this.version() }),
  }));
  private readonly answer = computed(() =>
    this.outline.hasValue() ? this.outline.value() : undefined,
  );
  protected readonly path = computed(() => this.answer()?.file.path ?? this.file());
  protected readonly missing = computed(() => isMissing(this.outline.error()));
  protected readonly candidates = computed(
    () =>
      candidatesOf<CodeFile>(this.outline.error())?.map(({ path }) => ({
        path,
        way: wayTo({ file: path }),
      })) ?? null,
  );

  /** Whether any function of the file has scores: only then is there a place for them. */
  protected readonly scored = computed(
    () => !!this.answer()?.symbols.some((symbol) => symbol.metrics),
  );
  protected readonly kinds = computed(() => kindsIn(this.answer()?.symbols ?? []));
  private readonly all = computed(() => outlineOf(this.answer()?.symbols ?? []));

  /** The other ways to narrow, each only where a symbol of the file has it. */
  protected readonly some = computed(() => {
    const symbols = this.answer()?.symbols ?? [];
    const alike = symbols.filter((symbol) => symbol.similar).length;
    const changed = symbols.filter((symbol) => symbol.change).length;
    return [
      {
        key: 'alike',
        n: alike,
        on: this.alike() === '1',
        words: `${count(alike)} with a similar symbol`,
      },
      {
        key: 'changed',
        n: changed,
        on: this.changed() === '1',
        words: `${count(changed)} new or changed`,
      },
    ].filter((one) => one.n);
  });
  /** What the address asks for counts only where it leaves something. */
  private readonly only = computed<OnlySome>(() => {
    const on = this.some().filter((one) => one.on);
    return {
      alike: on.some((one) => one.key === 'alike'),
      changed: on.some((one) => one.key === 'changed'),
    };
  });
  protected readonly groups = computed(() =>
    narrowOutline(this.all(), this.q(), this.kind(), this.only()),
  );
  /** In one list: where they stood among the others is not known any more. */
  protected readonly removed = computed(() => {
    if (this.only().alike) return [];
    const all = outlineOf(this.answer()?.removed ?? []);
    return narrowOutline(all, this.q(), this.kind()).flatMap((group) => group.rows);
  });
  protected readonly long = longName;
  protected readonly changes = computed(() => changesWords(this.answer()?.file.changes));
  protected readonly toChanges = computed(() => wayToChanges({ file: this.path() }));
  protected readonly said = computed(() => {
    const answer = this.answer();
    if (!answer) return '';
    const shown = this.groups().reduce((n, group) => n + group.rows.length, 0);
    const words = amountWords(shown, answer.symbols.length, 'symbol');
    return shown === answer.symbols.length
      ? `${words} in ${count(answer.file.lines)} lines`
      : words;
  });

  constructor() {
    effect(() => {
      const path = this.answer()?.file.path;
      if (path) untracked(() => this.found.emit(path));
    });
    onNewIndex(this.index, () => this.outline.reload());
  }

  protected setSome(on: string[]): void {
    this.go({
      alike: on.includes('alike') ? 1 : null,
      changed: on.includes('changed') ? 1 : null,
    });
  }
}
