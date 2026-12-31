import { Component, inject, signal } from '@angular/core';
import { FormField, form, required, validate } from '@angular/forms/signals';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { Lead, SlowBody, measuredSeconds, secondsFrom } from './leads-model';

/** Says that a test is slow on purpose, and from how many seconds on it is a lead again. */
@Component({
  selector: 'app-slow-dialog',
  imports: [FormField, MatButtonModule, MatDialogModule, MatFormFieldModule, MatInputModule],
  template: `
    <h2 mat-dialog-title>L-{{ lead.id }} is slow on purpose</h2>
    <form novalidate (submit)="$event.preventDefault(); send()">
      <mat-dialog-content>
        <p>
          The test goes to the known slow tests and the lead is dismissed. A run that takes longer
          than the limit makes a new lead.
        </p>
        <mat-form-field appearance="outline">
          <mat-label>Why is it slow?</mat-label>
          <input matInput cdkFocusInitial autocomplete="off" [formField]="fields.reason" />
          <mat-hint>For example: heavy matrix or integration test</mat-hint>
          <mat-error>Say why, so that nobody asks again.</mat-error>
        </mat-form-field>
        <mat-form-field appearance="outline">
          <mat-label>Limit in seconds</mat-label>
          <input matInput inputmode="decimal" autocomplete="off" [formField]="fields.limit" />
          <mat-hint>
            Left empty: 1.5 times {{ measured ? 'the measured ' + measured + ' s' : 'the time' }},
            at least 90
          </mat-hint>
          <mat-error>A number above 0, or nothing.</mat-error>
        </mat-form-field>
      </mat-dialog-content>
      <mat-dialog-actions align="end">
        <button matButton type="button" [mat-dialog-close]="null">Cancel</button>
        <button matButton="filled" type="submit" [disabled]="fields().invalid()">
          Mark as slow on purpose
        </button>
      </mat-dialog-actions>
    </form>
  `,
  styles: `
    mat-form-field {
      margin-bottom: 0.5rem;
      width: 100%;
    }
    p {
      margin: 0 0 1rem;
    }
  `,
})
export class SlowDialog {
  protected readonly lead = inject<Lead>(MAT_DIALOG_DATA);
  private readonly ref = inject<MatDialogRef<SlowDialog, SlowBody | null>>(MatDialogRef);
  protected readonly measured = measuredSeconds(this.lead);

  private readonly draft = signal({ reason: '', limit: '' });
  protected readonly fields = form(this.draft, (path) => {
    required(path.reason);
    validate(path.reason, ({ value }) => (value().trim() ? undefined : { kind: 'blank' }));
    validate(path.limit, ({ value }) =>
      secondsFrom(value()) === undefined ? { kind: 'seconds' } : undefined,
    );
  });

  protected send(): void {
    if (this.fields().invalid()) return;
    const { reason, limit } = this.draft();
    const seconds = secondsFrom(limit);
    this.ref.close({ reason: reason.trim(), ...(seconds ? { max_seconds: seconds } : {}) });
  }
}
