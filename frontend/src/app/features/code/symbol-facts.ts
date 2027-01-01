import { Component, computed, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { RouterLink } from '@angular/router';
import { CodeSymbol } from '../../core/models';
import { CommandLine } from '../../shared/command-line';
import { wayTo } from './browse-model';
import {
  Twig,
  Version,
  alikeWords,
  cutWords,
  firstLine,
  homeOf,
  kindWords,
  lineWords,
  longName,
  markKind,
  relationWords,
  scoreWords,
  similarWords,
  spanWords,
  symbolCount,
} from './code-model';
import { SymbolChanges } from './symbol-changes';
import { SymbolMark } from './symbol-mark';

/** The facts about the chosen symbol, beside the picture. No source text. */
@Component({
  selector: 'app-symbol-facts',
  imports: [MatButtonModule, RouterLink, CommandLine, SymbolChanges, SymbolMark],
  template: `
    @let s = twig().symbol;
    <p class="what">
      <app-symbol-mark [kind]="mark()" [home]="home()" />
      {{ kind() }}
    </p>
    <h2>{{ s.name }}</h2>
    @if (doc(); as line) {
      <p class="doc">{{ line }}</p>
    }
    <app-command-line what="id" [command]="s.id" />

    @if (s.sig) {
      <h3>Signature</h3>
      <p class="sig">{{ s.sig }}</p>
    }

    <dl>
      @if (twig().pair) {
        <div data-pair>
          <dt>Compared with {{ middleName() }}</dt>
          @for (words of alike(); track words) {
            <dd>{{ words }}</dd>
          }
        </div>
      } @else if (relation(); as words) {
        <div>
          <dt>In the tree</dt>
          <dd>{{ words }}</dd>
          @if (where(); as place) {
            <dd>{{ place }}</dd>
          }
        </div>
      }
      @if (s.owner; as type) {
        <div>
          <dt>Belongs to</dt>
          <dd class="code">{{ type }}</dd>
        </div>
      }
      <div>
        <dt>Crate</dt>
        <dd class="code">
          <a
            [attr.data-crate]="s.crate"
            [routerLink]="[]"
            [queryParams]="toCrate()"
            queryParamsHandling="merge"
            >{{ s.crate }}</a
          >
        </dd>
      </div>
      @if (s.path) {
        <div>
          <dt>File</dt>
          <dd class="code">
            <a
              [attr.data-file]="s.path"
              [routerLink]="[]"
              [queryParams]="toFile()"
              queryParamsHandling="merge"
              >{{ s.path }}</a
            >
          </dd>
        </div>
        <div>
          <dt>Lines</dt>
          <dd>{{ lines() }}</dd>
        </div>
      }
      <div>
        <dt>Called or used by</dt>
        <dd>{{ referredBy() }}</dd>
      </div>
      <div>
        <dt>Calls or uses</dt>
        <dd>{{ refersTo() }}</dd>
      </div>
      @if (scores(); as words) {
        <div data-scores>
          <dt>Complexity</dt>
          @for (line of words; track line) {
            <dd>{{ line }}</dd>
          }
        </div>
      }
      @if (similar(); as words) {
        <div [attr.data-similar]="s.similar">
          <dt>Similar to it</dt>
          <dd>{{ words }}</dd>
        </div>
      }
    </dl>

    @if (s.change && version().since) {
      <app-symbol-changes [symbol]="s" [version]="version()" />
    }

    @if (cut(); as words) {
      <p class="cut">{{ words }}</p>
    }
    <!-- It stays where it is and keeps the focus when it has done its work -->
    <button
      matButton="filled"
      type="button"
      disabledInteractive
      [disabled]="inMiddle()"
      (click)="putInMiddle()"
    >
      {{ inMiddle() ? 'In the middle' : 'Put in the middle' }}
    </button>
  `,
  styles: `
    @use 'styles/tokens';

    :host {
      box-sizing: border-box;
      display: block;
      padding: 1rem 1rem 2rem;
    }
    .what {
      align-items: center;
      color: var(--ink-soft);
      display: flex;
      gap: 0.4rem;
      margin: 0;
    }
    h2 {
      @include tokens.heading(var(--text-xl));
      margin-top: 0.35rem;
      overflow-wrap: anywhere;
    }
    .doc {
      font-size: var(--text-read);
      line-height: 1.35;
      margin: 0.25rem 0 0;
      overflow-wrap: anywhere;
    }
    app-command-line {
      display: flex;
      margin-top: 0.75rem;
    }
    h3 {
      color: var(--ink-soft);
      font: 400 var(--text-s) / 1.3 var(--font-ui);
      margin: 0.9rem 0 0.2rem;
    }
    .sig {
      @include tokens.path-text;
      margin: 0;
      white-space: pre-wrap;
    }
    dl {
      border-block: 1px solid var(--rule);
      display: grid;
      gap: 0.5rem;
      margin: 0.9rem 0;
      padding: 0.6rem 0;
    }
    dt {
      color: var(--ink-soft);
      font-size: var(--text-s);
    }
    dd {
      margin: 0;
      overflow-wrap: anywhere;
    }
    .code {
      @include tokens.path-text;
    }
    .cut {
      margin: 0 0 0.9rem;
    }
  `,
})
export class SymbolFacts {
  readonly twig = input.required<Twig>();
  /** The symbol in the middle, which says what is near and what is not. */
  readonly middle = input.required<CodeSymbol>();
  /** Whether the tree shows what is similar to its middle. */
  readonly withSimilar = input(true);
  readonly version = input<Version>({});
  /** The key of the symbol to put in the middle. */
  readonly centre = output<string>();

  protected readonly home = computed(() => homeOf(this.twig().symbol, this.middle()));
  protected readonly kind = computed(() => kindWords(this.twig().symbol));
  protected readonly doc = computed(() => firstLine(this.twig().symbol.doc));
  protected readonly mark = computed(() => markKind(this.twig().symbol));
  protected readonly inMiddle = computed(() => this.twig().side === 'middle');
  protected readonly cut = computed(() => cutWords(this.twig()));
  protected readonly relation = computed(() => asSentence(relationWords(this.twig())));
  protected readonly where = computed(() => asSentence(lineWords(this.twig())));
  protected readonly middleName = computed(() => longName(this.middle()));
  protected readonly alike = computed(() => {
    const { pair } = this.twig();
    return pair ? alikeWords(pair).map(asSentence) : [];
  });
  protected readonly similar = computed(() => similarWords(this.twig(), this.withSimilar()));
  protected readonly scores = computed(() => {
    const words = scoreWords(this.twig().symbol);
    return words.length ? words.map(asSentence) : null;
  });
  protected readonly lines = computed(() => spanWords(this.twig().symbol));
  protected readonly toCrate = computed(() => wayTo({ crate: this.twig().symbol.crate }));
  protected readonly toFile = computed(() => wayTo({ file: this.twig().symbol.path ?? '' }));
  protected readonly referredBy = computed(() => symbolCount(this.twig().symbol.in));
  protected readonly refersTo = computed(() => {
    const { external, out } = this.twig().symbol;
    return external ? 'Not in the index: it has no file in scx' : symbolCount(out);
  });

  protected putInMiddle(): void {
    if (!this.inMiddle()) this.centre.emit(this.twig().key);
  }
}

function asSentence(words: string): string {
  return words.charAt(0).toUpperCase() + words.slice(1);
}
