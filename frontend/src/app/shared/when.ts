import { Component, computed, input } from '@angular/core';
import { ago, exactly, toDate } from './ago';

/**
 * A time as "2 hours ago", with the exact one under the pointer:
 * `<app-when [time]="finding.updated_at" />`. Without a time it shows nothing.
 */
@Component({
  selector: 'app-when',
  template: `
    @if (iso(); as at) {
      <time [attr.datetime]="at" [title]="exact()">{{ words() }}</time>
    }
  `,
  styles: `
    time {
      white-space: nowrap;
    }
  `,
})
export class When {
  /** As the tracker writes it: without a zone it is UTC. */
  readonly time = input.required<string | null | undefined>();

  protected readonly iso = computed(() => toDate(this.time())?.toISOString() ?? '');
  protected readonly words = computed(() => ago(this.time()));
  protected readonly exact = computed(() => exactly(this.time()));
}
