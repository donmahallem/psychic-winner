import { Clipboard } from '@angular/cdk/clipboard';
import { Component, inject, input } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Notify } from '../core/errors';

/**
 * A command to run on the host, with a button that copies it:
 * `<app-command-line command="python cli.py sync" />`. It is as wide as the command; where it
 * should fill its place, give it `display: flex`. Any other short text to copy can stand in it,
 * with its own name: `<app-command-line what="id" [command]="symbol.id" />`.
 */
@Component({
  selector: 'app-command-line',
  imports: [MatButtonModule, MatIconModule, MatTooltipModule],
  template: `
    <code>{{ command() }}</code>
    <button
      matIconButton
      type="button"
      [attr.aria-label]="'Copy the ' + what() + ' ' + command()"
      [matTooltip]="'Copy the ' + what()"
      (click)="copy()"
    >
      <mat-icon svgIcon="copy" />
    </button>
  `,
  styles: `
    :host {
      align-items: center;
      background: var(--panel-sunk);
      border-radius: var(--radius);
      box-sizing: border-box;
      display: inline-flex;
      gap: 0.5rem;
      justify-content: space-between;
      max-width: 100%;
      padding-inline-start: 0.7rem;
    }
    button {
      flex: none;
    }
    code {
      min-width: 0;
      overflow-wrap: anywhere;
    }
  `,
})
export class CommandLine {
  readonly command = input.required<string>();
  /** What it is, as it stands in "Copy the command". */
  readonly what = input('command');

  private readonly clipboard = inject(Clipboard);
  private readonly notify = inject(Notify);

  protected copy(): void {
    if (this.clipboard.copy(this.command())) this.notify.done(`Copied the ${this.what()}`);
    else
      this.notify.failed(`The ${this.what()} was not copied`, new Error('select it and copy it'));
  }
}
