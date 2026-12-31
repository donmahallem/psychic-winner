import { Component, computed, inject, input, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { EditState } from './edit-state';
import {
  RATING_FIELDS,
  changedRating,
  givenRating,
  heatBasis,
  heatParts,
  ratingValues,
} from './finding-model';
import { FindingStore } from './finding-store';
import { FindingDetail, GivenRating } from './finding-types';
import { watchUnsaved } from './unsaved';

/** The heat of the finding, where it comes from, and the values that somebody gives it. */
@Component({
  selector: 'app-rank-part',
  imports: [MatButtonModule, MatFormFieldModule, MatInputModule, ReactiveFormsModule],
  template: `
    <section aria-labelledby="ranking">
      <div class="bar">
        <h2 id="ranking">Heat {{ finding().heat_score.toFixed(1) }} of 100</h2>
        @if (!edit.open()) {
          <button matButton type="button" data-edit="" (click)="start()">
            Rank <span class="aside-note">this finding</span>
          </button>
        }
      </div>
      @if (basis(); as words) {
        <p class="quiet">{{ words }}</p>
      }
      @if (edit.open()) {
        <form [formGroup]="form" (ngSubmit)="save()" aria-label="Ranking">
          @for (field of fields; track field.key; let first = $first) {
            <mat-form-field appearance="outline" subscriptSizing="dynamic">
              <mat-label>{{ field.name }}</mat-label>
              <select
                matNativeControl
                [formControlName]="field.key"
                [attr.data-first]="first ? '' : null"
              >
                @if (base()?.[field.key] === null) {
                  <option [ngValue]="null">not rated</option>
                }
                @for (value of values(field); track value) {
                  <option [ngValue]="value">{{ value }}</option>
                }
              </select>
              <mat-hint>{{ field.hint }}</mat-hint>
            </mat-form-field>
          }
          <mat-form-field appearance="outline" subscriptSizing="dynamic" class="wide">
            <mat-label>Reason</mat-label>
            <input matInput formControlName="reason" autocomplete="off" />
            <mat-hint>What the values rest on. It goes into the history</mat-hint>
          </mat-form-field>
          <div class="buttons">
            <button matButton="filled" type="submit" [disabled]="edit.saving()">
              Save changes
            </button>
            <button matButton type="button" (click)="edit.close()">Cancel</button>
          </div>
        </form>
      }
      <table>
        <caption class="aside-note">
          Where the heat comes from
        </caption>
        <thead class="quiet">
          <tr>
            <th scope="col">What</th>
            <th scope="col">Value</th>
            <th scope="col" class="points">Points</th>
          </tr>
        </thead>
        <tbody>
          @for (part of parts(); track part.name) {
            <tr>
              <th scope="row">{{ part.name }}</th>
              <td>{{ part.value }}</td>
              <td class="points">{{ part.points > 0 ? '+' : '' }}{{ part.points }}</td>
            </tr>
          }
        </tbody>
      </table>
    </section>
  `,
  styles: `
    table {
      border-collapse: collapse;
      width: 100%;
    }
    th,
    td {
      font-weight: 400;
      padding: 0.15rem 0;
      text-align: start;
    }
    .points {
      text-align: end;
    }
  `,
  styleUrl: './part.scss',
})
export class RankPart {
  readonly finding = input.required<FindingDetail>();

  private readonly store = inject(FindingStore);
  protected readonly edit = new EditState();
  protected readonly fields = RATING_FIELDS;
  protected readonly values = ratingValues;
  protected readonly parts = computed(() => {
    const { heat, rank_given } = this.finding();
    return heatParts(heat, rank_given);
  });
  protected readonly basis = computed(() => heatBasis(this.finding().rank_given));

  protected readonly form = inject(NonNullableFormBuilder).group({
    impact: null as number | null,
    confidence: null as number | null,
    effort: null as number | null,
    conflict_risk: null as number | null,
    maintainer_signal: null as number | null,
    reason: '',
  });
  /** The values as they were when the editing began. */
  protected readonly base = signal<GivenRating | null>(null);

  constructor() {
    watchUnsaved(() => this.edit.open() && this.form.dirty);
  }

  protected start(): void {
    const given = givenRating(this.finding());
    this.base.set(given);
    this.form.reset({ ...given, reason: '' });
    this.edit.start();
  }

  protected async save(): Promise<void> {
    const base = this.base();
    if (!base) return;
    const { reason, ...draft } = this.form.getRawValue();
    const changed = changedRating(base, draft);
    const why = reason.trim();
    const { id } = this.finding();
    await this.edit.run(async () => {
      if (!Object.keys(changed).length && !why) return true;
      return this.store.write({
        method: 'POST',
        path: `findings/${id}/rank`,
        body: { ...changed, reason: why },
        done: `Saved the changes to the ranking of F${id}`,
        failed: `Could not save the ranking of F${id}`,
      });
    });
  }
}
