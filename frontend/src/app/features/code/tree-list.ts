import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import {
  Choices,
  Twig,
  TwoSides,
  alikeWords,
  changeWords,
  cutWords,
  emptyWords,
  homeOf,
  lineWords,
  markKind,
  markedWords,
  relationWords,
  whatWords,
} from './code-model';
import { SymbolMark } from './symbol-mark';

/** The parts of the tree as nested lists: all that the picture says, in words. */
@Component({
  selector: 'app-tree-list',
  imports: [MatButtonModule, NgTemplateOutlet, SymbolMark],
  template: `
    @let middle = tree().middle;
    <div
      class="row"
      [class.chosen]="middle.key === chosen()"
      [attr.data-change]="middle.symbol.change || null"
    >
      <button
        type="button"
        class="name"
        [attr.aria-pressed]="middle.key === chosen()"
        (click)="choose.emit(middle.key)"
      >
        <app-symbol-mark [kind]="mark(middle)" [home]="home(middle)" />
        <span>{{ middle.symbol.name }}</span>
      </button>
      <span class="facts">
        <span>{{ what(middle) }}, in the middle</span>
        @for (words of news(middle); track words) {
          <span class="cut">{{ words }}</span>
        }
        @if (cut(middle); as words) {
          <span class="cut">{{ words }}</span>
        }
      </span>
    </div>

    @for (side of sides(); track side.name) {
      <section [attr.aria-label]="side.heading" [attr.data-part]="side.name">
        <h2>{{ side.heading }}</h2>
        @if (side.twigs.length) {
          <ng-container
            [ngTemplateOutlet]="branch"
            [ngTemplateOutletContext]="{ $implicit: side.twigs }"
          />
        } @else {
          <p class="none">{{ side.empty }}</p>
        }
      </section>
    }

    <ng-template #branch let-twigs>
      <ul>
        @for (twig of twigs; track twig.key) {
          <li>
            <div
              class="row"
              [class.chosen]="twig.key === chosen()"
              [attr.data-change]="twig.symbol.change || null"
              [attr.data-similar]="twig.marked || null"
            >
              <button
                type="button"
                class="name"
                [attr.aria-pressed]="twig.key === chosen()"
                (click)="choose.emit(twig.key)"
              >
                <app-symbol-mark [kind]="mark(twig)" [home]="home(twig)" />
                <span>{{ twig.symbol.name }}</span>
              </button>
              <span class="facts">
                <span>{{ what(twig) }}</span>
                @for (words of hangs(twig); track words) {
                  <span>{{ words }}</span>
                }
                @if (twig.symbol.path) {
                  <span class="path">{{ twig.symbol.path }}, line {{ twig.symbol.line }}</span>
                }
                @for (words of news(twig); track words) {
                  <span class="cut">{{ words }}</span>
                }
                @if (cut(twig); as words) {
                  <span class="cut">{{ words }}</span>
                }
              </span>
              @if (twig.key === chosen()) {
                <button
                  matButton="outlined"
                  type="button"
                  class="to-middle"
                  (click)="centre.emit(twig.key)"
                >
                  Put in the middle
                </button>
              }
            </div>
            @if (twig.children.length) {
              <ng-container
                [ngTemplateOutlet]="branch"
                [ngTemplateOutletContext]="{ $implicit: twig.children }"
              />
            }
          </li>
        }
      </ul>
    </ng-template>
  `,
  styles: `
    @use 'styles/tokens';

    :host {
      box-sizing: border-box;
      display: block;
      padding: 1rem 1.25rem 2rem;
    }
    section {
      margin-top: 1.25rem;
    }
    h2 {
      @include tokens.heading;
      margin-bottom: 0.5rem;
      overflow-wrap: anywhere;
    }
    ul {
      list-style: none;
      margin: 0;
      padding: 0;
    }
    /* A line along each branch, so that the eye finds back to what it belongs to */
    ul ul {
      border-inline-start: 1px solid var(--rule);
      margin-inline-start: 0.45rem;
      padding-inline-start: 0.75rem;
    }
    .row {
      border-radius: var(--radius-s);
      padding: 0.25rem 0.4rem;
    }
    .chosen {
      background: var(--panel);
      outline: 1px solid var(--brass-ink);
    }
    .name {
      align-items: baseline;
      background: none;
      border: 0;
      border-radius: var(--radius-s);
      color: var(--dye);
      cursor: pointer;
      display: inline-flex;
      font-family: var(--font-code);
      font-size: var(--text-s);
      font-weight: 600;
      gap: 0.45rem;
      min-height: 24px;
      overflow-wrap: anywhere;
      padding: 0.15rem 0;
      text-align: start;
    }
    .name:hover {
      text-decoration: underline;
    }
    app-symbol-mark {
      align-self: center;
    }
    .facts {
      @include tokens.quiet;
      display: flex;
      flex-wrap: wrap;
      gap: 0 1rem;
      padding-inline-start: 1.3rem;
    }
    .path {
      @include tokens.path-text;
    }
    .cut {
      color: var(--ink);
    }
    .to-middle {
      margin: 0.35rem 0 0.25rem 1.3rem;
    }
    .none {
      color: var(--ink-soft);
      margin: 0;
    }
  `,
})
export class TreeList {
  readonly tree = input.required<TwoSides>();
  /** What the tree was asked for: it says why a side is empty. */
  readonly choices = input.required<Choices>();
  readonly chosen = input.required<string>();
  readonly choose = output<string>();
  readonly centre = output<string>();

  protected readonly sides = computed(() => {
    const tree = this.tree();
    const { name } = tree.middle.symbol;
    return [
      {
        name: 'up',
        heading: `What refers to ${name}`,
        twigs: tree.up,
        empty: emptyWords(tree, 'up', this.choices()),
      },
      {
        name: 'down',
        heading: `What ${name} refers to`,
        twigs: tree.down,
        empty: emptyWords(tree, 'down', this.choices()),
      },
      {
        name: 'similar',
        heading: `What is similar to ${name}`,
        twigs: tree.similar,
        empty: '',
      },
      // Most symbols have no similar one, so unlike a side that is empty it needs no word
    ].filter((part) => part.name !== 'similar' || part.twigs.length);
  });

  protected readonly cut = cutWords;

  /** What joins a symbol to the one before it: the relation and its line, or how alike they are. */
  protected hangs(twig: Twig): string[] {
    return twig.pair
      ? alikeWords(twig.pair)
      : [relationWords(twig), lineWords(twig)].filter(Boolean);
  }

  /** What the marks of the picture say. */
  protected news(twig: Twig): string[] {
    return [changeWords(twig.symbol.change), markedWords(twig)].filter(Boolean);
  }

  protected mark(twig: Twig) {
    return markKind(twig.symbol);
  }

  protected home(twig: Twig) {
    return homeOf(twig.symbol, this.tree().middle.symbol);
  }

  protected what(twig: Twig): string {
    return whatWords(twig.symbol);
  }
}
