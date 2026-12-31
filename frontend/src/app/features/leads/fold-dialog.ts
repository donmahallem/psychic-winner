import { Component, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog';
import { findingState, findingWords } from '../../core/look';
import { GraphNode } from '../../core/models';
import { Jump } from '../../shared/jump';
import { StateTag } from '../../shared/state-tag';
import { Lead, Target, nameOf } from './leads-model';

export interface FoldQuestion {
  leads: readonly Lead[];
  /** Findings about the same lines as one of the leads: likely the ones that are meant. */
  near: readonly Target[];
}

/** Lets a finding be picked that leads are folded into. */
@Component({
  selector: 'app-fold-dialog',
  imports: [MatButtonModule, MatDialogModule, Jump, StateTag],
  template: `
    <h2 mat-dialog-title>Fold {{ what }} into a finding</h2>
    <mat-dialog-content>
      <p>
        The finding takes over the files of
        {{ data.leads.length === 1 ? 'the lead' : 'the leads' }}. The text stays with the lead, and
        the finding links to it.
      </p>

      @if (data.near.length) {
        <h3>About the same lines</h3>
        <ul>
          @for (target of data.near; track target.id) {
            <li>
              <button
                matButton="outlined"
                type="button"
                [attr.aria-pressed]="chosen()?.id === target.id"
                (click)="chosen.set(target)"
              >
                F{{ target.id }}
              </button>
              <span>{{ target.title }}</span>
            </li>
          }
        </ul>
      }

      <app-jump
        class="find"
        label="Find a finding by number or title"
        [types]="['finding']"
        (picked)="pick($event)"
      />

      <p class="chosen" role="status">
        @if (chosen(); as target) {
          Into <strong>F{{ target.id }}</strong> {{ target.title }}
          <app-state-tag [state]="stateOf(target.status)">{{ words(target.status) }}</app-state-tag>
        } @else {
          No finding is chosen yet.
        }
      </p>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button matButton type="button" [mat-dialog-close]="null">Cancel</button>
      <button matButton="filled" type="button" [disabled]="!chosen()" [mat-dialog-close]="chosen()">
        Fold {{ what }}{{ chosen() ? ' into F' + chosen()?.id : '' }}
      </button>
    </mat-dialog-actions>
  `,
  styles: `
    @use 'styles/tokens';

    p {
      margin: 0 0 1rem;
    }
    h3 {
      @include tokens.heading(var(--text-m));
    }
    ul {
      list-style: none;
      margin: 0.25rem 0 1rem;
      padding: 0;
    }
    li {
      align-items: center;
      display: flex;
      gap: 0.75rem;
      padding: 0.2rem 0;
    }
    li span {
      min-width: 0;
      overflow-wrap: anywhere;
    }
    // The label of the field stands on its upper edge, which the scrolling box would cut
    .find {
      padding-block-start: 0.4rem;
    }
    .chosen {
      margin: 1rem 0 0;
      overflow-wrap: anywhere;
    }
  `,
})
export class FoldDialog {
  protected readonly data = inject<FoldQuestion>(MAT_DIALOG_DATA);
  protected readonly what = nameOf(this.data.leads);
  protected readonly words = findingWords;
  protected readonly stateOf = findingState;

  protected readonly chosen = signal<Target | null>(null);

  protected pick(node: GraphNode): void {
    // The field was told to find nothing else
    if (node.type !== 'finding') return;
    this.chosen.set({ id: node.number, title: node.title, status: node.status });
  }
}
