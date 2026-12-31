import { Component, ElementRef, computed, input, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { pathInCrate, wayTo } from './browse-model';

/** Where one is in the code, and the way back: Code, the crate, the file, the symbol. */
@Component({
  selector: 'app-code-trail',
  imports: [RouterLink],
  template: `
    <nav aria-label="Where this is in the code">
      <ol>
        @for (step of before(); track step.words) {
          <li>
            <a [routerLink]="[]" [queryParams]="step.way" queryParamsHandling="merge">{{
              step.words
            }}</a>
            <span class="then" aria-hidden="true">/</span>
          </li>
        }
        <li>
          <span #here class="here" aria-current="page" tabindex="-1">{{ last() }}</span>
        </li>
      </ol>
    </nav>
  `,
  styles: `
    :host {
      display: block;
      font-size: var(--text-m);
      min-width: 0;
    }
    ol {
      display: flex;
      flex-wrap: wrap;
      list-style: none;
      margin: 0;
      padding: 0;
    }
    li {
      align-items: baseline;
      display: flex;
      min-width: 0;
    }
    a,
    .here {
      line-height: 24px;
      overflow-wrap: anywhere;
    }
    a {
      display: inline-block;
      min-width: 24px;
    }
    .here {
      color: var(--ink);
      font-weight: 600;
    }
    .then {
      margin-inline: 0.4rem;
    }
  `,
})
export class CodeTrail {
  readonly crate = input('');
  /** The path of the file, from the root of scx on. */
  readonly file = input('');
  readonly symbol = input('');

  private readonly here = viewChild.required<ElementRef<HTMLElement>>('here');

  private readonly steps = computed(() => {
    const [crate, file, symbol] = [this.crate(), this.file(), this.symbol()];
    const steps = [{ words: 'Code', way: wayTo() }];
    if (crate) steps.push({ words: crate, way: wayTo({ crate }) });
    if (file) steps.push({ words: pathInCrate(file, crate), way: wayTo({ file }) });
    if (symbol) steps.push({ words: symbol, way: wayTo({ at: symbol }) });
    return steps;
  });
  protected readonly before = computed(() => this.steps().slice(0, -1));
  protected readonly last = computed(() => this.steps().at(-1)?.words);

  /** For the focus when what was pressed is gone: it says where one is now. */
  focus(): void {
    this.here().nativeElement.focus();
  }
}
