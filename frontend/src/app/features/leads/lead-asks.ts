import { Service, Type, inject } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { firstValueFrom } from 'rxjs';
import { FoldDialog, FoldQuestion } from './fold-dialog';
import { Lead, PromoteBody, SlowBody, Target } from './leads-model';
import { PromoteDialog } from './promote-dialog';
import { SlowDialog } from './slow-dialog';

/** The questions about leads that need more than a line of text. `null` when they are closed. */
@Service()
export class LeadAsks {
  private readonly dialog = inject(MatDialog);

  fold(question: FoldQuestion): Promise<Target | null> {
    return this.open<FoldQuestion, Target>(FoldDialog, question, '36rem');
  }

  promote(lead: Lead): Promise<PromoteBody | null> {
    return this.open<Lead, PromoteBody>(PromoteDialog, lead, '46rem');
  }

  slow(lead: Lead): Promise<SlowBody | null> {
    return this.open<Lead, SlowBody>(SlowDialog, lead, '32rem');
  }

  private async open<Q, A>(part: Type<unknown>, data: Q, width: string): Promise<A | null> {
    const ref = this.dialog.open<unknown, Q, A | null>(part, { data, width, maxWidth: '94vw' });
    return (await firstValueFrom(ref.afterClosed())) ?? null;
  }
}
