import { Component, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';

/** How many steps a side of the tree goes, one more or one less at a time. */
@Component({
  selector: 'app-stepper',
  imports: [MatButtonModule, MatIconModule],
  host: { role: 'group', '[attr.aria-label]': '"Steps to the " + label().toLowerCase()' },
  template: `
    <span class="label">{{ label() }}</span>
    <button
      matIconButton
      type="button"
      disabledInteractive
      [disabled]="value() <= 0"
      [attr.aria-label]="'One step less of ' + label().toLowerCase()"
      (click)="step(-1)"
    >
      <mat-icon svgIcon="minus" />
    </button>
    <output>{{ value() }}</output>
    <button
      matIconButton
      type="button"
      disabledInteractive
      [disabled]="value() >= most()"
      [attr.aria-label]="'One step more of ' + label().toLowerCase()"
      (click)="step(1)"
    >
      <mat-icon svgIcon="plus" />
    </button>
  `,
  styles: `
    :host {
      align-items: center;
      display: inline-flex;
    }
    .label {
      margin-inline-end: 0.15rem;
    }
    output {
      font-weight: 600;
      min-width: 1ch;
      text-align: center;
    }
  `,
})
export class Stepper {
  readonly label = input.required<string>();
  readonly value = input.required<number>();
  readonly most = input.required<number>();
  readonly changed = output<number>();

  /** At an end the button keeps the focus and can still be pressed: then nothing happens. */
  protected step(by: 1 | -1): void {
    const value = this.value() + by;
    if (value >= 0 && value <= this.most()) this.changed.emit(value);
  }
}
