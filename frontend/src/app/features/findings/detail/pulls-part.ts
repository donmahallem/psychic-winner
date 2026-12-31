import { Component, inject, input } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { githubNumber } from '../../../core/ids';
import { PullRole } from '../../../core/models';
import { Ask } from '../../../shared/ask';
import { PullLink } from '../../../shared/pull-link';
import { EditState } from './edit-state';
import { ROLE_WORDS } from './finding-model';
import { FindingStore } from './finding-store';
import { FindingDetail } from './finding-types';
import { errorText, filled, rule } from './form-errors';
import { watchUnsaved } from './unsaved';

/** The pull requests of the finding, what each is to it, and how each stands. */
@Component({
  selector: 'app-pulls-part',
  imports: [
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    ReactiveFormsModule,
    PullLink,
  ],
  template: `
    <section aria-labelledby="pulls">
      <div class="bar">
        <h2 id="pulls" tabindex="-1">Pull requests</h2>
        @if (!edit.open()) {
          <button matButton type="button" data-edit="" (click)="start()">
            Link a pull request
          </button>
        }
      </div>
      @if (edit.open()) {
        <form [formGroup]="form" (ngSubmit)="link()" aria-label="Link a pull request">
          <mat-form-field appearance="outline" subscriptSizing="dynamic">
            <mat-label>Number</mat-label>
            <input
              matInput
              required
              formControlName="number"
              autocomplete="off"
              inputmode="numeric"
              data-first=""
            />
            <mat-hint>A linked one gets the new role</mat-hint>
            <mat-error>{{ errorText(form.controls.number) }}</mat-error>
          </mat-form-field>
          <mat-form-field appearance="outline" subscriptSizing="dynamic">
            <mat-label>Role</mat-label>
            <select matNativeControl formControlName="role">
              @for (role of roles; track role) {
                <option [value]="role">{{ roleWords[role] }}</option>
              }
            </select>
          </mat-form-field>
          <mat-form-field appearance="outline" subscriptSizing="dynamic" class="wide">
            <mat-label>Note</mat-label>
            <input matInput formControlName="note" autocomplete="off" />
            <mat-error>{{ errorText(form.controls.note) }}</mat-error>
          </mat-form-field>
          <div class="buttons">
            <button matButton="filled" type="submit" [disabled]="edit.saving()">Link it</button>
            <button matButton type="button" (click)="edit.close()">Cancel</button>
          </div>
        </form>
      }
      <ul class="rows">
        @for (pull of finding().prs; track pull.number) {
          <li class="row">
            <div>
              {{ roleWords[pull.role] }} <app-pull-link [number]="pull.number" [pull]="pull" />
              @if (pull.title) {
                <div>{{ pull.title }}</div>
              }
              @if (pull.note) {
                <div class="quiet">{{ pull.note }}</div>
              }
            </div>
            <button
              matIconButton
              type="button"
              [attr.aria-label]="'Unlink #' + pull.number"
              (click)="unlink(pull.number)"
            >
              <mat-icon svgIcon="close" />
            </button>
          </li>
        } @empty {
          <li class="quiet">None linked. Link the one that fixes it, or that it waits for.</li>
        }
      </ul>
      @if (finding().pr_note) {
        <h3>What a maintainer wrote about it</h3>
        <p class="said">{{ finding().pr_note }}{{ finding().pr_note.length === 255 ? '…' : '' }}</p>
      }
    </section>
  `,
  styles: `
    .said {
      margin: 0;
      overflow-wrap: anywhere;
      white-space: pre-line;
    }
  `,
  styleUrl: './part.scss',
})
export class PullsPart {
  readonly finding = input.required<FindingDetail>();

  private readonly store = inject(FindingStore);
  private readonly ask = inject(Ask);
  protected readonly edit = new EditState();
  protected readonly errorText = errorText;
  protected readonly roles: readonly PullRole[] = ['fixes', 'waits_for', 'related'];
  protected readonly roleWords = ROLE_WORDS;

  protected readonly form = inject(NonNullableFormBuilder).group({
    number: [
      '',
      [
        filled,
        rule((text) => (githubNumber(text) ? '' : 'The number of the pull request, like 2407')),
      ],
    ],
    role: 'fixes' as PullRole,
    note: ['', Validators.maxLength(255)],
  });

  constructor() {
    watchUnsaved(() => this.edit.open() && this.form.dirty);
  }

  protected start(): void {
    this.form.reset();
    this.edit.start();
  }

  protected async link(): Promise<void> {
    const { number: text, role, note } = this.form.getRawValue();
    const number = githubNumber(text);
    if (this.form.invalid || !number) {
      this.form.markAllAsTouched();
      this.edit.focusWrong();
      return;
    }
    const { id } = this.finding();
    await this.edit.run(() =>
      this.store.write({
        method: 'POST',
        path: `findings/${id}/prs`,
        // Without a note, one that is there stays
        body: { pr_number: number, role, note: note.trim() || null },
        done: `Linked #${number} to F${id}`,
        failed: `Could not link #${number}`,
      }),
    );
  }

  protected async unlink(number: number): Promise<void> {
    const { id } = this.finding();
    const sure = await this.ask.confirm({
      title: `Unlink #${number}?`,
      text: `The pull request stays on GitHub. F${id} no longer names it.`,
      yes: `Unlink #${number}`,
      danger: true,
    });
    if (!sure) return;
    const unlinked = await this.store.write({
      method: 'DELETE',
      path: `findings/${id}/prs/${number}`,
      done: `Unlinked #${number} from F${id}`,
      failed: `Could not unlink #${number}`,
    });
    if (unlinked) this.edit.focus('#pulls');
  }
}
