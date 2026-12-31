import { Component, computed, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatExpansionModule } from '@angular/material/expansion';
import { RouterLink } from '@angular/router';
import { FindingLine } from '../../shared/finding-line';
import { Meeting } from './leads-model';

/** All new leads that are about the same lines as an unfinished finding. */
@Component({
  selector: 'app-meetings-panel',
  imports: [MatButtonModule, MatExpansionModule, RouterLink, FindingLine],
  template: `
    <mat-expansion-panel>
      <mat-expansion-panel-header>
        <mat-panel-title class="name">{{ words() }}</mat-panel-title>
      </mat-expansion-panel-header>
      <ng-template matExpansionPanelContent>
        <p class="quiet">
          The finding is not finished, and the lead is new. Fold a lead that says the same as its
          finding.
        </p>
        <ul>
          @for (m of meetings(); track $index) {
            <li>
              <div>
                <p>
                  <a [routerLink]="[]" [queryParams]="{ q: 'L-' + m.lead.id, status: 'all' }"
                    >L-{{ m.lead.id }}</a
                  >
                  {{ m.lead.title }}
                </p>
                <app-finding-line
                  [number]="m.finding.id"
                  [status]="m.finding.status"
                  [title]="m.finding.title"
                />
                <p class="quiet">
                  {{ m.reason }} in <span class="path">{{ m.file_path }}</span>:
                  {{ m.lead.lines || 'no lines' }} and {{ m.finding.lines || 'no lines' }}
                </p>
              </div>
              <button matButton="outlined" type="button" [disabled]="busy()" (click)="fold.emit(m)">
                Fold L-{{ m.lead.id }} into F{{ m.finding.id }}
              </button>
            </li>
          }
        </ul>
      </ng-template>
    </mat-expansion-panel>
  `,
  styles: `
    @use 'styles/tokens';

    :host {
      display: block;
    }
    .name {
      line-height: 1.25;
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
      flex-wrap: wrap;
      gap: 0.5rem 1rem;
      padding: 0.6rem 0;
    }
    li > div {
      flex: 1 1 16rem;
      min-width: 0;
      overflow-wrap: anywhere;
    }
    p {
      margin: 0;
    }
    a {
      font-weight: 600;
    }
    .quiet {
      @include tokens.quiet;
    }
    .path {
      @include tokens.path-text;
    }
  `,
})
export class MeetingsPanel {
  readonly meetings = input.required<readonly Meeting[]>();
  readonly busy = input(false);
  readonly fold = output<Meeting>();

  /** A lead that meets two findings stands in the list twice, but it is one lead. */
  protected readonly words = computed(() => {
    const leads = new Set(this.meetings().map((m) => m.lead.id)).size;
    return `${leads} ${leads === 1 ? 'lead is' : 'leads are'} about the same lines as a finding`;
  });
}
