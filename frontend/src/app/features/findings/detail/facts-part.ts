import { Component, computed, inject, input } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { githubNumber } from '../../../core/ids';
import { SEVERITIES, Severity } from '../../../core/models';
import { Ref } from '../../../shared/ref';
import { When } from '../../../shared/when';
import { EditState } from './edit-state';
import { FIELD_NAME, issueUrl, names, ratingWords, shortCommit } from './finding-model';
import { FindingStore } from './finding-store';
import { FindingDetail } from './finding-types';
import { errorText, rule } from './form-errors';
import { watchUnsaved } from './unsaved';

/** The short facts: severity, heat, tags, crates, commits. */
@Component({
  selector: 'app-facts-part',
  imports: [MatButtonModule, MatFormFieldModule, MatInputModule, ReactiveFormsModule, Ref, When],
  template: `
    @let f = finding();
    <section aria-labelledby="facts">
      <div class="bar">
        <h2 id="facts">Facts</h2>
        @if (!edit.open()) {
          <button matButton type="button" data-edit="" (click)="start()">
            Edit <span class="aside-note">the facts</span>
          </button>
        }
      </div>
      @if (edit.open()) {
        <form class="roomy" [formGroup]="form" (ngSubmit)="save()" aria-label="Facts">
          <mat-form-field appearance="outline" subscriptSizing="dynamic">
            <mat-label>Severity</mat-label>
            <select matNativeControl formControlName="severity" data-first="">
              @for (severity of severities; track severity) {
                <option [value]="severity">{{ severity }}</option>
              }
            </select>
          </mat-form-field>
          <mat-form-field appearance="outline" subscriptSizing="dynamic">
            <mat-label>Tags</mat-label>
            <input matInput formControlName="tags" autocomplete="off" />
            <mat-hint>With commas: bug, perf</mat-hint>
          </mat-form-field>
          <mat-form-field appearance="outline" subscriptSizing="dynamic">
            <mat-label>Crates</mat-label>
            <input matInput formControlName="crates" autocomplete="off" />
            <mat-hint>With commas: scx-num, scx-curve</mat-hint>
          </mat-form-field>
          <mat-form-field appearance="outline" subscriptSizing="dynamic">
            <mat-label>Issue on GitHub</mat-label>
            <input matInput formControlName="issue" autocomplete="off" />
            <mat-error>{{ errorText(form.controls.issue) }}</mat-error>
          </mat-form-field>
          <mat-form-field appearance="outline" subscriptSizing="dynamic">
            <mat-label>Source</mat-label>
            <input matInput formControlName="source" autocomplete="off" />
            <mat-error>{{ errorText(form.controls.source) }}</mat-error>
          </mat-form-field>
          <mat-form-field appearance="outline" subscriptSizing="dynamic">
            <mat-label>Upstream crate</mat-label>
            <input matInput formControlName="upstream_crate" autocomplete="off" />
            <mat-error>{{ errorText(form.controls.upstream_crate) }}</mat-error>
          </mat-form-field>
          <mat-form-field appearance="outline" subscriptSizing="dynamic">
            <mat-label>{{ fieldName.baseline_commit }}</mat-label>
            <input matInput class="code" formControlName="baseline_commit" autocomplete="off" />
            <mat-error>{{ errorText(form.controls.baseline_commit) }}</mat-error>
          </mat-form-field>
          <mat-form-field appearance="outline" subscriptSizing="dynamic">
            <mat-label>{{ fieldName.last_verified_commit }}</mat-label>
            <input
              matInput
              class="code"
              formControlName="last_verified_commit"
              autocomplete="off"
            />
            <mat-hint>"Mark as checked" sets it, and notes the files too</mat-hint>
            <mat-error>{{ errorText(form.controls.last_verified_commit) }}</mat-error>
          </mat-form-field>
          <mat-form-field appearance="outline" subscriptSizing="dynamic">
            <mat-label>Commit on main</mat-label>
            <input matInput class="code" formControlName="landed_commit" autocomplete="off" />
            <mat-hint>"Land with a commit" sets the state too</mat-hint>
            <mat-error>{{ errorText(form.controls.landed_commit) }}</mat-error>
          </mat-form-field>
          <div class="buttons">
            <button matButton="filled" type="submit" [disabled]="edit.saving()">
              Save changes
            </button>
            <button matButton type="button" (click)="edit.close()">Cancel</button>
          </div>
        </form>
      }
      <dl class="facts">
        <div>
          <dt>Severity</dt>
          <dd>{{ f.severity }}</dd>
        </div>
        <div>
          <dt>Heat</dt>
          <dd>
            {{ f.heat_score.toFixed(1) }} of 100
            @if (!rating()) {
              <span class="quiet">from the severity alone</span>
            }
          </dd>
        </div>
        <div>
          <dt>Ranking</dt>
          <dd>
            @if (rating(); as given) {
              {{ given }}
            } @else {
              <span class="quiet">Nobody rated it</span>
            }
          </dd>
        </div>
        <div>
          <dt>Tags</dt>
          <dd>
            @if (f.tags.length) {
              {{ f.tags.join(', ') }}
            } @else {
              <span class="quiet">None</span>
            }
          </dd>
        </div>
        <div>
          <dt>Crates</dt>
          <dd>
            @if (f.crates.length) {
              {{ f.crates.join(', ') }}
            } @else {
              <span class="quiet">None</span>
            }
          </dd>
        </div>
        @if (f.issue_number) {
          <div>
            <dt>Issue</dt>
            <dd>
              <a
                class="outside"
                [href]="issueUrl(f.issue_number)"
                target="_blank"
                rel="noopener noreferrer"
                >#{{ f.issue_number
                }}<span class="aside-note"> on GitHub, opens beside the tracker</span></a
              >
            </dd>
          </div>
        }
        @if (f.source) {
          <div>
            <dt>Source</dt>
            <dd>{{ f.source }}</dd>
          </div>
        }
        @if (f.source_leads.length) {
          <div>
            <dt>Came from</dt>
            <dd>
              @for (lead of f.source_leads; track lead.id) {
                <app-ref [id]="'L-' + lead.id" />{{ $last ? '' : ', ' }}
              }
            </dd>
          </div>
        }
        @if (f.upstream_crate) {
          <div>
            <dt>Upstream crate</dt>
            <dd>{{ f.upstream_crate }}</dd>
          </div>
        }
        @if (f.baseline_commit) {
          <div>
            <dt>Written against</dt>
            <dd class="code" [attr.title]="f.baseline_commit">{{ short(f.baseline_commit) }}</dd>
          </div>
        }
        @if (f.last_verified_commit) {
          <div>
            <dt>Last checked against</dt>
            <dd class="code" [attr.title]="f.last_verified_commit">
              {{ short(f.last_verified_commit) }}
            </dd>
          </div>
        }
        @if (f.landed_commit) {
          <div>
            <dt>On main as</dt>
            <dd class="code" [attr.title]="f.landed_commit">{{ short(f.landed_commit) }}</dd>
          </div>
        }
        <div>
          <dt>Created</dt>
          <dd><app-when [time]="f.created_at" /></dd>
        </div>
        <div>
          <dt>Last changed</dt>
          <dd><app-when [time]="f.updated_at" /></dd>
        </div>
      </dl>
    </section>
  `,
  styles: `
    /* Holds the words that only a screen reader says */
    .outside {
      position: relative;
    }
  `,
  styleUrl: './part.scss',
})
export class FactsPart {
  readonly finding = input.required<FindingDetail>();

  private readonly store = inject(FindingStore);
  protected readonly edit = new EditState();
  protected readonly severities = SEVERITIES;
  protected readonly errorText = errorText;
  protected readonly issueUrl = issueUrl;
  protected readonly short = shortCommit;
  protected readonly fieldName = FIELD_NAME;
  protected readonly rating = computed(() => ratingWords(this.finding()));

  protected readonly form = inject(NonNullableFormBuilder).group({
    severity: 'medium' as Severity,
    tags: '',
    crates: '',
    issue: [
      '',
      rule((text) =>
        !text.trim() || githubNumber(text) ? '' : 'The number of the issue, or nothing',
      ),
    ],
    source: ['', Validators.maxLength(128)],
    upstream_crate: ['', Validators.maxLength(64)],
    baseline_commit: ['', Validators.maxLength(64)],
    last_verified_commit: ['', Validators.maxLength(64)],
    landed_commit: ['', Validators.maxLength(64)],
  });
  private base: FindingDetail | null = null;

  constructor() {
    watchUnsaved(() => this.edit.open() && this.form.dirty);
  }

  protected start(): void {
    const f = (this.base = this.finding());
    this.form.reset({
      severity: f.severity,
      tags: f.tags.join(', '),
      crates: f.crates.join(', '),
      issue: f.issue_number ? String(f.issue_number) : '',
      source: f.source,
      upstream_crate: f.upstream_crate,
      baseline_commit: f.baseline_commit,
      last_verified_commit: f.last_verified_commit,
      landed_commit: f.landed_commit,
    });
    this.edit.start();
  }

  protected async save(): Promise<void> {
    const base = this.base;
    if (!base) return;
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      this.edit.focusWrong();
      return;
    }
    const { issue, tags, crates, ...rest } = this.form.getRawValue();
    await this.edit.run(() =>
      this.store.save(
        base,
        {
          severity: rest.severity,
          source: rest.source.trim(),
          upstream_crate: rest.upstream_crate.trim(),
          baseline_commit: rest.baseline_commit.trim(),
          last_verified_commit: rest.last_verified_commit.trim(),
          landed_commit: rest.landed_commit.trim(),
          tags: names(tags.toLowerCase()),
          crates: names(crates),
          issue_number: githubNumber(issue),
        },
        { done: 'Saved the changes to the facts', failed: 'Could not save the facts' },
      ),
    );
  }
}
