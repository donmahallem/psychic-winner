import { httpResource } from '@angular/common/http';
import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { injectAddress } from '../../core/address';
import { CodeChanges, CodeFile, CodeSymbol } from '../../core/models';
import { query, totalOf } from '../../core/paging';
import { LoadState } from '../../shared/load-state';
import { SearchField } from '../../shared/search-field';
import { amountWords, foldersOf, isMissing, onNewIndex, wayTo, wayToChanges } from './browse-model';
import { Version, changesWords, count, symbolCount } from './code-model';
import { CratePairs } from './crate-pairs';
import { CrateScores } from './crate-scores';
import { SymbolLine } from './symbol-line';

/** As many as the tracker gives at once. The largest crate has 380. */
const MOST_FILES = 500;
const MOST_SYMBOLS = 20;
/** With more files than this the folders are closed at first, so that one sees them all. */
const FEW_FILES = 100;

/**
 * A crate: its files by their folders, the symbols of it that are referred to most, its functions
 * with the worst scores, and its pairs of similar ones.
 */
@Component({
  selector: 'app-crate-view',
  imports: [CratePairs, CrateScores, LoadState, RouterLink, SearchField, SymbolLine],
  template: `
    <h2>{{ crate() }}</h2>
    @if (version().since) {
      <p class="changes">
        @if (changes(); as words) {
          {{ words }}.
        }
        <a data-changes [routerLink]="[]" [queryParams]="toChanges()" queryParamsHandling="merge"
          >See what changed in this crate</a
        >
      </p>
    }

    @if (has() === 'nothing') {
      <div class="message">
        <p>The index has no crate called "{{ crate() }}".</p>
        <p>
          <a [routerLink]="[]" [queryParams]="toAll" queryParamsHandling="merge">See all crates</a>
        </p>
      </div>
    } @else {
      <div class="parts">
        <section aria-labelledby="crate-files">
          <h3 id="crate-files">Files</h3>
          @if (has() === 'no files') {
            <p>
              This crate comes from outside, so it has no file in scx. What scx uses of it is in the
              index.
            </p>
          } @else {
            <app-search-field
              class="search"
              label="Narrow the files"
              [value]="q()"
              (changed)="go({ q: $event || null })"
            />
            <p class="count" role="status">{{ said() }}</p>
            <app-load-state
              what="the files"
              [loading]="files.isLoading()"
              [error]="filesError()"
              (again)="files.reload()"
            />
            @for (folder of folders(); track folder.path) {
              <details [open]="open()">
                <summary>
                  <span class="folder">{{ folder.path || './' }}</span>&ngsp;<span class="size">{{
                    folder.words
                  }}</span>
                </summary>
                <ul>
                  @for (row of folder.files; track row.file.path) {
                    <li>
                      <a
                        [attr.data-file]="row.file.path"
                        [routerLink]="[]"
                        [queryParams]="row.way"
                        queryParamsHandling="merge"
                        >{{ row.name }}</a>&ngsp;<span class="number"
                        >{{ number(row.file.lines) }} lines</span
                      >&ngsp;<span class="number">{{ symbols(row.file.symbols) }}</span>
                      @if (changed(row.file.changes); as words) {
                        &ngsp;<span class="file-changes" data-file-changes>{{ words }}</span>
                      }
                    </li>
                  }
                </ul>
              </details>
            } @empty {
              @if (q() && files.hasValue()) {
                <p>No file of this crate has "{{ q() }}" in its path.</p>
              }
            }
          }
        </section>

        <section aria-labelledby="crate-symbols">
          <h3 id="crate-symbols">Most referred to</h3>
          <app-load-state
            what="the symbols"
            [loading]="top.isLoading()"
            [error]="top.error()"
            (again)="top.reload()"
          />
          <ol class="top">
            @for (row of most(); track row.symbol.id) {
              <li>
                <a
                  [attr.data-symbol]="row.symbol.id"
                  [routerLink]="[]"
                  [queryParams]="row.way"
                  queryParamsHandling="merge"
                >
                  <app-symbol-line [symbol]="row.symbol" />&ngsp;<span class="used">{{
                    row.used
                  }}</span>
                </a>
              </li>
            }
          </ol>
          @if (scores()) {
            <app-crate-scores [crate]="crate()" [version]="version()" [index]="index()" />
          }
          @if (pairs()) {
            <app-crate-pairs [crate]="crate()" [version]="version()" [index]="index()" />
          }
        </section>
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
      overflow-wrap: anywhere;
    }
    h3 {
      @include tokens.heading;
      margin-bottom: 0.6rem;
    }
    .message {
      @include tokens.message;
      max-width: 46rem;
    }
    .parts {
      align-items: start;
      display: grid;
      gap: 1.5rem 2rem;
      grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
      margin-top: 1rem;
    }
    .search {
      max-width: 18rem;
    }
    .count {
      @include tokens.count-line;
      margin-top: 0.6rem;
    }
    details {
      border-top: 1px solid var(--rule);
    }
    summary {
      cursor: pointer;
      padding-block: 0.35rem;
    }
    .folder {
      font-family: var(--font-code);
      font-size: var(--text-s);
      font-weight: 600;
      margin-inline-end: 0.5rem;
      overflow-wrap: anywhere;
    }
    .size,
    .number {
      @include tokens.quiet;
    }
    ul,
    ol {
      list-style: none;
      margin: 0;
      padding: 0;
    }
    ul {
      padding-block-end: 0.5rem;
      padding-inline-start: 1.1rem;
    }
    ul li {
      align-items: baseline;
      display: grid;
      gap: 0 0.75rem;
      grid-template-columns: minmax(0, 1fr) 5.5rem 6.5rem;
    }
    ul a {
      font-family: var(--font-code);
      font-size: var(--text-s);
      justify-self: start;
      line-height: 1.5rem;
      overflow-wrap: anywhere;
    }
    .number {
      text-align: end;
    }
    .file-changes {
      font-size: var(--text-s);
      grid-column: 1 / -1;
    }
    .changes {
      margin: 0.35rem 0 0;
    }
    .top {
      border-top: 1px solid var(--rule);
    }
    .top li {
      border-bottom: 1px solid var(--rule);
    }
    .top a {
      color: inherit;
      display: block;
      padding: 0.45rem 0.4rem;
      text-decoration: none;
    }
    .top a:hover {
      background: var(--panel);
    }
    .used {
      @include tokens.quiet;
      margin-inline-start: 1.5rem;
    }

    @media (max-width: 60rem) {
      .parts {
        grid-template-columns: minmax(0, 1fr);
      }
    }
  `,
})
export class CrateView {
  readonly crate = input.required<string>();
  /** What the address says: the text that narrows the files. */
  readonly q = input('');
  /** The id of the index that answers now. */
  readonly index = input<number | null>();
  /** Which commit is shown, and which one it is compared with. */
  readonly version = input<Version>({});
  /** Whether the index knows similar symbols. */
  readonly pairs = input(false);
  /** Whether it knows scores of functions. */
  readonly scores = input(false);

  protected readonly go = injectAddress();
  protected readonly toAll = wayTo();
  protected readonly toChanges = computed(() => wayToChanges({ crate: this.crate() }));
  protected readonly number = count;
  protected readonly symbols = symbolCount;
  protected readonly changed = changesWords;

  protected readonly files = httpResource<CodeFile[]>(() => ({
    url: '/api/code/files',
    params: query({ crate: this.crate(), limit: MOST_FILES, ...this.version() }),
  }));
  protected readonly top = httpResource<CodeSymbol[]>(() => ({
    url: '/api/code/symbols',
    params: query({ crate: this.crate(), limit: MOST_SYMBOLS, ...this.version() }),
  }));
  /** What changed in all of its files together. */
  protected readonly changes = computed(() => {
    const sum: CodeChanges = { added: 0, changed: 0, removed: 0 };
    for (const { changes } of this.files.hasValue() ? this.files.value() : []) {
      if (!changes) continue;
      sum.added += changes.added;
      sum.changed += changes.changed;
      sum.removed += changes.removed;
    }
    return changesWords(sum);
  });

  /** A crate from outside has no files but symbols; one that does not exist has neither. */
  protected readonly has = computed(() => {
    const noFiles = this.files.hasValue()
      ? !this.files.value().length
      : isMissing(this.files.error());
    if (!noFiles) return 'files';
    if (this.top.hasValue()) return this.top.value().length ? 'no files' : 'nothing';
    // Not known yet, or it cannot be known: the list of symbols says why
    return isMissing(this.top.error()) ? 'nothing' : 'files';
  });
  protected readonly filesError = computed(() => {
    const error = this.files.error();
    return isMissing(error) ? null : error;
  });

  protected readonly folders = computed(() => {
    const files = this.files.hasValue() ? this.files.value() : [];
    return foldersOf(files, this.crate(), this.q()).map((folder) => ({
      ...folder,
      words: `${amountWords(folder.files.length, folder.files.length, 'file')}, ${count(folder.lines)} lines`,
    }));
  });
  protected readonly open = computed(
    () => !!this.q() || (this.files.hasValue() && this.files.value().length <= FEW_FILES),
  );
  protected readonly said = computed(() => {
    if (!this.files.hasValue()) return '';
    const all = totalOf(this.files.headers(), this.files.value().length);
    const shown = this.folders().reduce((n, folder) => n + folder.files.length, 0);
    return amountWords(shown, all, 'file');
  });
  protected readonly most = computed(() =>
    (this.top.hasValue() ? this.top.value() : []).map((symbol) => ({
      symbol,
      used: `${symbolCount(symbol.in)} ${symbol.in === 1 ? 'calls or uses' : 'call or use'} it`,
      way: wayTo({ at: symbol.id }),
    })),
  );

  constructor() {
    onNewIndex(this.index, () => {
      this.files.reload();
      this.top.reload();
    });
  }
}
