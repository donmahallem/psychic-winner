import { TextFieldModule } from '@angular/cdk/text-field';
import { Component, inject, signal } from '@angular/core';
import { FormField, form, maxLength, required, validate } from '@angular/forms/signals';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { SEVERITIES } from '../../core/models';
import { Lead, PromoteBody, tagsFrom } from './leads-model';

/** The form that makes a finding of one lead. What the lead says already is filled in. */
@Component({
  selector: 'app-promote-dialog',
  imports: [
    FormField,
    MatButtonModule,
    MatDialogModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    TextFieldModule,
  ],
  template: `
    <h2 mat-dialog-title>Promote L-{{ lead.id }} to a finding</h2>
    <form novalidate (submit)="$event.preventDefault(); send()">
      <mat-dialog-content>
        <mat-form-field appearance="outline">
          <mat-label>Title</mat-label>
          <input matInput cdkFocusInitial autocomplete="off" [formField]="fields.title" />
          <mat-error>A finding needs a title.</mat-error>
        </mat-form-field>
        <div class="pair">
          <mat-form-field appearance="outline">
            <mat-label>Severity</mat-label>
            <mat-select [formField]="fields.severity">
              @for (severity of severities; track severity) {
                <mat-option [value]="severity">{{ severity }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
          <mat-form-field appearance="outline">
            <mat-label>Tags</mat-label>
            <input matInput autocomplete="off" spellcheck="false" [formField]="fields.tags" />
            <mat-hint>With commas between them. Left empty, it is a bug.</mat-hint>
          </mat-form-field>
        </div>
        <mat-form-field appearance="outline">
          <mat-label>Problem: what goes wrong</mat-label>
          <textarea
            matInput
            cdkTextareaAutosize
            cdkAutosizeMinRows="3"
            cdkAutosizeMaxRows="12"
            [formField]="fields.problem"
          ></textarea>
          <mat-hint>Left empty, the text of the lead is used.</mat-hint>
        </mat-form-field>
        <p>The rest can be written later, on the page of the finding.</p>
        <mat-form-field appearance="outline">
          <mat-label>Cause: why it happens</mat-label>
          <textarea
            matInput
            cdkTextareaAutosize
            cdkAutosizeMaxRows="12"
            [formField]="fields.cause"
          ></textarea>
        </mat-form-field>
        <mat-form-field appearance="outline">
          <mat-label>Plan: what to change</mat-label>
          <textarea
            matInput
            cdkTextareaAutosize
            cdkAutosizeMaxRows="12"
            [formField]="fields.plan"
          ></textarea>
        </mat-form-field>
        <mat-form-field appearance="outline">
          <mat-label>Verification and tests</mat-label>
          <textarea
            matInput
            cdkTextareaAutosize
            cdkAutosizeMaxRows="12"
            [formField]="fields.verification"
          ></textarea>
        </mat-form-field>
        <mat-form-field appearance="outline">
          <mat-label>Out of scope</mat-label>
          <textarea
            matInput
            cdkTextareaAutosize
            cdkAutosizeMaxRows="12"
            [formField]="fields.scope"
          ></textarea>
        </mat-form-field>
      </mat-dialog-content>
      <mat-dialog-actions align="end">
        <button matButton type="button" [mat-dialog-close]="null">Cancel</button>
        <button matButton="filled" type="submit" [disabled]="fields().invalid()">
          Promote L-{{ lead.id }}
        </button>
      </mat-dialog-actions>
    </form>
  `,
  styles: `
    mat-form-field {
      width: 100%;
    }
    p {
      margin: 0.75rem 0;
    }
    .pair {
      display: grid;
      gap: 0 1rem;
      grid-template-columns: repeat(auto-fit, minmax(min(14rem, 100%), 1fr));
    }
  `,
})
export class PromoteDialog {
  protected readonly lead = inject<Lead>(MAT_DIALOG_DATA);
  private readonly ref = inject<MatDialogRef<PromoteDialog, PromoteBody | null>>(MatDialogRef);
  protected readonly severities = SEVERITIES;

  private readonly draft = signal({
    title: this.lead.title,
    severity: SEVERITIES.find((s) => s === this.lead.severity) ?? 'medium',
    tags: this.lead.suggested_tags.join(', '),
    problem: this.lead.summary,
    cause: '',
    plan: '',
    verification: '',
    scope: '',
  });
  protected readonly fields = form(this.draft, (path) => {
    required(path.title);
    maxLength(path.title, 255);
    validate(path.title, ({ value }) => (value().trim() ? undefined : { kind: 'blank' }));
  });

  protected send(): void {
    if (this.fields().invalid()) return;
    const { title, severity, tags, problem, cause, plan, verification, scope } = this.draft();
    this.ref.close({
      title: title.trim(),
      severity,
      tags: tagsFrom(tags),
      problem: problem.trim(),
      cause: cause.trim(),
      plan: plan.trim(),
      verification: verification.trim(),
      scope_notes: scope.trim(),
    });
  }
}
