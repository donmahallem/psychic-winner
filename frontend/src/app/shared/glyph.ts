import { Component, booleanAttribute, computed, input } from '@angular/core';
import { SHAPE, State, isHollow, stateOf } from '../core/look';
import { GraphNode, NodeKind } from '../core/models';

/**
 * The mark of a node, as it stands on the map: its shape says what it is, its colour its state.
 * It is a picture only; the state stands in words beside it wherever it matters.
 */
@Component({
  selector: 'app-glyph',
  host: { 'aria-hidden': 'true', '[class.on-plate]': 'onPlate()' },
  template: `
    <svg viewBox="0 0 16 16" [attr.data-state]="state()" [class.hollow]="hollow()">
      @switch (shape()) {
        @case ('disc') {
          <circle cx="8" cy="8" r="5.5" />
        }
        @case ('square') {
          <rect x="3.25" y="3.25" width="9.5" height="9.5" />
        }
        @case ('diamond') {
          <path d="M8 1.75 14.25 8 8 14.25 1.75 8Z" />
        }
        @case ('triangle') {
          <path d="M8 2.5 14 13H2Z" />
        }
        @case ('ring') {
          <circle class="always-hollow" cx="8" cy="8" r="4.75" />
        }
      }
    </svg>
  `,
  styles: `
    /* Its middle lies on the middle of the capitals and figures beside it, 0.35em up */
    :host {
      display: inline-block;
      flex: none;
      height: 1em;
      line-height: 0;
      vertical-align: -0.15em;
      width: 1em;
    }
    svg {
      --c: var(--ink-soft);
      display: block;
      fill: var(--c);
      height: 100%;
      stroke: var(--c);
      stroke-linejoin: round;
      stroke-width: 1.5;
      width: 100%;
    }
    .hollow,
    .always-hollow {
      fill: none;
    }
    .always-hollow {
      stroke-width: 2.5;
    }
    svg[data-state='open'] {
      --c: var(--state-open);
    }
    svg[data-state='review'] {
      --c: var(--state-review);
    }
    svg[data-state='partial'] {
      --c: var(--state-partial);
    }
    svg[data-state='blocked'] {
      --c: var(--state-blocked);
    }
    svg[data-state='done'] {
      --c: var(--state-done);
    }
    svg[data-state='off'] {
      --c: var(--state-off);
    }
    :host(.on-plate) svg {
      --c: var(--scribe-dim);
    }
    :host(.on-plate) svg[data-state='open'] {
      --c: var(--mark-open);
    }
    :host(.on-plate) svg[data-state='review'] {
      --c: var(--mark-review);
    }
    :host(.on-plate) svg[data-state='partial'] {
      --c: var(--mark-partial);
    }
    :host(.on-plate) svg[data-state='blocked'] {
      --c: var(--mark-blocked);
    }
    :host(.on-plate) svg[data-state='done'] {
      --c: var(--mark-done);
    }
    :host(.on-plate) svg[data-state='off'] {
      --c: var(--mark-off);
    }
  `,
})
export class Glyph {
  /** A node of the graph, or only a kind with a state. */
  readonly node = input<GraphNode>();
  readonly kind = input<NodeKind>();
  readonly as = input<State>();
  /** On the dye of the plate the marks are brighter. */
  readonly onPlate = input(false, { transform: booleanAttribute });

  protected readonly shape = computed(() => SHAPE[this.node()?.type ?? this.kind() ?? 'finding']);
  protected readonly state = computed<State>(() => {
    const node = this.node();
    return this.as() ?? (node ? stateOf(node) : 'plain');
  });
  protected readonly hollow = computed(() => {
    const node = this.node();
    return !!node && isHollow(node);
  });
}
