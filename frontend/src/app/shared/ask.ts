import { Component, Service, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import {
  MAT_DIALOG_DATA,
  MatDialog,
  MatDialogModule,
  MatDialogRef,
} from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { firstValueFrom } from 'rxjs';

export interface Question {
  title: string;
  /** What will happen, in a sentence or two. */
  text?: string;
  /** The words on the button that does it: "Dismiss 12 leads", not "OK". */
  yes: string;
  /** The action cannot be taken back: the button is in the colour of an error. */
  danger?: boolean;
}

interface TextQuestion extends Question {
  /** The label of the field. */
  label: string;
  value?: string;
  /** An empty answer is no answer: the button waits for text. */
  required?: boolean;
  hint?: string;
}

@Component({
  selector: 'app-ask-confirm',
  imports: [MatButtonModule, MatDialogModule],
  template: `
    <h2 mat-dialog-title>{{ data.title }}</h2>
    @if (data.text) {
      <mat-dialog-content>{{ data.text }}</mat-dialog-content>
    }
    <mat-dialog-actions align="end">
      <button matButton type="button" [mat-dialog-close]="false">Cancel</button>
      <button
        matButton="filled"
        type="button"
        [class.danger]="data.danger"
        [mat-dialog-close]="true"
      >
        {{ data.yes }}
      </button>
    </mat-dialog-actions>
  `,
  styles: `
    .danger {
      --mat-button-filled-container-color: var(--mat-sys-error);
      --mat-button-filled-label-text-color: var(--mat-sys-on-error);
    }
  `,
})
class ConfirmDialog {
  protected readonly data = inject<Question>(MAT_DIALOG_DATA);
}

@Component({
  selector: 'app-ask-text',
  imports: [MatButtonModule, MatDialogModule, MatFormFieldModule, MatInputModule],
  template: `
    <h2 mat-dialog-title>{{ data.title }}</h2>
    <mat-dialog-content>
      @if (data.text) {
        <p>{{ data.text }}</p>
      }
      <mat-form-field appearance="outline">
        <mat-label>{{ data.label }}</mat-label>
        <textarea
          #field
          matInput
          cdkFocusInitial
          rows="3"
          [value]="answer()"
          (input)="answer.set(field.value)"
          (keydown.control.enter)="send()"
        ></textarea>
        @if (data.hint) {
          <mat-hint>{{ data.hint }}</mat-hint>
        }
      </mat-form-field>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button matButton type="button" [mat-dialog-close]="null">Cancel</button>
      <button
        matButton="filled"
        type="button"
        [class.danger]="data.danger"
        [disabled]="data.required && !answer().trim()"
        (click)="send()"
      >
        {{ data.yes }}
      </button>
    </mat-dialog-actions>
  `,
  styles: `
    mat-form-field {
      width: 100%;
    }
    p {
      margin: 0 0 1rem;
    }
    .danger {
      --mat-button-filled-container-color: var(--mat-sys-error);
      --mat-button-filled-label-text-color: var(--mat-sys-on-error);
    }
  `,
})
class TextDialog {
  protected readonly data = inject<TextQuestion>(MAT_DIALOG_DATA);
  private readonly ref = inject<MatDialogRef<TextDialog, string | null>>(MatDialogRef);
  protected readonly answer = signal(this.data.value ?? '');

  protected send(): void {
    const text = this.answer().trim();
    if (this.data.required && !text) return;
    this.ref.close(text);
  }
}

/**
 * Asks before something is done, in a dialog of the tracker and not one of the browser:
 *
 *   if (await this.ask.confirm({ title: 'Dismiss 12 leads?', yes: 'Dismiss 12 leads' })) { … }
 *   const why = await this.ask.text({ title: 'Why not?', label: 'Reason', yes: 'Close it', required: true });
 */
@Service()
export class Ask {
  private readonly dialog = inject(MatDialog);

  async confirm(question: Question): Promise<boolean> {
    const ref = this.dialog.open<ConfirmDialog, Question, boolean>(ConfirmDialog, {
      data: question,
      width: '28rem',
      autoFocus: 'dialog',
    });
    return (await firstValueFrom(ref.afterClosed())) === true;
  }

  /** The text that was given, or `null` when the dialog was closed without. */
  async text(question: TextQuestion): Promise<string | null> {
    const ref = this.dialog.open<TextDialog, TextQuestion, string | null>(TextDialog, {
      data: question,
      width: '32rem',
    });
    return (await firstValueFrom(ref.afterClosed())) ?? null;
  }
}
