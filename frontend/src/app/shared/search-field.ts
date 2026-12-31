import {
  Component,
  DestroyRef,
  ElementRef,
  effect,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';

const PAUSE = 300;

/**
 * A field whose text goes to the address: after a pause in typing, or at once with Enter.
 * `<app-search-field label="Search" [value]="q() ?? ''" (changed)="go({ q: $event || null })" />`
 */
@Component({
  selector: 'app-search-field',
  imports: [MatFormFieldModule, MatIconModule, MatInputModule],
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
        (input)="type(box.value)"
        (keydown.enter)="send()"
      />
      @if (hint()) {
        <mat-hint>{{ hint() }}</mat-hint>
      }
    </mat-form-field>
  `,
  styles: `
    :host {
      display: block;
    }
    mat-form-field {
      width: 100%;
    }
  `,
})
export class SearchField {
  readonly label = input.required<string>();
  /** The text that the address holds. */
  readonly value = input('');
  readonly hint = input('');
  /** The new text, without spaces at its ends; empty when the field was emptied. */
  readonly changed = output<string>();

  protected readonly text = signal('');
  private readonly box = viewChild<ElementRef<HTMLInputElement>>('box');
  private sent = '';
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    // A new text in the address is taken over (the back button, a link), but not the echo of
    // what was typed here: that would eat a space at the end while somebody goes on typing.
    effect(() => {
      if (this.value() !== this.sent) this.reset();
    });
    inject(DestroyRef).onDestroy(() => clearTimeout(this.timer));
  }

  /**
   * Drops what was typed and not sent yet. A button that clears all filters calls this too:
   * where the address holds no text already, nothing changes there that the field could follow,
   * and the text would come back with the end of the pause.
   */
  reset(): void {
    clearTimeout(this.timer);
    this.sent = this.value();
    this.text.set(this.sent);
    // Written into the box as well: if the page was not drawn again since the typing, the
    // binding sees the same text as before and would leave what was typed where it is.
    const box = this.box()?.nativeElement;
    if (box && box.value !== this.sent) box.value = this.sent;
  }

  protected type(text: string): void {
    this.text.set(text);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.send(), PAUSE);
  }

  protected send(): void {
    clearTimeout(this.timer);
    const text = this.text().trim();
    if (text === this.sent) return;
    this.sent = text;
    this.changed.emit(text);
  }
}
