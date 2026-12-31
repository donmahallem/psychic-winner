import { Component, booleanAttribute, computed, input } from '@angular/core';
import { findingState, findingWords } from '../core/look';
import { FindingStatus } from '../core/models';
import { MapLink } from './map-link';
import { Ref } from './ref';
import { StateTag } from './state-tag';

/**
 * A finding in a list: its number, state and title, with the ways to its page and to the map.
 * `<app-finding-line [number]="f.id" [status]="f.status" [title]="f.title" />`. What stands
 * between the tags follows the title in small grey text, such as its old name or a reason.
 *
 * For a column of a table: `[lines]="2"` cuts the title (and what follows it) after two lines and
 * shows it in full under the pointer, `below` gives it a row of its own under the number.
 */
@Component({
  selector: 'app-finding-line',
  imports: [MapLink, Ref, StateTag],
  template: `
    <app-ref [id]="id()" [state]="state()" />
    <app-state-tag [state]="state()">{{ words() }}</app-state-tag>
    <span
      class="text"
      [class.below]="below()"
      [class.cut]="lines()"
      [style.--lines]="lines()"
      [attr.title]="lines() ? title() : null"
      >{{ title() }} <span class="more"><ng-content /></span
    ></span>
    <app-map-link [id]="id()" />
  `,
  styles: `
    @use 'styles/tokens';

    :host {
      align-items: baseline;
      display: flex;
      flex-wrap: wrap;
      gap: 0.1rem 0.6rem;
      min-width: 0;
    }
    .text {
      flex: 1 1 14rem;
      min-width: 0;
      overflow-wrap: anywhere;
    }
    .below {
      flex-basis: 100%;
      order: 1;
    }
    /* The height cuts it too, should the build drop the first of the prefixed lines */
    .cut {
      -webkit-box-orient: vertical;
      -webkit-line-clamp: var(--lines);
      display: -webkit-box;
      line-height: 1.45;
      max-height: calc(var(--lines) * 1.45em);
      overflow: hidden;
    }
    .more {
      @include tokens.quiet;
    }
    app-map-link {
      align-self: flex-start;
      margin-block: -0.2rem;
    }
  `,
})
export class FindingLine {
  readonly number = input.required<number>();
  readonly status = input.required<FindingStatus>();
  readonly title = input.required<string>();
  /** The most lines that the title may take. As many as it needs if it is left out. */
  readonly lines = input<number>();
  readonly below = input(false, { transform: booleanAttribute });

  protected readonly id = computed(() => `F${this.number()}`);
  protected readonly state = computed(() => findingState(this.status()));
  protected readonly words = computed(() => findingWords(this.status()));
}
