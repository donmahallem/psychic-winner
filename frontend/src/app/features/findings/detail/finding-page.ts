import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { Title } from '@angular/platform-browser';
import { Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { Api } from '../../../core/api';
import { AttentionCount } from '../../../core/attention';
import { Notify } from '../../../core/errors';
import { Ask } from '../../../shared/ask';
import { CommandLine } from '../../../shared/command-line';
import { LoadState } from '../../../shared/load-state';
import { Markdown } from '../../../shared/markdown';
import { BundlePart } from './bundle-part';
import { DepsPart } from './deps-part';
import { EditState } from './edit-state';
import { FactsPart } from './facts-part';
import { FilesPart } from './files-part';
import { FIELD_NAME, TextField, refOf, textsOf } from './finding-model';
import { FindingStore } from './finding-store';
import { HeadPart } from './head-part';
import { PageWithText } from './leave-guard';
import { NewsPart } from './news-part';
import { NotesPart } from './notes-part';
import { PullsPart } from './pulls-part';
import { RankPart } from './rank-part';
import { RelationsPart } from './relations-part';
import { TextPart } from './text-part';
import { Unsaved } from './unsaved';

/**
 * One finding: to read, and to change in parts. Each part has its own form and sends only what
 * it changed; `FindingStore` does the reading and sending for all of them.
 */
@Component({
  selector: 'app-finding-page',
  imports: [
    MatButtonModule,
    MatIconModule,
    RouterLink,
    BundlePart,
    CommandLine,
    DepsPart,
    FactsPart,
    FilesPart,
    HeadPart,
    LoadState,
    Markdown,
    NewsPart,
    NotesPart,
    PullsPart,
    RankPart,
    RelationsPart,
    TextPart,
  ],
  providers: [FindingStore, Unsaved],
  templateUrl: './finding-page.html',
  styleUrls: ['./part.scss', './finding-page.scss'],
})
export class FindingPage implements PageWithText {
  /** The number of the finding, from the address. */
  readonly id = input.required<string>();

  protected readonly store = inject(FindingStore);
  private readonly api = inject(Api);
  private readonly ask = inject(Ask);
  private readonly attention = inject(AttentionCount);
  private readonly notify = inject(Notify);
  private readonly unsaved = inject(Unsaved);
  private readonly router = inject(Router);
  private readonly title = inject(Title);
  private readonly place = new EditState();

  protected readonly fieldName = FIELD_NAME;
  protected readonly finding = this.store.finding;

  /** Empty texts that are being written now, so they have a place on the page. */
  protected readonly begun = signal<ReadonlySet<TextField>>(new Set());
  protected readonly texts = computed<{ shown: TextField[]; more: TextField[] }>(() => {
    const finding = this.finding();
    return finding ? textsOf(finding, this.begun()) : { shown: [], more: [] };
  });

  constructor() {
    effect(() => {
      const ref = refOf(this.id());
      untracked(() => {
        if (ref === this.store.ref()) return;
        this.begun.set(new Set());
        this.store.ref.set(ref);
      });
    });
    effect(() => {
      const finding = this.finding();
      if (finding) this.title.setTitle(`F${finding.id} ${finding.title} | scx findings`);
    });
  }

  protected write(field: TextField): void {
    this.begun.update((had) => new Set(had).add(field));
  }

  protected ended(field: TextField): void {
    if (!this.begun().has(field)) return;
    this.begun.update((had) => new Set([...had].filter((other) => other !== field)));
    // Nothing was written: the button that began it is there again
    this.place.focus(`[data-add="${field}"]`);
  }

  protected toTop(): void {
    this.place.focus('#finding-title');
  }

  hasUnsavedText(): boolean {
    return this.unsaved.any();
  }

  protected async remove(): Promise<void> {
    const finding = this.finding();
    if (!finding) return;
    const name = `F${finding.id}`;
    const sure = await this.ask.confirm({
      title: `Delete ${name}?`,
      text: `Its texts, notes, history, files and relations are deleted with it, and that cannot be taken back. To keep why it was dropped, close it as won't fix instead.`,
      yes: `Delete ${name}`,
      danger: true,
    });
    if (!sure) return;
    try {
      await firstValueFrom(this.api.send('DELETE', `findings/${finding.id}`));
      this.notify.done(`Deleted ${name}`);
      this.attention.reload();
      this.unsaved.forget();
      await this.router.navigate(['/findings']);
    } catch (error) {
      this.notify.failed(`Could not delete ${name}`, error);
    }
  }
}
