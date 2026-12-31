import { Component, OnInit, inject, input } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { Api } from '../../../core/api';
import { Notify } from '../../../core/errors';
import { SEVERITIES, Severity } from '../../../core/models';
import { Ref } from '../../../shared/ref';
import { Creation, partOutRelations } from './creation';
import { EditState } from './edit-state';
import { names, parsePlaces } from './finding-model';
import { FindingStore } from './finding-store';
import { FindingDetail } from './finding-types';
import { errorText, filled, rule } from './form-errors';
import { watchUnsaved } from './unsaved';

/** Takes a piece out of a finding: a new finding that has to be done first. */
@Component({
  selector: 'app-part-out',
  imports: [MatButtonModule, MatFormFieldModule, MatInputModule, ReactiveFormsModule, Ref],
  template: `
    <form [formGroup]="form" (ngSubmit)="save()" aria-label="Part out a piece">
      <mat-form-field appearance="outline" subscriptSizing="dynamic" class="wide">
        <mat-label>Title of the piece</mat-label>
        <input matInput required formControlName="title" autocomplete="off" data-first="" />
        <mat-error>{{ errorText(form.controls.title) }}</mat-error>
      </mat-form-field>
      <mat-form-field appearance="outline" subscriptSizing="dynamic" class="wide">
        <mat-label>Why F{{ finding().id }} needs it</mat-label>
        <input matInput formControlName="reason" autocomplete="off" />
        <mat-error>{{ errorText(form.controls.reason) }}</mat-error>
      </mat-form-field>
      <mat-form-field appearance="outline" subscriptSizing="dynamic">
        <mat-label>Severity</mat-label>
        <select matNativeControl formControlName="severity">
          @for (severity of severities; track severity) {
            <option [value]="severity">{{ severity }}</option>
          }
        </select>
      </mat-form-field>
      <mat-form-field appearance="outline" subscriptSizing="dynamic">
        <mat-label>Tags</mat-label>
        <input matInput formControlName="tags" autocomplete="off" />
        <mat-hint>With commas</mat-hint>
      </mat-form-field>
      <mat-form-field appearance="outline" subscriptSizing="dynamic">
        <mat-label>Crates</mat-label>
        <input matInput formControlName="crates" autocomplete="off" />
        <mat-hint>With commas</mat-hint>
      </mat-form-field>
      <mat-form-field appearance="outline" subscriptSizing="dynamic" class="wide">
        <mat-label>Files and lines</mat-label>
        <textarea
          matInput
          rows="2"
          class="code"
          formControlName="files"
          spellcheck="false"
        ></textarea>
        <mat-hint>One on each line, like crates/scx-curve/src/area.rs:42-60</mat-hint>
        <mat-error>{{ errorText(form.controls.files) }}</mat-error>
      </mat-form-field>
      <mat-form-field appearance="outline" subscriptSizing="dynamic" class="wide">
        <mat-label>Problem</mat-label>
        <textarea matInput rows="3" formControlName="problem"></textarea>
      </mat-form-field>
      <mat-form-field appearance="outline" subscriptSizing="dynamic" class="wide">
        <mat-label>Plan</mat-label>
        <textarea matInput rows="3" formControlName="plan"></textarea>
      </mat-form-field>
      @if (creation.created(); as piece) {
        <p class="wide" role="status">
          <app-ref [id]="'F' + piece.id" /> was created, but is not linked to F{{ finding().id }}
          yet.
        </p>
      }
      <div class="buttons">
        <button matButton="filled" type="submit" [disabled]="edit().saving()">
          {{ creation.created() ? 'Link it again' : 'Part it out' }}
        </button>
        <button matButton type="button" (click)="edit().close()">
          {{ creation.created() ? 'Close' : 'Cancel' }}
        </button>
      </div>
    </form>
  `,
  styleUrl: './part.scss',
})
export class PartOut implements OnInit {
  readonly finding = input.required<FindingDetail>();
  /** Of the part that this form stands in: it opens and closes it. */
  readonly edit = input.required<EditState>();

  private readonly api = inject(Api);
  private readonly notify = inject(Notify);
  private readonly store = inject(FindingStore);
  protected readonly severities = SEVERITIES;
  protected readonly errorText = errorText;
  protected readonly creation = new Creation((method, path, body) =>
    this.api.send(method, path, body),
  );

  protected readonly form = inject(NonNullableFormBuilder).group({
    title: ['', [filled, Validators.maxLength(255)]],
    reason: ['', Validators.maxLength(255)],
    severity: 'medium' as Severity,
    tags: '',
    crates: '',
    files: ['', rule((text) => parsePlaces(text).error)],
    problem: '',
    plan: '',
  });

  constructor() {
    // Once the piece exists, what was typed is saved with it
    watchUnsaved(() => this.form.dirty && !this.creation.created());
  }

  ngOnInit(): void {
    const { tags, crates } = this.finding();
    this.form.patchValue({ tags: tags.join(', ') || 'debt', crates: crates.join(', ') });
  }

  protected async save(): Promise<void> {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      this.edit().focusWrong();
      return;
    }
    await this.edit().run(() => this.partOut());
  }

  private async partOut(): Promise<boolean> {
    const parent = this.finding().id;
    const text = this.form.getRawValue();
    try {
      const piece = await this.creation.run(
        {
          title: text.title.trim(),
          severity: text.severity,
          source: 'parted_out',
          tags: names(text.tags.toLowerCase()),
          crates: names(text.crates),
          files: parsePlaces(text.files).places,
          problem: text.problem,
          plan: text.plan,
        },
        partOutRelations(parent, text.reason),
      );
      this.notify.done(`Parted out F${piece.id} of F${parent}`);
      this.store.refresh();
      return true;
    } catch (error) {
      const piece = this.creation.created();
      // From here on it exists: what was typed for it is sent, so it is not to be changed here
      if (piece) this.form.disable();
      this.notify.failed(
        piece ? `F${piece.id} was created, but could not be linked` : 'Could not part it out',
        error,
      );
      if (piece) this.store.refresh();
      return false;
    }
  }
}
