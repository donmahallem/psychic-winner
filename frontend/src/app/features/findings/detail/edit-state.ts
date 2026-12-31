import { ElementRef, Injector, afterNextRender, inject, signal } from '@angular/core';

/**
 * Whether a part of the page is being edited, and where the keyboard goes: to the first field
 * when it opens (`data-first`), back to the button that opened it when it closes (`data-edit`).
 * A component with several forms gives each a name, and the attributes the same one.
 */
export class EditState {
  readonly open = signal(false);
  readonly saving = signal(false);

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  constructor(private readonly name = '') {}

  start(): void {
    this.open.set(true);
    this.focus(`[data-first="${this.name}"]`);
  }

  close(): void {
    this.open.set(false);
    this.focus(`[data-edit="${this.name}"]`);
  }

  /** Does the saving. The form closes only when that worked, so a failure loses no text. */
  async run(save: () => Promise<boolean>): Promise<boolean> {
    if (this.saving()) return false;
    this.saving.set(true);
    try {
      const saved = await save();
      if (saved) this.close();
      return saved;
    } finally {
      this.saving.set(false);
    }
  }

  /** The first field that is not right, after somebody tried to save. */
  focusWrong(): void {
    this.focus('form :is(input, textarea, select).ng-invalid');
  }

  /** Moves the focus once the page is drawn as it is now. */
  focus(selector: string): void {
    afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>(selector)?.focus(), {
      injector: this.injector,
    });
  }
}
