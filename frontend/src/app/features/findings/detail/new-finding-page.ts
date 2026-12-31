import { CdkTextareaAutosize } from '@angular/cdk/text-field';
import { Component, inject } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { Api } from '../../../core/api';
import { Notify } from '../../../core/errors';
import { findingNumber, githubNumber } from '../../../core/ids';
import { SEVERITIES, Severity } from '../../../core/models';
import { Ref } from '../../../shared/ref';
import { Creation } from './creation';
import { EditState } from './edit-state';
import { RATING_FIELDS, TEXT_HINT, numbers, parsePlaces, ratingValues } from './finding-model';
import { errorText, filled, rule } from './form-errors';
import { PageWithText } from './leave-guard';
import { newFinding, newRelations } from './new-finding';
import { Unsaved, watchUnsaved } from './unsaved';

const pulls = rule((text) => {
  const { wrong } = numbers(text, githubNumber);
  return wrong.length ? `Not the number of a pull request: ${wrong.join(', ')}` : '';
});
const findings = rule((text) => {
  const { wrong } = numbers(text, findingNumber);
  return wrong.length ? `Not the number of a finding: ${wrong.join(', ')}` : '';
});

/** The form for a new finding. Saved, it leads to the page of the finding. */
@Component({
  selector: 'app-new-finding-page',
  imports: [
    CdkTextareaAutosize,
    MatButtonModule,
    MatFormFieldModule,
    MatInputModule,
    ReactiveFormsModule,
    RouterLink,
    Ref,
  ],
  providers: [Unsaved],
  templateUrl: './new-finding-page.html',
  styleUrls: ['./part.scss', './new-finding-page.scss'],
})
export class NewFindingPage implements PageWithText {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);
  private readonly router = inject(Router);
  private readonly unsaved = inject(Unsaved);

  protected readonly edit = new EditState();
  protected readonly errorText = errorText;
  protected readonly severities = SEVERITIES;
  protected readonly hint = TEXT_HINT;
  protected readonly ratings = RATING_FIELDS;
  protected readonly values = ratingValues;
  protected readonly creation = new Creation((method, path, body) =>
    this.api.send(method, path, body),
  );

  /** The long texts, in the order in which somebody else reads them. */
  protected readonly texts = [
    { key: 'problem', name: 'Problem', rows: 4 },
    { key: 'cause', name: 'Cause', rows: 2 },
    { key: 'plan', name: 'Plan', rows: 3 },
    { key: 'verification', name: 'Verification', rows: 2 },
    { key: 'scope_notes', name: 'Scope notes', rows: 2 },
    { key: 'extra_md', name: 'Further text', rows: 2 },
  ] as const;

  protected readonly form = inject(NonNullableFormBuilder).group({
    title: ['', [filled, Validators.maxLength(255)]],
    severity: 'medium' as Severity,
    tags: 'bug',
    files: ['', rule((text) => parsePlaces(text).error)],
    problem: '',
    cause: '',
    plan: '',
    verification: '',
    scope_notes: '',
    extra_md: '',
    advice: ['', Validators.maxLength(255)],
    crates: '',
    source: ['manual', Validators.maxLength(128)],
    baseline_commit: ['', Validators.maxLength(64)],
    issue: [
      '',
      rule((text) =>
        !text.trim() || githubNumber(text) ? '' : 'The number of the issue, or nothing',
      ),
    ],
    fixes: ['', pulls],
    waits_for: ['', pulls],
    found_during: ['', findings],
    depends_on: ['', findings],
    impact: null as number | null,
    confidence: null as number | null,
    effort: null as number | null,
    conflict_risk: null as number | null,
    maintainer_signal: null as number | null,
  });

  constructor() {
    // Once the finding exists, what was typed is saved with it
    watchUnsaved(() => this.form.dirty && !this.creation.created());
  }

  hasUnsavedText(): boolean {
    return this.unsaved.any();
  }

  protected async save(): Promise<void> {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      this.edit.focusWrong();
      return;
    }
    if (this.edit.saving()) return;
    this.edit.saving.set(true);
    const text = this.form.getRawValue();
    try {
      const relations = newRelations(text);
      if (!this.creation.created()) await this.findAll(relations.map(({ to }) => Number(to)));
      const { id } = await this.creation.run(newFinding(text), relations);
      this.notify.done(`Created F${id}`);
      await this.router.navigate(['/findings', id]);
    } catch (error) {
      const created = this.creation.created();
      // It exists now with what was typed: from here on it is changed on its own page
      if (created) this.form.disable();
      this.notify.failed(
        created
          ? `F${created.id} was created, but not all of its relations`
          : 'Could not create the finding',
        error,
      );
    } finally {
      this.edit.saving.set(false);
    }
  }

  /** The findings it is to be related to have to exist, before one is created for nothing. */
  private async findAll(ids: readonly number[]): Promise<void> {
    await Promise.all(ids.map((id) => firstValueFrom(this.api.get(`findings/${id}`))));
  }
}
