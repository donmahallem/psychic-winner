import { Component, inject, input } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { findingNumber } from '../../../core/ids';
import { findingState, findingWords } from '../../../core/look';
import { Ask } from '../../../shared/ask';
import { Ref } from '../../../shared/ref';
import { EditState } from './edit-state';
import { numbers } from './finding-model';
import { FindingStore } from './finding-store';
import { FindingDetail } from './finding-types';
import { errorText, filled, rule } from './form-errors';
import { watchUnsaved } from './unsaved';

/** Findings that are meant to go into one pull request together. */
@Component({
  selector: 'app-bundle-part',
  imports: [
    MatButtonModule,
    MatCheckboxModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    ReactiveFormsModule,
    Ref,
  ],
  template: `
    @let f = finding();
    <section aria-labelledby="bundle">
      <div class="bar">
        <h2 id="bundle" tabindex="-1">Bundle for one pull request</h2>
        @if (!edit.open()) {
          <button matButton type="button" data-edit="" (click)="start()">Bundle findings</button>
        }
      </div>
      @if (edit.open()) {
        <form [formGroup]="form" (ngSubmit)="bundle()" aria-label="Bundle findings">
          <mat-form-field appearance="outline" subscriptSizing="dynamic" class="wide">
            <mat-label>Findings to put under F{{ f.id }}</mat-label>
            <input matInput required formControlName="others" autocomplete="off" data-first="" />
            <mat-hint>With commas: F12, F15</mat-hint>
            <mat-error>{{ errorText(form.controls.others) }}</mat-error>
          </mat-form-field>
          <mat-checkbox class="wide" formControlName="merge">
            Add their files and crates to F{{ f.id }}
          </mat-checkbox>
          <div class="buttons">
            <button matButton="filled" type="submit" [disabled]="edit.saving()">Bundle them</button>
            <button matButton type="button" (click)="edit.close()">Cancel</button>
          </div>
        </form>
      }
      @if (f.parent_id; as parent) {
        <div class="row">
          <div>Part of the bundle of <app-ref [id]="'F' + parent" /></div>
          <button matButton type="button" (click)="detach(f.id, parent)">Take it out</button>
        </div>
      }
      <ul class="rows">
        @for (child of f.children; track child.id) {
          <li class="row">
            <div>
              <app-ref [id]="'F' + child.id" [state]="stateOf(child.status)" />
              {{ child.title }}
              <span class="quiet">{{ stateWords(child.status) }}</span>
            </div>
            <button
              matIconButton
              type="button"
              [attr.aria-label]="'Take F' + child.id + ' out of the bundle'"
              (click)="detach(child.id, f.id)"
            >
              <mat-icon svgIcon="close" />
            </button>
          </li>
        } @empty {
          @if (!f.parent_id) {
            <li class="quiet">Not in a bundle.</li>
          }
        }
      </ul>
    </section>
  `,
  styleUrl: './part.scss',
})
export class BundlePart {
  readonly finding = input.required<FindingDetail>();

  private readonly store = inject(FindingStore);
  private readonly ask = inject(Ask);
  protected readonly edit = new EditState();
  protected readonly errorText = errorText;
  protected readonly stateOf = findingState;
  protected readonly stateWords = findingWords;

  protected readonly form = inject(NonNullableFormBuilder).group({
    others: [
      '',
      [
        filled,
        rule((text) => {
          const { wrong } = numbers(text, findingNumber);
          return wrong.length ? `Not the number of a finding: ${wrong.join(', ')}` : '';
        }),
      ],
    ],
    merge: true,
  });

  constructor() {
    watchUnsaved(() => this.edit.open() && this.form.dirty);
  }

  protected start(): void {
    this.form.reset();
    this.edit.start();
  }

  protected async bundle(): Promise<void> {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      this.edit.focusWrong();
      return;
    }
    const { others, merge } = this.form.getRawValue();
    const ids = numbers(others, findingNumber).numbers;
    const { id } = this.finding();
    await this.edit.run(() =>
      this.store.write({
        method: 'POST',
        path: `findings/${id}/bundle`,
        body: { child_ids: ids, merge_files: merge },
        done: `Bundled ${ids.map((n) => `F${n}`).join(', ')} under F${id}`,
        failed: 'Could not bundle them',
      }),
    );
  }

  protected async detach(child: number, parent: number): Promise<void> {
    const sure = await this.ask.confirm({
      title: `Take F${child} out of the bundle?`,
      text: `F${child} stays as it is. Files that F${parent} took over from it stay there too.`,
      yes: 'Take it out',
    });
    if (!sure) return;
    const taken = await this.store.write({
      method: 'POST',
      path: `findings/${child}/unbundle`,
      done: `Took F${child} out of the bundle of F${parent}`,
      failed: `Could not take F${child} out of the bundle`,
    });
    if (taken) this.edit.focus('#bundle');
  }
}
