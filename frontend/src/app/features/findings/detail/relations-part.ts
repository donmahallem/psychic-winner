import { Component, computed, inject, input } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { findingNumber } from '../../../core/ids';
import { edgePhrase, findingState, findingWords } from '../../../core/look';
import { RELATION_KINDS, RelationKind, RelationOfFinding } from '../../../core/models';
import { Ask } from '../../../shared/ask';
import { Ref } from '../../../shared/ref';
import { EditState } from './edit-state';
import { relationGroups, relationWords } from './finding-model';
import { FindingStore } from './finding-store';
import { FindingDetail } from './finding-types';
import { errorText, filled, rule } from './form-errors';
import { watchUnsaved } from './unsaved';

/** What the finding is to other findings. */
@Component({
  selector: 'app-relations-part',
  imports: [
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    ReactiveFormsModule,
    Ref,
  ],
  template: `
    <section aria-labelledby="relations">
      <div class="bar">
        <h2 id="relations" tabindex="-1">Relations</h2>
        @if (!edit.open()) {
          <button matButton type="button" data-edit="" (click)="start()">Add a relation</button>
        }
      </div>
      @if (edit.open()) {
        <form [formGroup]="form" (ngSubmit)="add()" aria-label="Add a relation">
          <mat-form-field appearance="outline" subscriptSizing="dynamic">
            <mat-label>What F{{ finding().id }} does</mat-label>
            <select matNativeControl formControlName="kind" data-first="">
              @for (kind of kinds; track kind) {
                <option [value]="kind">{{ phrase(kind, 'out') }}</option>
              }
            </select>
          </mat-form-field>
          <mat-form-field appearance="outline" subscriptSizing="dynamic">
            <mat-label>The other finding</mat-label>
            <input matInput required formControlName="other" autocomplete="off" />
            <mat-hint>Its number, like F119</mat-hint>
            <mat-error>{{ errorText(form.controls.other) }}</mat-error>
          </mat-form-field>
          <mat-form-field appearance="outline" subscriptSizing="dynamic" class="wide">
            <mat-label>Why</mat-label>
            <input matInput formControlName="reason" autocomplete="off" />
            <mat-error>{{ errorText(form.controls.reason) }}</mat-error>
          </mat-form-field>
          <div class="buttons">
            <button matButton="filled" type="submit" [disabled]="edit.saving()">
              Add the relation
            </button>
            <button matButton type="button" (click)="edit.close()">Cancel</button>
          </div>
        </form>
      }
      @for (group of groups(); track group.words) {
        <h3>{{ group.words }}</h3>
        <ul class="rows">
          @for (relation of group.relations; track relation.id) {
            <li class="row">
              <div>
                <app-ref [id]="'F' + relation.other_id" [state]="stateOf(relation.other_status)" />
                {{ relation.other_title }}
                <span class="quiet">{{ stateWords(relation.other_status) }}</span>
                @if (relation.reason) {
                  <div class="quiet">{{ relation.reason }}</div>
                }
              </div>
              <button
                matIconButton
                type="button"
                [attr.aria-label]="'Remove the relation: ' + group.words + ' F' + relation.other_id"
                (click)="remove(relation)"
              >
                <mat-icon svgIcon="close" />
              </button>
            </li>
          }
        </ul>
      } @empty {
        <p class="quiet">
          None yet. A relation says what it needs, where it was found, or what it replaces.
        </p>
      }
    </section>
  `,
  styleUrl: './part.scss',
})
export class RelationsPart {
  readonly finding = input.required<FindingDetail>();

  private readonly store = inject(FindingStore);
  private readonly ask = inject(Ask);
  protected readonly edit = new EditState();
  protected readonly errorText = errorText;
  protected readonly kinds = RELATION_KINDS;
  protected readonly phrase = edgePhrase;
  protected readonly stateOf = findingState;
  protected readonly stateWords = findingWords;
  protected readonly groups = computed(() => relationGroups(this.finding().relations));

  protected readonly form = inject(NonNullableFormBuilder).group({
    kind: 'depends_on' as RelationKind,
    other: [
      '',
      [filled, rule((text) => (findingNumber(text) ? '' : 'The number of a finding, like F119'))],
    ],
    reason: ['', Validators.maxLength(255)],
  });

  constructor() {
    watchUnsaved(() => this.edit.open() && this.form.dirty);
  }

  protected start(): void {
    this.form.reset();
    this.edit.start();
  }

  protected async add(): Promise<void> {
    const { kind, other, reason } = this.form.getRawValue();
    const to = findingNumber(other);
    if (this.form.invalid || !to) {
      this.form.markAllAsTouched();
      this.edit.focusWrong();
      return;
    }
    const { id } = this.finding();
    await this.edit.run(() =>
      this.store.write({
        method: 'POST',
        path: 'relations',
        body: { from_id: id, to_id: to, kind, reason: reason.trim() },
        done: `Added the relation to F${to}`,
        failed: `Could not add the relation to F${to}`,
      }),
    );
  }

  protected async remove(relation: RelationOfFinding): Promise<void> {
    const other = `F${relation.other_id}`;
    const sure = await this.ask.confirm({
      title: `Remove the relation to ${other}?`,
      text: `F${this.finding().id}: ${relationWords(relation).toLowerCase()} ${other}. Both findings stay.`,
      yes: 'Remove the relation',
      danger: true,
    });
    if (!sure) return;
    const removed = await this.store.write({
      method: 'DELETE',
      path: `relations/${relation.id}`,
      done: `Removed the relation to ${other}`,
      failed: `Could not remove the relation to ${other}`,
    });
    if (removed) this.edit.focus('#relations');
  }
}
