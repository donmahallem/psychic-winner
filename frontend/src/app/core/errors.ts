import { HttpErrorResponse } from '@angular/common/http';
import { Service, inject } from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';

/** What went wrong, in the words of the tracker where it gave any. */
export function explain(error: unknown): string {
  if (error instanceof HttpErrorResponse) {
    if (error.status === 0) return 'The tracker does not answer. Is its container running?';
    const detail = (error.error as { detail?: unknown } | null)?.detail;
    if (typeof detail === 'string') return detail;
    if (Array.isArray(detail)) {
      return detail
        .map((d: { msg?: string; loc?: unknown[] }) => `${d.loc?.at(-1) ?? ''}: ${d.msg ?? ''}`)
        .join('; ');
    }
    return `The tracker answered ${error.status} ${error.statusText}.`;
  }
  return error instanceof Error ? error.message : String(error);
}

/** Short messages at the foot of the page. */
@Service()
export class Notify {
  private readonly bar = inject(MatSnackBar);

  done(message: string): void {
    this.bar.open(message, undefined, { duration: 4000 });
  }

  /** Something longer to read: it stays until it is closed. */
  report(message: string): void {
    this.bar.open(message, 'Close');
  }

  /** An error stays until it is closed: it must not go away unread. */
  failed(what: string, error: unknown): void {
    this.bar.open(`${what}: ${explain(error)}`, 'Close', { politeness: 'assertive' });
  }
}
