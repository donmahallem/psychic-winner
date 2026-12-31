import { httpResource } from '@angular/common/http';
import { Component, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatExpansionModule } from '@angular/material/expansion';
import { firstValueFrom } from 'rxjs';
import { Api } from '../../core/api';
import { Notify } from '../../core/errors';
import { Ask } from '../../shared/ask';
import { LoadState } from '../../shared/load-state';
import { SlowTest } from './leads-model';

/** The tests that are known to be slow: they make no lead while they stay below their limit. */
@Component({
  selector: 'app-slow-tests',
  imports: [MatButtonModule, MatExpansionModule, LoadState],
  template: `
    @if (loaded.error(); as why) {
      <app-load-state what="the known slow tests" [error]="why" (again)="reload()" />
    } @else if (tests().length) {
      <mat-expansion-panel>
        <mat-expansion-panel-header>
          <mat-panel-title>Known slow tests: {{ tests().length }}</mat-panel-title>
        </mat-expansion-panel-header>
        <ng-template matExpansionPanelContent>
          <p class="quiet">A slow run of one of these makes a lead only above its limit.</p>
          <ul>
            @for (test of tests(); track test.id) {
              <li>
                <span>
                  <span class="path">{{ test.test_name }}</span>
                  <span class="quiet">{{ facts(test) }}</span>
                  @if (test.reason) {
                    <span class="why">{{ test.reason }}</span>
                  }
                </span>
                <button
                  matButton
                  type="button"
                  [disabled]="busy()"
                  [attr.aria-label]="'Forget ' + test.test_name"
                  (click)="forget(test)"
                >
                  Forget
                </button>
              </li>
            }
          </ul>
        </ng-template>
      </mat-expansion-panel>
    }
  `,
  styles: `
    @use 'styles/tokens';

    :host {
      display: block;
    }
    p {
      margin: 0 0 0.5rem;
    }
    ul {
      list-style: none;
      margin: 0;
      padding: 0;
    }
    li {
      align-items: center;
      border-top: 1px solid var(--rule);
      display: flex;
      gap: 0.5rem 1rem;
      justify-content: space-between;
      padding: 0.45rem 0;
    }
    li > span {
      min-width: 0;
    }
    .quiet,
    .why {
      display: block;
    }
    .quiet {
      @include tokens.quiet;
    }
    .path {
      @include tokens.path-text;
    }
  `,
})
export class SlowTests {
  private readonly api = inject(Api);
  private readonly ask = inject(Ask);
  private readonly notify = inject(Notify);

  protected readonly loaded = httpResource<SlowTest[]>(() => '/api/test-baselines');
  protected readonly tests = computed(() => (this.loaded.hasValue() ? this.loaded.value() : []));
  protected readonly busy = signal(false);

  reload(): void {
    this.loaded.reload();
  }

  protected facts(test: SlowTest): string {
    const verdict =
      test.verdict === 'expected_slow' ? 'slow on purpose' : test.verdict.replaceAll('_', ' ');
    const last = test.last_observed_seconds;
    return [
      test.crate_name,
      verdict,
      `limit ${test.expected_max_seconds.toFixed(0)} s`,
      last === null ? '' : `last run ${last.toFixed(1)} s`,
    ]
      .filter(Boolean)
      .join(', ');
  }

  protected async forget(test: SlowTest): Promise<void> {
    const sure = await this.ask.confirm({
      title: 'Forget this slow test?',
      text: `${test.test_name} is then unknown again: its next slow run can make a lead.`,
      yes: 'Forget the slow test',
      danger: true,
    });
    if (!sure) return;
    this.busy.set(true);
    try {
      await firstValueFrom(this.api.send('DELETE', `test-baselines/${test.id}`));
      this.notify.done('Forgot the slow test');
      this.reload();
    } catch (error) {
      this.notify.failed('The slow test was not forgotten', error);
    } finally {
      this.busy.set(false);
    }
  }
}
