import { ApplicationRef, DestroyRef, Directive, ElementRef, inject } from '@angular/core';

/**
 * A plain control that stands in for one that is still being loaded.
 *
 * It stays in the page, on top of the real one, until the real one has taken over what was done to
 * it, so that a key always has a control to land in. It must therefore not stand in the
 * `@placeholder` of a `@defer`: that is taken away before the real control is drawn. The real one
 * takes over in `whenFree` and says when it has; then the stand-in is removed.
 */
@Directive({
  selector: '[appStandIn]',
  host: {
    '(click)': 'pressed = true',
    '(pointerdown)': 'begin()',
    '(document:pointerup)': 'end()',
    '(document:pointercancel)': 'end()',
    '(keydown.space)': 'begin()',
    '(keyup.space)': 'end()',
    '(compositionstart)': 'begin()',
    '(compositionend)': 'end()',
    '(blur)': 'end()',
  },
})
export class StandIn {
  private readonly app = inject(ApplicationRef);
  readonly control = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  /** It was clicked, with the pointer or a key. */
  pressed = false;

  /**
   * Something has begun that only this control can end. A button is pressed when the pointer or
   * the space bar is let go, and an accent is put together from two keys: the second half would
   * mean nothing to the real control.
   */
  private busy = false;
  private waiting: (() => void) | undefined;

  constructor() {
    inject(DestroyRef).onDestroy(() => (this.waiting = undefined));
  }

  get hasFocus(): boolean {
    return this.control.ownerDocument.activeElement === this.control;
  }

  /** Runs `takeOver` in one go: now, or when what has begun here has ended. */
  whenFree(takeOver: () => void): void {
    if (this.busy) this.waiting = takeOver;
    else takeOver();
  }

  protected begin(): void {
    this.busy = true;
  }

  protected end(): void {
    if (!this.busy) return;
    this.busy = false;
    // The click or the text comes right after this event
    setTimeout(() => {
      if (this.busy || !this.waiting) return;
      const takeOver = this.waiting;
      this.waiting = undefined;
      takeOver();
      // Takes the stand-in away at once, before somebody can click on it again
      this.app.tick();
    });
  }
}
