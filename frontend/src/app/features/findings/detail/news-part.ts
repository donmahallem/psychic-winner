import { Component, computed, inject, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { PullLink } from '../../../shared/pull-link';
import { Ref } from '../../../shared/ref';
import { shortCommit } from './finding-model';
import { FindingStore } from './finding-store';
import { FindingDetail } from './finding-types';

/** What somebody has to know before starting on the finding. Nothing is shown when all is well. */
@Component({
  selector: 'app-news-part',
  imports: [MatButtonModule, PullLink, Ref],
  template: `
    @let f = finding();
    @if (any()) {
      <div class="notice" role="group" aria-label="Before you start">
        @if (f.freshness === 'changed') {
          <p>
            Changed since it was last checked{{ checkedAt() }}:
            @for (path of f.changed_files; track path) {
              <span class="path">{{ path }}</span>{{ $last ? '.' : ', ' }}
            }
          </p>
          <button matButton="outlined" type="button" (click)="verify()">Mark as checked</button>
        }
        @if (f.blocked_by.length) {
          <p>
            Needs these findings first:
            @for (id of f.blocked_by; track id) {
              <app-ref [id]="'F' + id" />{{ $last ? '.' : ', ' }}
            }
          </p>
        }
        @if (f.waits_for_prs.length) {
          <p>
            Waits for these pull requests to land:
            @for (number of f.waits_for_prs; track number) {
              <app-pull-link [number]="number" />{{ $last ? '.' : ', ' }}
            }
          </p>
        }
        @if (f.clashing_prs.length) {
          <p>
            Open pull requests change its files:
            @for (number of f.clashing_prs; track number) {
              <app-pull-link [number]="number" />{{ $last ? '.' : ', ' }}
            }
          </p>
        }
      </div>
    }
  `,
  styleUrl: './part.scss',
})
export class NewsPart {
  readonly finding = input.required<FindingDetail>();
  /** The notice may be gone after it, and the button with it. */
  readonly checked = output<void>();
  private readonly store = inject(FindingStore);

  protected readonly any = computed(() => {
    const f = this.finding();
    return (
      f.freshness === 'changed' ||
      !!(f.blocked_by.length || f.waits_for_prs.length || f.clashing_prs.length)
    );
  });
  protected readonly checkedAt = computed(() => {
    const at = this.finding().last_verified_commit;
    return at ? ` (${shortCommit(at)})` : '';
  });

  protected verify(): void {
    void this.store.verify().then((checked) => {
      if (checked) this.checked.emit();
    });
  }
}
