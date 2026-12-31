import { CdkTextareaAutosize } from '@angular/cdk/text-field';
import { Component, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { Markdown } from '../../../shared/markdown';
import { EditState } from './edit-state';
import { FIELD_NAME, TEXT_HINT, TextField } from './finding-model';
import { FindingStore } from './finding-store';
import { FindingDetail, FindingPatch } from './finding-types';
import { watchUnsaved } from './unsaved';

/** One text of the finding, such as its plan: to read, and to write in the same place. */
@Component({
  selector: 'app-text-part',
  imports: [
    CdkTextareaAutosize,
    MatButtonModule,
    MatFormFieldModule,
    MatInputModule,
    ReactiveFormsModule,
    Markdown,
  ],
  template: `
    <section [attr.aria-labelledby]="'text-' + field()">
      <div class="bar">
        <h2 [id]="'text-' + field()">{{ name() }}</h2>
        @if (!edit.open()) {
          <button matButton type="button" data-edit="" (click)="start()">
            {{ text() ? 'Edit' : 'Write' }}
            <span class="aside-note">{{ name() }}</span>
          </button>
        }
      </div>
      @if (edit.open()) {
        @if (meanwhile()) {
          <div class="notice" role="status">
            <p>Somebody changed this text since you began. It says now:</p>
            @if (text()) {
              <app-markdown [text]="text()" />
            } @else {
              <p>Nothing: it was emptied.</p>
            }
          </div>
        }
        <form [formGroup]="form" (ngSubmit)="save()">
          <mat-form-field appearance="outline" subscriptSizing="dynamic" class="wide">
            <mat-label>{{ name() }}</mat-label>
            <textarea
              matInput
              cdkTextareaAutosize
              cdkAutosizeMinRows="4"
              cdkAutosizeMaxRows="30"
              formControlName="text"
              data-first=""
              (keydown.control.enter)="save()"
            ></textarea>
            <mat-hint>{{ hint() }}. Markdown works here</mat-hint>
          </mat-form-field>
          <div class="buttons">
            <button matButton="filled" type="submit" [disabled]="edit.saving()">
              Save changes
            </button>
            <button matButton type="button" (click)="cancel()">Cancel</button>
          </div>
        </form>
      } @else if (text()) {
        <app-markdown [text]="text()" />
      } @else {
        <p class="quiet">Nothing written yet. {{ hint() }}.</p>
      }
    </section>
  `,
  styleUrl: './part.scss',
})
export class TextPart implements OnInit {
  readonly finding = input.required<FindingDetail>();
  readonly field = input.required<TextField>();
  /** Opens for writing at once: the text was just added to the page. */
  readonly begin = input(false);
  /** The writing has ended, with or without saving. */
  readonly finished = output<void>();

  private readonly store = inject(FindingStore);
  protected readonly edit = new EditState();
  protected readonly form = inject(NonNullableFormBuilder).group({ text: '' });
  private readonly base = signal<FindingDetail | null>(null);

  protected readonly name = computed(() => FIELD_NAME[this.field()]);
  protected readonly hint = computed(() => TEXT_HINT[this.field()]);
  protected readonly text = computed(() => this.finding()[this.field()]);
  protected readonly meanwhile = computed(() => {
    const base = this.base();
    return !!base && !this.edit.saving() && base[this.field()] !== this.text();
  });

  constructor() {
    watchUnsaved(() => this.edit.open() && this.form.dirty);
  }

  ngOnInit(): void {
    if (this.begin()) this.start();
  }

  protected start(): void {
    this.base.set(this.finding());
    this.form.reset({ text: this.text() });
    this.edit.start();
  }

  protected cancel(): void {
    this.edit.close();
    this.finished.emit();
  }

  protected async save(): Promise<void> {
    const base = this.base();
    if (!base) return;
    const draft: FindingPatch = {};
    draft[this.field()] = this.form.getRawValue().text;
    const name = this.name().toLowerCase();
    const saved = await this.edit.run(() =>
      this.store.save(base, draft, {
        done: `Saved the changes (${name})`,
        failed: `Could not save the changes (${name})`,
      }),
    );
    if (saved) this.finished.emit();
  }
}
