import { DOCUMENT, DestroyRef, Injectable, inject } from '@angular/core';

/**
 * Whether something was typed on the page and not saved. It belongs to the page (`providers`
 * there), and each form on the page tells it with `watchUnsaved`. While there is such text, the
 * browser asks before the tab is closed; `leaveGuard` asks before the app shows another page.
 */
@Injectable()
export class Unsaved {
  private readonly checks = new Set<() => boolean>();

  constructor() {
    const view = inject(DOCUMENT).defaultView;
    const warn = (event: BeforeUnloadEvent): void => {
      if (this.any()) event.preventDefault();
    };
    view?.addEventListener('beforeunload', warn);
    inject(DestroyRef).onDestroy(() => view?.removeEventListener('beforeunload', warn));
  }

  any(): boolean {
    return [...this.checks].some((unsaved) => unsaved());
  }

  /** Says how it is with one form. The answer is asked for when somebody is about to leave. */
  watch(unsaved: () => boolean): () => void {
    this.checks.add(unsaved);
    return () => this.checks.delete(unsaved);
  }

  /** What was typed no longer matters: the finding is gone. */
  forget(): void {
    this.checks.clear();
  }
}

/** For the constructor of a component with a form. It ends with the component. */
export function watchUnsaved(unsaved: () => boolean): void {
  inject(DestroyRef).onDestroy(inject(Unsaved).watch(unsaved));
}
