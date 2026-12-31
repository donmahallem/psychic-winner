import { Component, input } from '@angular/core';
import { State } from '../core/look';

/**
 * A state in words, in the colour of that state: `<app-state-tag state="review">in review</app-state-tag>`.
 * `findingState`, `leadState` and `pullState` of `core/look` give the state of a thing.
 */
@Component({
  selector: 'app-state-tag',
  host: { '[attr.data-state]': 'state()' },
  template: `<ng-content />`,
  styles: `
    :host {
      --c: var(--ink-soft);
      border: 1px solid var(--c);
      border-radius: var(--radius-s);
      color: var(--c);
      display: inline-block;
      font-size: var(--text-s);
      line-height: 1.3;
      padding: 0 0.4rem;
      white-space: nowrap;
    }
    :host([data-state='open']) {
      --c: var(--state-open);
    }
    :host([data-state='review']) {
      --c: var(--state-review);
    }
    :host([data-state='partial']) {
      --c: var(--state-partial);
    }
    :host([data-state='blocked']) {
      --c: var(--state-blocked);
    }
    :host([data-state='done']) {
      --c: var(--state-done);
    }
    :host([data-state='off']) {
      --c: var(--state-off);
    }
  `,
})
export class StateTag {
  readonly state = input<State>('plain');
}
