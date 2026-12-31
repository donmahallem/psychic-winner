import { Component, booleanAttribute, computed, input } from '@angular/core';
import { SYMBOL_PATH, symbolShape } from '../../core/look';
import { SymbolKind } from '../../core/models';
import { Home } from './code-model';

/**
 * The mark of a symbol, as it stands in the picture: its shape says what it is, its filling where
 * it lives. It is a picture only; both stand in words beside it.
 */
@Component({
  selector: 'app-symbol-mark',
  host: { 'aria-hidden': 'true', '[class.on-plate]': 'onPlate()', '[attr.data-home]': 'home()' },
  template: `<svg viewBox="0 0 16 16"><path [attr.d]="path()" /></svg>`,
  styles: `
    /* As the marks of the map: its middle lies on the middle of the capitals beside it */
    :host {
      --c: var(--dye);
      display: inline-block;
      flex: none;
      height: 1em;
      line-height: 0;
      vertical-align: -0.15em;
      width: 1em;
    }
    :host(.on-plate) {
      --c: var(--scribe);
    }
    svg {
      display: block;
      fill: var(--c);
      height: 100%;
      stroke: var(--c);
      stroke-linejoin: round;
      stroke-width: 1.5;
      width: 100%;
    }
    :host([data-home='scx']) svg {
      fill: color-mix(in srgb, var(--c) 35%, transparent);
    }
    :host([data-home='outside']) {
      --c: var(--ink-soft);
    }
    :host([data-home='outside'].on-plate) {
      --c: var(--scribe-dim);
    }
    :host([data-home='outside']) svg {
      fill: none;
    }
  `,
})
export class SymbolMark {
  readonly kind = input.required<SymbolKind>();
  readonly home = input<Home>('same');
  /** On the dye of the plate the marks are brighter. */
  readonly onPlate = input(false, { transform: booleanAttribute });

  protected readonly path = computed(() => SYMBOL_PATH[symbolShape(this.kind())]);
}
