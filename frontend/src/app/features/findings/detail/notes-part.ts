import { Component, computed, inject, input, signal } from '@angular/core';
import { FormGroupDirective, NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { Markdown } from '../../../shared/markdown';
import { When } from '../../../shared/when';
import { EditState } from './edit-state';
import { ME } from './finding-model';
import { FindingStore } from './finding-store';
import { FindingDetail } from './finding-types';
import { errorText, filled } from './form-errors';
import { tell } from './history';
import { watchUnsaved } from './unsaved';

/** The notes on the way, and the history that the tracker keeps by itself. */
@Component({
  selector: 'app-notes-part',
  imports: [
    MatButtonModule,
    MatFormFieldModule,
    MatInputModule,
    ReactiveFormsModule,
    Markdown,
    When,
  ],
  template: `
    <section aria-labelledby="notes">
      <div class="bar">
        <h2 id="notes">Notes</h2>
      </div>
      <form [formGroup]="form" #ngForm="ngForm" (ngSubmit)="add(ngForm)" aria-label="New note">
        <mat-form-field appearance="outline" subscriptSizing="dynamic" class="wide">
          <mat-label>New note</mat-label>
          <textarea
            matInput
            rows="3"
            formControlName="text"
            data-edit=""
            (keydown.control.enter)="add(ngForm)"
          ></textarea>
          <mat-hint>What was tried, measured or decided. Markdown works here</mat-hint>
          <mat-error>{{ errorText(form.controls.text) }}</mat-error>
        </mat-form-field>
        <div class="buttons">
          <button matButton="filled" type="submit" [disabled]="edit.saving()">Add the note</button>
        </div>
      </form>
      <ul class="rows">
        @for (note of notes(); track note.id) {
          <li class="note">
            <p class="quiet">
              {{ note.author || 'no name' }}, <app-when [time]="note.created_at" />
            </p>
            <app-markdown [text]="note.detail || note.summary" />
          </li>
        } @empty {
          <li class="quiet">No notes yet. The first one can say what was looked at.</li>
        }
      </ul>
    </section>

    <section aria-labelledby="history">
      <div class="bar">
        <h2 id="history" tabindex="-1">History</h2>
      </div>
      <ol class="rows">
        @for (event of shownLog(); track event.id) {
          <li class="event">
            <app-when class="quiet" [time]="event.at" />
            <span
              >{{ event.text }}
              @if (event.more) {
                <span class="quiet">{{ event.more }}</span>
              }
            </span>
          </li>
        } @empty {
          <li class="quiet">Nothing has happened to it yet.</li>
        }
      </ol>
      @if (log().length > shownLog().length) {
        <button matButton type="button" (click)="showAll()">Show all {{ log().length }}</button>
      }
    </section>
  `,
  styles: `
    .note {
      padding: 0.6rem 0;
    }
    .note + .note {
      border-top: 1px solid var(--rule);
    }
    .event {
      display: grid;
      gap: 0 0.75rem;
      grid-template-columns: 7.5rem 1fr;
      overflow-wrap: anywhere;
      padding: 0.2rem 0;
    }
  `,
  styleUrl: './part.scss',
})
export class NotesPart {
  readonly finding = input.required<FindingDetail>();

  private readonly store = inject(FindingStore);
  protected readonly edit = new EditState();
  protected readonly errorText = errorText;
  private readonly all = signal(false);

  protected readonly form = inject(NonNullableFormBuilder).group({ text: ['', filled] });

  protected readonly notes = computed(() =>
    this.finding().events.filter((event) => event.event_type === 'note'),
  );
  protected readonly log = computed(() =>
    this.finding()
      .events.filter((event) => event.event_type !== 'note')
      .map((event) => ({ id: event.id, at: event.created_at, ...tell(event) })),
  );
  protected readonly shownLog = computed(() => (this.all() ? this.log() : this.log().slice(0, 8)));

  constructor() {
    watchUnsaved(() => !!this.form.getRawValue().text.trim());
  }

  protected showAll(): void {
    this.all.set(true);
    // The button is gone now
    this.edit.focus('#history');
  }

  protected async add(at: FormGroupDirective): Promise<void> {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      this.edit.focusWrong();
      return;
    }
    const { id } = this.finding();
    const text = this.form.getRawValue().text.trim();
    const added = await this.edit.run(() =>
      this.store.write({
        method: 'POST',
        path: `findings/${id}/notes`,
        body: { text, author: ME },
        done: `Added the note to F${id}`,
        failed: `Could not add the note to F${id}`,
        keepsTree: true,
      }),
    );
    // Not only the text: the form also forgets that it was sent, or the empty field is an error
    if (added) at.resetForm();
  }
}
