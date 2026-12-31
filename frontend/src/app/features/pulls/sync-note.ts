import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Pull } from '../../core/models';
import { CommandLine } from '../../shared/command-line';
import { When } from '../../shared/when';
import { NEVER_SYNCED, syncOf } from './pulls-model';

/** How old the news from GitHub is, how to fetch it again, and what is still missing: one line. */
@Component({
  selector: 'app-sync-note',
  imports: [RouterLink, CommandLine, When],
  template: `
    <span>
      @if (sync().last; as last) {
        Last synced with GitHub <app-when [time]="last" />.
      } @else {
        Never synced with GitHub yet.
      }
      @if (sync().never; as count) {
        <a routerLink="/pulls" [queryParams]="neverSynced"
          >{{ count }} {{ count === 1 ? 'pull request' : 'pull requests' }} of findings
          {{ count === 1 ? 'was' : 'were' }} never synced</a
        >.
      }
      To sync again, run
    </span>
    <app-command-line command="python cli.py sync-github" />
  `,
  styles: `
    @use 'styles/tokens';

    :host {
      @include tokens.quiet;
      align-items: center;
      display: flex;
      flex-wrap: wrap;
      gap: 0 0.6rem;
    }
  `,
})
export class SyncNote {
  /** Every pull request that a finding is linked to. */
  readonly linked = input.required<readonly Pull[]>();

  protected readonly neverSynced = NEVER_SYNCED;
  protected readonly sync = computed(() => syncOf(this.linked()));
}
