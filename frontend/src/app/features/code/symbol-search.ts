import { httpResource } from '@angular/common/http';
import { Component, computed, input, output, signal } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { debounceTime, map } from 'rxjs';
import { explain } from '../../core/errors';
import { CodeCrate, CodeSymbol } from '../../core/models';
import { query, totalOf } from '../../core/paging';
import { Glyph } from '../../shared/glyph';
import { amountWords, cratesFor } from './browse-model';
import { Version, count } from './code-model';
import { SymbolLine } from './symbol-line';

const LIMIT = 20;
const MOST_CRATES = 5;

/** A field that finds a crate of scx, or a symbol of it or from outside, by words of its path. */
@Component({
  selector: 'app-symbol-search',
  imports: [
    MatAutocompleteModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    Glyph,
    SymbolLine,
  ],
  template: `
    <mat-form-field appearance="outline" subscriptSizing="dynamic">
      <mat-label>Find a crate or a symbol</mat-label>
      <mat-icon matPrefix svgIcon="search" />
      <input
        #box
        matInput
        type="search"
        autocomplete="off"
        spellcheck="false"
        [value]="text()"
        (input)="text.set(box.value)"
        [matAutocomplete]="found"
      />
      <mat-autocomplete
        #found="matAutocomplete"
        autoActiveFirstOption
        panelWidth="min(38rem, 94vw)"
        [displayWith]="asNothing"
        (optionSelected)="pick($event.option.value)"
      >
        @for (row of crateHits(); track row.crate) {
          <mat-option [value]="row">
            <span class="crate" [attr.data-crate]="row.crate">
              <app-glyph kind="crate" />
              <span
                ><strong>{{ row.crate }}</strong
                >&ngsp;<span class="size"
                  >Crate, {{ amount(row.files, row.files, 'file') }}</span
                ></span
              >
            </span>
          </mat-option>
        }
        @for (symbol of symbols(); track symbol.id) {
          <mat-option [value]="symbol"
            ><app-symbol-line class="hit" [symbol]="symbol"
          /></mat-option>
        } @empty {
          @if (failure()) {
            <mat-option disabled>{{ failure() }}</mat-option>
          } @else if (asked() && !hits.isLoading() && !crateHits().length) {
            <mat-option disabled>
              No crate or symbol fits. Each word has to be the beginning of a word in its name or
              its path.
            </mat-option>
          }
        }
        @if (rest(); as more) {
          <mat-option disabled>{{ more }} more match. Add a word to narrow them.</mat-option>
        }
      </mat-autocomplete>
    </mat-form-field>
  `,
  styles: `
    @use 'styles/tokens';

    :host {
      display: block;
    }
    mat-form-field {
      width: 100%;
    }
    /* In the columns of a symbol below it */
    .crate {
      align-items: baseline;
      column-gap: 0.5rem;
      display: grid;
      grid-template-columns: auto minmax(0, 1fr);
      padding-block: 0.35rem;
    }
    .crate strong {
      font-family: var(--font-code);
      font-weight: 600;
      margin-inline-end: 0.25rem;
    }
    .size {
      @include tokens.quiet;
    }
    .hit {
      padding-block: 0.35rem;
    }
  `,
})
export class SymbolSearch {
  /** All crates of scx: those that fit are offered before the symbols. */
  readonly crates = input<readonly CodeCrate[]>([]);
  readonly version = input<Version>({});
  readonly picked = output<CodeSymbol>();
  readonly crate = output<CodeCrate>();

  protected readonly amount = amountWords;
  protected readonly text = signal('');
  protected readonly asked = toSignal(
    toObservable(this.text).pipe(
      debounceTime(160),
      map((t) => t.trim()),
    ),
    { initialValue: '' },
  );
  protected readonly hits = httpResource<CodeSymbol[]>(
    () => {
      const q = this.asked();
      return q
        ? { url: '/api/code/symbols', params: query({ q, limit: LIMIT, ...this.version() }) }
        : undefined;
    },
    { defaultValue: [] },
  );
  protected readonly crateHits = computed(() =>
    cratesFor(this.asked(), this.crates(), MOST_CRATES),
  );
  protected readonly symbols = computed(() => (this.hits.hasValue() ? this.hits.value() : []));
  protected readonly rest = computed(() => {
    const shown = this.symbols().length;
    const more = shown ? totalOf(this.hits.headers(), shown) - shown : 0;
    return more > 0 ? count(more) : '';
  });
  protected readonly failure = computed(() => {
    const error = this.hits.error();
    return error ? `The search did not work. ${explain(error)}` : '';
  });

  /** The field is emptied when something is picked: it is a way to somewhere, not a value. */
  protected readonly asNothing = (): string => '';

  protected pick(one: CodeSymbol | CodeCrate): void {
    this.text.set('');
    if ('files' in one) this.crate.emit(one);
    else this.picked.emit(one);
  }
}
