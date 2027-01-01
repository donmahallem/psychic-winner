import { httpResource } from '@angular/common/http';
import { Component, computed, input, signal } from '@angular/core';
import { MatChipListboxChange, MatChipsModule } from '@angular/material/chips';
import { RouterLink } from '@angular/router';
import { CodeScores, CodeSymbol } from '../../core/models';
import { query, totalOf } from '../../core/paging';
import { LoadState } from '../../shared/load-state';
import { amountWords, onNewIndex, pathInCrate, wayTo } from './browse-model';
import { SCORES, Version, longName, scoreWords } from './code-model';

const MOST = 10;

/** The functions of a crate with the worst scores, by one of the four. */
@Component({
  selector: 'app-crate-scores',
  imports: [LoadState, MatChipsModule, RouterLink],
  template: `
    <section aria-labelledby="crate-scores">
      <h3 id="crate-scores">Most complex functions</h3>
      <mat-chip-listbox aria-label="By which score" [required]="true" (change)="choose($event)">
        @for (score of all; track score.key) {
          <mat-chip-option [value]="score.key" [selected]="score.key === by()">{{
            score.label
          }}</mat-chip-option>
        }
      </mat-chip-listbox>
      <p class="intro">{{ means() }}</p>
      <app-load-state
        what="the scores"
        [loading]="answer.isLoading()"
        [error]="answer.error()"
        (again)="answer.reload()"
      />
      <ol>
        @for (row of rows(); track row.id) {
          <li [attr.data-scored]="row.id">
            <p>
              <a [routerLink]="[]" [queryParams]="row.way" queryParamsHandling="merge">{{
                row.name
              }}</a>&ngsp;<span class="place">{{ row.place }}</span>
            </p>
            <p class="how">{{ row.how }}</p>
          </li>
        }
      </ol>
      <p class="count" role="status">{{ said() }}</p>
    </section>
  `,
  styles: `
    @use 'styles/tokens';

    :host {
      display: block;
    }
    h3 {
      @include tokens.heading;
      margin: 1.75rem 0 0.6rem;
    }
    .intro,
    .place,
    .how {
      @include tokens.quiet;
    }
    .intro {
      margin: 0.5rem 0 0.6rem;
    }
    ol {
      border-top: 1px solid var(--rule);
      list-style: none;
      margin: 0;
      padding: 0;
    }
    li {
      border-bottom: 1px solid var(--rule);
      padding: 0.45rem 0.4rem;
    }
    li p {
      margin: 0;
    }
    a {
      font-family: var(--font-code);
      font-size: var(--text-s);
      font-weight: 600;
      line-height: 1.5rem;
      margin-inline-end: 0.4rem;
      overflow-wrap: anywhere;
    }
    .place {
      overflow-wrap: anywhere;
    }
    .count {
      @include tokens.count-line;
      margin-top: 0.6rem;
    }
  `,
})
export class CrateScores {
  readonly crate = input.required<string>();
  readonly version = input<Version>({});
  readonly index = input<number | null>();

  protected readonly all = SCORES;
  protected readonly by = signal<keyof CodeScores>('cognitive');
  protected readonly means = computed(
    () => SCORES.find((score) => score.key === this.by())?.means ?? '',
  );
  protected readonly answer = httpResource<CodeSymbol[]>(() => ({
    url: '/api/code/symbols',
    params: query({
      crate: this.crate(),
      sort: this.by(),
      limit: MOST,
      commit: this.version().commit,
    }),
  }));
  protected readonly rows = computed(() =>
    (this.answer.hasValue() ? this.answer.value() : []).map((symbol) => ({
      id: symbol.id,
      name: longName(symbol),
      place: `${pathInCrate(symbol.path ?? '', symbol.crate)} line ${symbol.line}`,
      how: scoreWords(symbol).join(', '),
      way: wayTo({ at: symbol.id }),
    })),
  );
  protected readonly said = computed(() => {
    if (!this.answer.hasValue()) return '';
    const shown = this.rows().length;
    return amountWords(shown, totalOf(this.answer.headers(), shown), 'function');
  });

  constructor() {
    onNewIndex(this.index, () => this.answer.reload());
  }

  protected choose({ value }: MatChipListboxChange): void {
    if (value) this.by.set(value);
  }
}
