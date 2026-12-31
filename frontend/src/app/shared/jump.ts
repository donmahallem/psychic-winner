import { httpResource } from '@angular/common/http';
import {
  Component,
  ElementRef,
  afterNextRender,
  computed,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { debounceTime, map } from 'rxjs';
import { explain } from '../core/errors';
import { GraphNode, NodeKind } from '../core/models';
import { query } from '../core/paging';
import { Glyph } from './glyph';
import { StandIn } from './stand-in';

/** A field that finds a node of the graph by its number, name or a word of its title. */
@Component({
  selector: 'app-jump',
  imports: [MatAutocompleteModule, MatFormFieldModule, MatIconModule, MatInputModule, Glyph],
  template: `
    <mat-form-field appearance="outline" subscriptSizing="dynamic">
      <mat-label>{{ label() }}</mat-label>
      <mat-icon matPrefix svgIcon="search" />
      <input
        #box
        matInput
        type="search"
        autocomplete="off"
        spellcheck="false"
        [value]="text()"
        (input)="text.set(box.value)"
        [matAutocomplete]="found"
      />
      <mat-autocomplete
        #found="matAutocomplete"
        autoActiveFirstOption
        [displayWith]="asNothing"
        (optionSelected)="pick($event.option.value)"
      >
        @for (node of nodes(); track node.id) {
          <mat-option [value]="node">
            <span class="hit">
              <app-glyph [node]="node" />
              <span class="name">{{ node.type === 'file' ? node.label : node.id }}</span>
              <span class="title">{{ node.title }}</span>
            </span>
          </mat-option>
        } @empty {
          @if (failure()) {
            <mat-option disabled>{{ failure() }}</mat-option>
          } @else if (asked() && !hits.isLoading()) {
            <mat-option disabled>{{ nothing() }}</mat-option>
          }
        }
      </mat-autocomplete>
    </mat-form-field>
  `,
  styles: `
    :host {
      display: block;
    }
    mat-form-field {
      width: 100%;
    }
    .hit {
      align-items: baseline;
      display: flex;
      gap: 0.5rem;
      min-width: 0;
    }
    .name {
      flex: none;
      font-weight: 600;
    }
    .title {
      color: var(--ink-soft);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
  `,
})
export class Jump {
  readonly label = input('Find a node');
  /** The kinds of node to find: `[types]="['finding']"`. All of them if it is left out. */
  readonly types = input<readonly NodeKind[]>();
  /** The control that stands here until this one is loaded, and is taken over by it. */
  readonly standIn = input<StandIn>();
  /** The stand-in is taken over and can go. */
  readonly ready = output();
  readonly picked = output<GraphNode>();

  private readonly box = viewChild.required<ElementRef<HTMLInputElement>>('box');
  protected readonly text = signal('');
  protected readonly asked = toSignal(
    toObservable(this.text).pipe(
      debounceTime(160),
      map((t) => t.trim()),
    ),
    { initialValue: '' },
  );
  protected readonly hits = httpResource<GraphNode[]>(
    () => {
      const q = this.asked();
      return q
        ? { url: '/api/graph/search', params: query({ q, types: this.types(), limit: 12 }) }
        : undefined;
    },
    { defaultValue: [] },
  );
  protected readonly nodes = computed(() => (this.hits.hasValue() ? this.hits.value() : []));
  protected readonly failure = computed(() => {
    const error = this.hits.error();
    return error ? `The search did not work. ${explain(error)}` : '';
  });
  /** A file has no number and a finding no file name: the advice fits what can be found. */
  protected readonly nothing = computed(() => {
    const files = this.types()?.includes('file') ?? true;
    return `Nothing by that name. Try a number${files ? ', a file name' : ''} or one word.`;
  });

  constructor() {
    afterNextRender(() => {
      const standIn = this.standIn();
      standIn?.whenFree(() => this.takeOver(standIn));
    });
  }

  /**
   * Goes on where the stand-in is: the text, the selection or the place of the caret, the focus.
   * No key can come in between. The text is written into the box itself, because the binding
   * does it only when the page is drawn next, and a key may come before that.
   */
  private takeOver(standIn: StandIn): void {
    const from = standIn.control as HTMLInputElement;
    const box = this.box().nativeElement;
    box.value = from.value;
    this.text.set(from.value);
    if (standIn.hasFocus) {
      const { selectionStart, selectionEnd, selectionDirection } = from;
      box.focus();
      box.setSelectionRange(selectionStart, selectionEnd, selectionDirection ?? undefined);
    }
    this.ready.emit();
  }

  /** The field is emptied when a node is picked: it is a way to somewhere, not a value. */
  protected readonly asNothing = (): string => '';

  protected pick(node: GraphNode): void {
    this.text.set('');
    this.picked.emit(node);
  }
}
