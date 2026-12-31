import { Component, computed, inject, input, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { findingState, findingWords } from '../../../core/look';
import { Ask } from '../../../shared/ask';
import { Ref } from '../../../shared/ref';
import { StateTag } from '../../../shared/state-tag';
import { EditState } from './edit-state';
import { fileState, freshnessWords, linesOf, parsePlace } from './finding-model';
import { FindingStore } from './finding-store';
import { FindingDetail, FindingFile } from './finding-types';
import { errorText, filled, rule } from './form-errors';
import { watchUnsaved } from './unsaved';

const AT_FIRST = 8;

/** The places in the code, whether they are as they were, and who else is about them. */
@Component({
  selector: 'app-files-part',
  imports: [
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    ReactiveFormsModule,
    Ref,
    StateTag,
  ],
  template: `
    @let f = finding();
    <section aria-labelledby="files">
      <div class="bar">
        <h2 id="files" tabindex="-1">Files</h2>
        @if (!edit.open()) {
          <button matButton type="button" data-edit="" (click)="start()">Attach a file</button>
        }
      </div>
      <p class="quiet">{{ freshness() }}</p>
      @if (edit.open()) {
        <form [formGroup]="form" (ngSubmit)="attach()" aria-label="Attach a file">
          <mat-form-field appearance="outline" subscriptSizing="dynamic" class="wide">
            <mat-label>File and lines</mat-label>
            <input
              matInput
              required
              class="code"
              formControlName="place"
              autocomplete="off"
              spellcheck="false"
              data-first=""
            />
            <mat-hint>Like crates/scx-curve/src/area.rs:42-60</mat-hint>
            <mat-error>{{ errorText(form.controls.place) }}</mat-error>
          </mat-form-field>
          <mat-form-field appearance="outline" subscriptSizing="dynamic">
            <mat-label>Symbol</mat-label>
            <input matInput class="code" formControlName="symbol" autocomplete="off" />
            <mat-error>{{ errorText(form.controls.symbol) }}</mat-error>
          </mat-form-field>
          <mat-form-field appearance="outline" subscriptSizing="dynamic">
            <mat-label>Note</mat-label>
            <input matInput formControlName="note" autocomplete="off" />
            <mat-error>{{ errorText(form.controls.note) }}</mat-error>
          </mat-form-field>
          <div class="buttons">
            <button matButton="filled" type="submit" [disabled]="edit.saving()">
              Attach the file
            </button>
            <button matButton type="button" (click)="edit.close()">Cancel</button>
          </div>
        </form>
      }
      <ul class="rows">
        @for (file of files(); track file.at.id) {
          <li class="row">
            <div>
              <span class="path"
                >{{ file.at.file_path }}{{ file.lines ? ':' + file.lines : '' }}</span
              >
              @if (file.at.symbol) {
                <div>
                  <code>{{ file.at.symbol }}</code>
                </div>
              }
              @if (file.at.note) {
                <div class="quiet">{{ file.at.note }}</div>
              }
              <app-state-tag [state]="file.look.state">{{ file.look.words }}</app-state-tag>
            </div>
            <button
              matIconButton
              type="button"
              [attr.aria-label]="'Remove ' + file.at.file_path + ' ' + file.lines"
              (click)="remove(file.at)"
            >
              <mat-icon svgIcon="close" />
            </button>
          </li>
        } @empty {
          <li class="quiet">
            No file yet. With one, the tracker sees when the code changes and who else is there.
          </li>
        }
      </ul>
      @if (f.freshness !== 'changed' && f.files.length) {
        <button matButton type="button" (click)="verify()">Mark as checked</button>
      }
    </section>

    @if (overlaps().length) {
      <section aria-labelledby="overlaps">
        <div class="bar">
          <h2 id="overlaps" tabindex="-1">Other findings in these files</h2>
        </div>
        <ul class="rows">
          @for (hit of shownOverlaps(); track $index) {
            <li class="row">
              <div>
                <app-ref [id]="'F' + hit.other_id" [state]="stateOf(hit.other_status)" />
                {{ hit.other_title }}
                <div class="quiet">
                  {{ hit.line_overlap ? 'The same lines' : 'The same file' }},
                  {{ stateWords(hit.other_status) }}
                </div>
                <div class="quiet path">
                  {{ hit.file_path }}: {{ hit.my_lines }} here, {{ hit.other_lines }} there
                </div>
              </div>
            </li>
          }
        </ul>
        @if (overlaps().length > shownOverlaps().length) {
          <button matButton type="button" (click)="showAll()">
            Show all {{ overlaps().length }}
          </button>
        }
      </section>
    }
  `,
  styleUrl: './part.scss',
})
export class FilesPart {
  readonly finding = input.required<FindingDetail>();

  private readonly store = inject(FindingStore);
  private readonly ask = inject(Ask);
  protected readonly edit = new EditState();
  protected readonly errorText = errorText;
  protected readonly stateOf = findingState;
  protected readonly stateWords = findingWords;
  private readonly all = signal(false);

  protected readonly form = inject(NonNullableFormBuilder).group({
    place: ['', [filled, rule((text) => parsePlace(text).error ?? '')]],
    symbol: ['', Validators.maxLength(128)],
    note: ['', Validators.maxLength(255)],
  });

  protected readonly freshness = computed(() => freshnessWords(this.finding()));
  protected readonly files = computed(() =>
    this.finding().files.map((at) => ({ at, lines: linesOf(at), look: fileState(at) })),
  );
  /** Those about the same lines first. */
  protected readonly overlaps = computed(() =>
    [...this.finding().overlaps].sort((a, b) => Number(b.line_overlap) - Number(a.line_overlap)),
  );
  protected readonly shownOverlaps = computed(() =>
    this.all() ? this.overlaps() : this.overlaps().slice(0, AT_FIRST),
  );

  constructor() {
    watchUnsaved(() => this.edit.open() && this.form.dirty);
  }

  protected showAll(): void {
    this.all.set(true);
    this.edit.focus('#overlaps');
  }

  protected start(): void {
    this.form.reset();
    this.edit.start();
  }

  protected async attach(): Promise<void> {
    const { place: text, symbol, note } = this.form.getRawValue();
    const { place } = parsePlace(text);
    if (this.form.invalid || !place) {
      this.form.markAllAsTouched();
      this.edit.focusWrong();
      return;
    }
    const { id } = this.finding();
    await this.edit.run(() =>
      this.store.write({
        method: 'POST',
        path: `findings/${id}/files`,
        body: { ...place, symbol: symbol.trim(), note: note.trim() },
        done: `Attached the file to F${id}`,
        failed: 'Could not attach the file',
      }),
    );
  }

  protected async remove(file: FindingFile): Promise<void> {
    const { id } = this.finding();
    const sure = await this.ask.confirm({
      title: 'Remove this file?',
      text: `${file.file_path} is then no longer a place of F${id}. The file itself stays.`,
      yes: 'Remove the file',
      danger: true,
    });
    if (!sure) return;
    const removed = await this.store.write({
      method: 'DELETE',
      path: `findings/${id}/files/${file.id}`,
      done: `Removed the file from F${id}`,
      failed: 'Could not remove the file',
    });
    if (removed) this.edit.focus('#files');
  }

  protected verify(): void {
    void this.store.verify();
  }
}
