import { httpResource } from '@angular/common/http';
import { Component, computed, input, linkedSignal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { RouterLink } from '@angular/router';
import { CodePair, CodeSymbol } from '../../core/models';
import { query, totalOf } from '../../core/paging';
import { LoadState } from '../../shared/load-state';
import { amountWords, onNewIndex, pathInCrate, wayTo } from './browse-model';
import { Version, alikeWords, count, longName } from './code-model';

const PAGE = 20;

interface Held {
  crate: string;
  rows: readonly CodePair[];
  total: number;
}

/**
 * The pairs of similar symbols of a crate, the most alike first. A crate without any has nothing
 * here: most have none, and a heading over nothing would be in the way.
 */
@Component({
  selector: 'app-crate-pairs',
  imports: [LoadState, MatButtonModule, RouterLink],
  template: `
    @if (pairs().length || answer.error()) {
      <section aria-labelledby="crate-pairs">
        <h3 id="crate-pairs">Similar symbols</h3>
        <p class="intro">
          Pairs that do alike things or have equal text, with at least one of the two in this crate.
          What is wrong in one may be wrong in the other.
        </p>
        <app-load-state
          what="the similar symbols"
          [loading]="answer.isLoading()"
          [error]="answer.error()"
          (again)="answer.reload()"
        />
        <ol>
          @for (pair of pairs(); track pair.key) {
            <li [attr.data-pair]="pair.key">
              @for (one of pair.both; track one.id) {
                <p class="one">
                  <a [routerLink]="[]" [queryParams]="one.way" queryParamsHandling="merge">{{
                    one.name
                  }}</a>&ngsp;<span class="place">{{ one.place }}</span>
                </p>
              }
              <p class="how">{{ pair.how }}</p>
            </li>
          }
        </ol>
        <p class="count" role="status">{{ said() }}</p>
        @if (total() > first) {
          <!-- It stays when all are shown, so that the focus is not lost with it -->
          <button
            matButton="outlined"
            type="button"
            disabledInteractive
            [disabled]="!rest() || answer.isLoading()"
            (click)="more()"
          >
            {{ rest() ? 'Show ' + rest() + ' more' : 'All are shown' }}
          </button>
        }
      </section>
    }
  `,
  styles: `
    @use 'styles/tokens';

    :host {
      display: block;
    }
    h3 {
      @include tokens.heading;
      margin: 1.75rem 0 0.35rem;
    }
    .intro,
    .place,
    .how {
      @include tokens.quiet;
    }
    .intro {
      margin: 0 0 0.6rem;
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
    .one,
    .how {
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
export class CratePairs {
  readonly crate = input.required<string>();
  readonly version = input<Version>({});
  readonly index = input<number | null>();

  protected readonly first = PAGE;
  private readonly offset = linkedSignal({
    source: () => [this.crate(), this.version().commit],
    computation: () => 0,
  });
  protected readonly answer = httpResource<CodePair[]>(() => ({
    url: '/api/code/similar',
    params: query({
      crate: this.crate(),
      limit: PAGE,
      offset: this.offset() || null,
      commit: this.version().commit,
    }),
  }));

  /** All pages so far. A page that loads leaves those before it where they are. */
  private readonly held = linkedSignal<
    { crate: string; offset: number; now: CodePair[] | undefined; total: number },
    Held
  >({
    source: () => {
      const now = this.answer.hasValue() ? this.answer.value() : undefined;
      const offset = this.offset();
      const total = now ? totalOf(this.answer.headers(), offset + now.length) : 0;
      return { crate: this.crate(), offset, now, total };
    },
    computation: ({ crate, offset, now, total }, before) => {
      const held = before?.value.crate === crate ? before.value : { crate, rows: [], total: 0 };
      return now ? { crate, rows: [...held.rows.slice(0, offset), ...now], total } : held;
    },
  });

  protected readonly pairs = computed(() =>
    this.held().rows.map((pair) => ({
      key: `${pair.a.n}-${pair.b.n}`,
      // The one of this crate first, so that one knows on which side to look for it
      both: (pair.a.crate === this.crate() ? [pair.a, pair.b] : [pair.b, pair.a]).map((symbol) => ({
        id: symbol.id,
        name: longName(symbol),
        place: placeOfSymbol(symbol),
        way: wayTo({ at: symbol.id }),
      })),
      how: alikeWords(pair).join(', '),
    })),
  );
  protected readonly total = computed(() => this.held().total);
  /** How many the next page has. */
  protected readonly rest = computed(() => Math.min(this.total() - this.pairs().length, PAGE));
  protected readonly said = computed(() => amountWords(this.pairs().length, this.total(), 'pair'));

  constructor() {
    onNewIndex(this.index, () => {
      if (this.offset()) this.offset.set(0);
      else this.answer.reload();
    });
  }

  protected more(): void {
    if (this.rest() > 0 && !this.answer.isLoading()) this.offset.set(this.pairs().length);
  }
}

function placeOfSymbol({ crate, path, line }: CodeSymbol): string {
  return `in ${crate}, ${pathInCrate(path ?? '', crate)} line ${count(line ?? 0)}`;
}
