import { Component, afterNextRender, inject, input, output, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDividerModule } from '@angular/material/divider';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule, MatMenuTrigger } from '@angular/material/menu';
import { Api } from '../core/api';
import { AttentionCount } from '../core/attention';
import { Notify } from '../core/errors';
import { Theme, ThemeChoice } from '../core/theme';
import { Ask } from './ask';
import { StandIn } from './stand-in';

/** What `POST /api/import/md` answers. Without the folder of the files it has only an `error`. */
interface Imported {
  error?: string;
  created: number;
  updated: number;
  skipped?: number;
  relations_added?: number;
  /** Findings changed both here and in their file. They are among the skipped ones. */
  conflicts?: string[];
}

/** What was taken over from the markdown files, in words. */
export function importedWords(result: Imported): string {
  const conflicts = result.conflicts ?? [];
  const same = (result.skipped ?? 0) - conflicts.length;
  const relations = result.relations_added ?? 0;
  const counts = [
    `${result.created} new ${result.created === 1 ? 'finding' : 'findings'}`,
    `${result.updated} updated`,
    `${same} unchanged`,
  ];
  if (relations) counts.push(`${relations} new ${relations === 1 ? 'relation' : 'relations'}`);
  const left = conflicts.length
    ? ` Changed both here and in the file, so left alone: ${conflicts.join(', ')}.`
    : '';
  return `Read in the markdown files: ${counts.join(', ')}.${left}`;
}

const COLOURS: readonly { choice: ThemeChoice; words: string }[] = [
  { choice: 'system', words: 'Colours of the system' },
  { choice: 'light', words: 'Light colours' },
  { choice: 'dark', words: 'Dark colours' },
];

/** What belongs to the whole tracker and to no page: a small menu at the end of the top bar. */
@Component({
  selector: 'app-tool-menu',
  imports: [MatButtonModule, MatDividerModule, MatIconModule, MatMenuModule],
  template: `
    <button matIconButton type="button" [attr.aria-label]="label()" [matMenuTriggerFor]="menu">
      <mat-icon svgIcon="dots" />
    </button>
    <mat-menu #menu="matMenu" xPosition="before">
      <a mat-menu-item href="/docs" target="_blank" rel="noopener noreferrer">
        <mat-icon svgIcon="open" />
        API documentation<span class="aside-note">, opens beside the tracker</span>
      </a>
      <button mat-menu-item type="button" (click)="readFiles()">
        <mat-icon svgIcon="list" />
        Read in the markdown files
      </button>
      <mat-divider />
      @for (item of colours; track item.choice) {
        <button
          mat-menu-item
          type="button"
          role="menuitemradio"
          [attr.aria-checked]="theme.choice() === item.choice"
          (click)="theme.set(item.choice)"
        >
          <mat-icon svgIcon="check" [class.other]="theme.choice() !== item.choice" />
          {{ item.words }}
        </button>
      }
    </mat-menu>
  `,
  styles: `
    /* As high as the button, without the room of a line of text under it */
    :host {
      display: flex;
    }
    /* It keeps its room, so that the words stand in one line below each other */
    .other {
      visibility: hidden;
    }
  `,
})
export class ToolMenu {
  readonly label = input.required<string>();
  /** The button that stands here until this one is loaded, and is taken over by it. */
  readonly standIn = input<StandIn>();
  /** The stand-in is taken over and can go. */
  readonly ready = output();

  protected readonly theme = inject(Theme);
  protected readonly colours = COLOURS;
  private readonly trigger = viewChild.required(MatMenuTrigger);
  private readonly ask = inject(Ask);
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);
  private readonly attention = inject(AttentionCount);
  private reading = false;

  constructor() {
    afterNextRender(() => {
      const standIn = this.standIn();
      standIn?.whenFree(() => this.takeOver(standIn));
    });
  }

  /** Goes on where the stand-in is. Whoever has left it since is not called back by a menu. */
  private takeOver(standIn: StandIn): void {
    if (standIn.hasFocus) {
      this.trigger().focus();
      if (standIn.pressed) this.trigger().openMenu();
    }
    this.ready.emit();
  }

  protected async readFiles(): Promise<void> {
    if (this.reading) return;
    const sure = await this.ask.confirm({
      title: 'Read in the markdown files?',
      text: 'A new file becomes a finding, and a changed file updates its finding. A finding that was changed here as well is left as it is.',
      yes: 'Read in the files',
    });
    if (!sure) return;
    const failed = (error: unknown) =>
      this.notify.failed('The markdown files were not read in', error);
    this.reading = true;
    this.api.send<Imported>('POST', 'import/md?overwrite=false').subscribe({
      next: (result) => {
        this.reading = false;
        if (result.error) {
          failed(new Error(result.error));
          return;
        }
        this.notify.report(importedWords(result));
        this.attention.reload();
      },
      error: (error: unknown) => {
        this.reading = false;
        failed(error);
      },
    });
  }
}
