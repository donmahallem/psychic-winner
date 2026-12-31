import { DOCUMENT, Service, inject, signal } from '@angular/core';

export type ThemeChoice = 'system' | 'light' | 'dark';
const CHOICES: readonly ThemeChoice[] = ['system', 'light', 'dark'];
const KEY = 'tracker.theme';

/** Day, night, or as the system says. The choice is kept in this browser. */
@Service()
export class Theme {
  private readonly root = inject(DOCUMENT).documentElement;
  private readonly storage = inject(DOCUMENT).defaultView?.localStorage;
  readonly choice = signal<ThemeChoice>(this.read());

  constructor() {
    this.apply(this.choice());
  }

  set(choice: ThemeChoice): void {
    this.choice.set(choice);
    this.apply(choice);
    try {
      this.storage?.setItem(KEY, choice);
    } catch {
      // A browser that keeps nothing: the choice holds until the page is closed.
    }
  }

  private apply(choice: ThemeChoice): void {
    if (choice === 'system') this.root.removeAttribute('data-theme');
    else this.root.setAttribute('data-theme', choice);
  }

  private read(): ThemeChoice {
    try {
      const kept = this.storage?.getItem(KEY);
      return CHOICES.includes(kept as ThemeChoice) ? (kept as ThemeChoice) : 'system';
    } catch {
      return 'system';
    }
  }
}
