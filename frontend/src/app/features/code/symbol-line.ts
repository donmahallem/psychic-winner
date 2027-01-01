import { Component, computed, input } from '@angular/core';
import { CodeSymbol } from '../../core/models';
import { changeWords, homeOf, kindWords, markKind, similarMark } from './code-model';
import { SymbolMark } from './symbol-mark';

/** A symbol to pick: its name, what it is and where, and its id in small to tell it by. */
@Component({
  selector: 'app-symbol-line',
  imports: [SymbolMark],
  template: `
    <app-symbol-mark [kind]="kind()" [home]="home()" />
    <span class="text">
      <!-- Without the spaces a screen reader would read the parts as one word. They stand inside
           the elements: a space beside a block is dropped when the template is compiled. -->
      <span class="name">{{ symbol().name }}</span>
      <span class="kind">{{ ' ' + words() }}</span>
      @if (change(); as word) {
        <span class="change" [attr.data-change]="symbol().change">{{ ' ' + word }}</span>
      }
      @if (similar(); as words) {
        <span class="kind" [attr.data-similar]="symbol().similar">{{ ', ' + words }}</span>
      }
      <span class="id">{{ ' ' + symbol().id }}</span>
    </span>
  `,
  styles: `
    @use 'styles/tokens';

    :host {
      column-gap: 0.5rem;
      display: grid;
      grid-template-columns: auto minmax(0, 1fr);
      line-height: 1.35;
    }
    app-symbol-mark {
      margin-top: 0.15em;
    }
    .name {
      font-family: var(--font-code);
      font-weight: 600;
      margin-inline-end: 0.25rem;
      overflow-wrap: anywhere;
    }
    .kind {
      @include tokens.quiet;
    }
    .change {
      font-size: var(--text-s);
      font-weight: 600;
      margin-inline-start: 0.5rem;
    }
    .id {
      color: var(--ink-soft);
      display: block;
      font-family: var(--font-code);
      font-size: var(--text-xs);
      overflow-wrap: anywhere;
    }
  `,
})
export class SymbolLine {
  readonly symbol = input.required<CodeSymbol>();

  protected readonly kind = computed(() => markKind(this.symbol()));
  /** There is no middle to see it from: only whether it is scx's own. */
  protected readonly home = computed(() => homeOf(this.symbol(), this.symbol()));
  protected readonly words = computed(() => kindWords(this.symbol()));
  protected readonly change = computed(() => changeWords(this.symbol().change));
  protected readonly similar = computed(() => similarMark(this.symbol()));
}
