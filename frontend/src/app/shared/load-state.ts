import { Component, computed, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { explain } from '../core/errors';

/**
 * That something is being loaded, or why it could not be, with a button to load it again:
 * `<app-load-state what="the leads" [loading]="leads.isLoading()" [error]="leads.error()"
 * (again)="leads.reload()" />`. It stands above the list and keeps the room of the bar, so that
 * nothing jumps.
 */
@Component({
  selector: 'app-load-state',
  imports: [MatButtonModule, MatProgressBarModule],
  template: `
    <div class="bar">
      @if (loading()) {
        <mat-progress-bar mode="indeterminate" [attr.aria-label]="'Loading ' + what()" />
      }
    </div>
    @if (failure(); as why) {
      <div class="failure" role="alert">
        <p>{{ why }}</p>
        <button matButton="filled" type="button" (click)="again.emit()">
          Load {{ what() }} again
        </button>
      </div>
    }
  `,
  styles: `
    @use 'styles/tokens';

    :host {
      display: block;
    }
    .bar {
      height: 4px;
    }
    .failure {
      @include tokens.message;
    }
  `,
})
export class LoadState {
  /** What is loaded, as it stands in a sentence: "the relations". */
  readonly what = input.required<string>();
  readonly loading = input(false);
  readonly error = input<unknown>();
  readonly again = output<void>();

  protected readonly failure = computed(() => {
    const error = this.error();
    if (!error) return '';
    const what = this.what();
    return `${what.charAt(0).toUpperCase()}${what.slice(1)} did not load. ${explain(error)}`;
  });
}
