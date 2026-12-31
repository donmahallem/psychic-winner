import { httpResource } from '@angular/common/http';
import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { CodeDiffSide, CodeSymbol, CodeSymbolDiff } from '../../core/models';
import { query } from '../../core/paging';
import { LoadState } from '../../shared/load-state';
import { wayTo } from './browse-model';
import { Version, count, longName, spanWords } from './code-model';
import { shortSha } from './commit-model';

/** What is different about a symbol since the commit compared with: its text, and who came and went. */
@Component({
  selector: 'app-symbol-changes',
  imports: [LoadState, RouterLink],
  template: `
    <h3>Since commit {{ sha() }}</h3>
    @if (symbol().change === 'added') {
      <p>It is new.</p>
    } @else {
      <p>Its text has changed.</p>
      <app-load-state
        what="the changes"
        [loading]="diff.isLoading()"
        [error]="diff.error()"
        (again)="diff.reload()"
      />
      @if (sigWas(); as sig) {
        <h4>Signature before</h4>
        <p class="sig">{{ sig }}</p>
      }
      @if (linesWere(); as lines) {
        <p>It was in lines {{ lines }}.</p>
      }
      @for (group of groups(); track group.words) {
        <h4>{{ group.words }}</h4>
        <ul>
          @for (one of group.symbols; track one.id) {
            <li>
              <a
                [attr.data-came]="group.came"
                [routerLink]="[]"
                [queryParams]="one.way"
                queryParamsHandling="merge"
                >{{ one.name }}</a
              >
              in {{ one.crate }}
            </li>
          }
        </ul>
      }
      @if (more(); as words) {
        <p>{{ words }}</p>
      }
    }
  `,
  styles: `
    @use 'styles/tokens';

    :host {
      border-bottom: 1px solid var(--rule);
      display: block;
      margin-bottom: 0.9rem;
      padding-bottom: 0.6rem;
    }
    h3 {
      @include tokens.heading;
    }
    h4 {
      color: var(--ink-soft);
      font: 400 var(--text-s) / 1.3 var(--font-ui);
      margin: 0.6rem 0 0.15rem;
    }
    p {
      margin: 0.2rem 0;
    }
    .sig {
      @include tokens.path-text;
      white-space: pre-wrap;
    }
    ul {
      list-style: none;
      margin: 0;
      padding: 0;
    }
    li {
      line-height: 1.5rem;
      overflow-wrap: anywhere;
    }
    a {
      font-family: var(--font-code);
      font-size: var(--text-s);
    }
  `,
})
export class SymbolChanges {
  readonly symbol = input.required<CodeSymbol>();
  readonly version = input.required<Version>();

  protected readonly sha = computed(() => shortSha(this.version().since ?? ''));
  protected readonly diff = httpResource<CodeSymbolDiff>(() => {
    const { id, change } = this.symbol();
    const { commit, since } = this.version();
    if (change !== 'changed' || !since) return undefined;
    return { url: '/api/code/diff/symbol', params: query({ id, from: since, to: commit }) };
  });
  private readonly answer = computed(() => (this.diff.hasValue() ? this.diff.value() : null));

  protected readonly sigWas = computed(() => {
    const answer = this.answer();
    const [before, now] = [answer?.from?.sig, answer?.to?.sig];
    return before && before !== now ? before : '';
  });
  protected readonly linesWere = computed(() => {
    const answer = this.answer();
    if (!answer?.from || !answer.to) return '';
    const before = spanWords(answer.from);
    return before === spanWords(answer.to) ? '' : before;
  });

  /**
   * Who came and who went. One that went may be gone altogether, so its link opens the commit
   * where it still is: there the relation can be seen too.
   */
  protected readonly groups = computed(() => {
    const answer = this.answer();
    if (!answer) return [];
    const { since } = this.version();
    const rows = (symbols: readonly CodeSymbol[], went: boolean) =>
      symbols.map((one) => ({
        id: one.id,
        name: longName(one),
        crate: one.crate,
        way: went
          ? { ...wayTo({ at: one.id }), commit: since ?? null, since: null }
          : wayTo({ at: one.id }),
      }));
    const there = `opens in commit ${this.sha()}`;
    const part = (side: CodeDiffSide, name: string) => [
      { came: 'added', words: `New ${name}`, symbols: rows(side.added, false) },
      { came: 'removed', words: `Former ${name}, ${there}`, symbols: rows(side.removed, true) },
    ];
    return [...part(answer.callers, 'callers'), ...part(answer.callees, 'callees')].filter(
      (group) => group.symbols.length,
    );
  });
  protected readonly more = computed(() => {
    const answer = this.answer();
    if (!answer) return '';
    const n = leftOut(answer.callers) + leftOut(answer.callees);
    return n ? `${count(n)} more came or went, not shown.` : '';
  });
}

function leftOut({ more }: CodeDiffSide): number {
  return typeof more === 'number' ? more : (more?.added ?? 0) + (more?.removed ?? 0);
}
