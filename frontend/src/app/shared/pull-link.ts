import { Component, booleanAttribute, computed, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { PullFacts, pullState, pullThreads, pullUrl, pullWords } from '../core/look';
import { MapLink } from './map-link';
import { StateTag } from './state-tag';

/**
 * A pull request: its number as a link to GitHub and, with `[pull]`, how it stands in words.
 * `<app-pull-link [number]="pr.number" [pull]="pr" map />`; `map` adds the way to it on the map.
 * `[pull]` takes any answer of the tracker about it, see `PullFacts` in `core/look`.
 */
@Component({
  selector: 'app-pull-link',
  imports: [MapLink, MatIconModule, StateTag],
  template: `
    <a
      class="github"
      [href]="url()"
      [attr.title]="title() || null"
      target="_blank"
      rel="noopener noreferrer"
      >#{{ number() }}<span class="aside-note"> on GitHub, opens beside the tracker</span
      ><mat-icon svgIcon="open"
    /></a>
    @if (pull(); as facts) {
      <app-state-tag [state]="state(facts)">{{ words(facts) }}</app-state-tag>
      @if (threads(facts); as open) {
        <span class="threads">{{ open }}</span>
      }
    }
    @if (map()) {
      <app-map-link [id]="node()" />
    }
  `,
  styles: `
    @use 'styles/tokens';

    :host {
      align-items: center;
      display: inline-flex;
      flex-wrap: wrap;
      gap: 0 0.4rem;
    }
    .github {
      align-items: center;
      display: inline-flex;
      font-weight: 600;
      gap: 0.2rem;
      /* A target of 24 px, also where several stand under each other (WCAG 2.2, target size) */
      min-height: 1.5rem;
      position: relative;
      text-decoration: none;
      white-space: nowrap;
    }
    .github:hover {
      text-decoration: underline;
    }
    /* As large as the text it stands in */
    .github mat-icon {
      flex: none;
      font-size: 1em;
      height: 1em;
      width: 1em;
    }
    .threads {
      @include tokens.quiet;
    }
  `,
})
export class PullLink {
  readonly number = input.required<number>();
  /** What the tracker says about it. Left out, only the number stands there. */
  readonly pull = input<PullFacts | null>();
  /** Its title, under the pointer, where it does not stand beside the link. */
  readonly title = input('');
  readonly map = input(false, { transform: booleanAttribute });

  protected readonly url = computed(() => pullUrl(this.number()));
  protected readonly node = computed(() => `PR${this.number()}`);
  protected readonly state = pullState;
  protected readonly words = pullWords;
  protected readonly threads = pullThreads;
}
