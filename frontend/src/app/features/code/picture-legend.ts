import { Component, input } from '@angular/core';
import { SymbolKind } from '../../core/models';
import { CHANGE_PATH, Home } from './code-model';
import { SymbolMark } from './symbol-mark';

const SHAPES: readonly { kind: SymbolKind; words: string }[] = [
  { kind: 'fn', words: 'function' },
  { kind: 'struct', words: 'type' },
  { kind: 'trait', words: 'trait' },
  { kind: 'const', words: 'constant' },
  { kind: 'mod', words: 'module' },
  { kind: 'macro', words: 'macro' },
  { kind: 'variant', words: 'enum variant' },
  { kind: 'other', words: 'without a file, not followed' },
];

const HOMES: readonly { home: Home; kind: SymbolKind; words: string }[] = [
  { home: 'same', kind: 'fn', words: 'in the crate of the middle' },
  { home: 'scx', kind: 'fn', words: 'in another scx crate' },
  { home: 'outside', kind: 'other', words: 'outside scx' },
];

const LINES: readonly { dash: string; words: string }[] = [
  { dash: '', words: 'calls' },
  { dash: '6 4', words: 'uses' },
  { dash: '0.1 4', words: 'implements' },
];

/** What the marks, lines and numbers of the picture mean, in a strip under it. */
@Component({
  selector: 'app-picture-legend',
  imports: [SymbolMark],
  template: `
    <ul aria-label="What the marks, lines and numbers mean">
      @for (item of shapes; track item.kind) {
        <li><app-symbol-mark [kind]="item.kind" onPlate /> {{ item.words }}</li>
      }
      @for (item of homes; track item.home) {
        <li><app-symbol-mark [kind]="item.kind" [home]="item.home" onPlate /> {{ item.words }}</li>
      }
      @for (item of lines; track item.words) {
        <li>
          <svg class="line" viewBox="0 0 26 8" aria-hidden="true">
            <path d="M2 4h22" [attr.stroke-dasharray]="item.dash || null" />
          </svg>
          {{ item.words }}
        </li>
      }
      <li><b>+2</b>: that many more behind it, not shown</li>
      @if (similar()) {
        <li>
          <svg class="line" viewBox="0 0 26 8" aria-hidden="true">
            <path class="double" d="M2 2.4h22M2 5.6h22" />
          </svg>
          similar to the middle
        </li>
        <li>
          <svg class="small" viewBox="0 0 8 8" aria-hidden="true">
            <path class="double" d="M0 2.2h8M0 5.8h8" />
          </svg>
          <b>2</b>: that many symbols are similar to it
        </li>
      }
      @if (comparing()) {
        @for (item of changes; track item.words) {
          <li>
            <svg class="small" viewBox="0 0 8 8" aria-hidden="true">
              <path class="change" [attr.d]="item.path" />
            </svg>
            {{ item.words }}
          </li>
        }
      }
    </ul>
  `,
  styles: `
    ul {
      background: var(--plate-deep);
      color: var(--scribe);
      display: flex;
      flex-wrap: wrap;
      font-size: var(--text-s);
      gap: 0.15rem 1rem;
      list-style: none;
      margin: 0;
      padding: 0.45rem 0.8rem;
    }
    li {
      white-space: nowrap;
    }
    b {
      font-weight: 600;
    }
    .line {
      fill: none;
      height: 0.5rem;
      stroke: var(--scribe-dim);
      stroke-linecap: round;
      stroke-width: 1.8;
      vertical-align: 0.05em;
      width: 1.625rem;
    }
    .small {
      fill: none;
      height: 0.6rem;
      overflow: visible;
      stroke: var(--scribe-dim);
      width: 0.6rem;
    }
    .double {
      stroke-width: 1.3;
    }
    .change {
      stroke: var(--scribe);
      stroke-width: 1.8;
    }
  `,
})
export class PictureLegend {
  /** Whether the index knows similar symbols. Without any there is nothing of them to explain. */
  readonly similar = input(false);
  /** Whether the picture is compared with another commit. */
  readonly comparing = input(false);

  protected readonly changes = [
    { path: CHANGE_PATH.added, words: 'new since the commit compared with' },
    { path: CHANGE_PATH.changed, words: 'changed since' },
  ];
  protected readonly shapes = SHAPES;
  protected readonly homes = HOMES;
  protected readonly lines = LINES;
}
