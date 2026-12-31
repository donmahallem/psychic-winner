import { Component, computed, input, output, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { PullFacts } from '../../core/look';
import { CommandLine } from '../../shared/command-line';
import { FindingLine } from '../../shared/finding-line';
import { PullLink } from '../../shared/pull-link';
import { When } from '../../shared/when';
import { Item, excerpt } from './attention-model';

/** One thing to do: the pull request, what is expected, and the findings it is about. */
@Component({
  selector: 'app-attention-item',
  imports: [MatButtonModule, CommandLine, FindingLine, PullLink, When],
  template: `
    <div class="what">
      @if (item().number; as number) {
        <div class="pull">
          <app-pull-link [number]="number" [pull]="facts()" map />
          @if (item().pull; as pull) {
            <span class="name">{{ pull.title }}</span>
          }
        </div>
      }
      <p class="do">{{ item().sentence }}</p>
      @if (item().quote) {
        <blockquote>
          <p class="quote">{{ quote() }}</p>
          @if (quote() !== item().quote) {
            <button matButton type="button" (click)="opened.set(true)">
              Show all of it<span class="aside-note"> from #{{ item().number }}</span>
            </button>
          }
          @if (item().pull?.maintainer_at; as time) {
            <p class="quiet">Written <app-when [time]="time" /></p>
          }
        </blockquote>
      }
      <ul>
        @for (finding of item().findings; track finding.number) {
          <li>
            <app-finding-line
              [number]="finding.number"
              [status]="finding.status"
              [title]="finding.title"
              >{{ finding.legacyId }}</app-finding-line
            >
            @if (finding.command) {
              <app-command-line [command]="finding.command" />
            }
          </li>
        }
      </ul>
    </div>
    @if (item().seenAt; as time) {
      <p class="quiet">Marked as seen <app-when [time]="time" /></p>
    } @else if (item().number; as number) {
      <button class="mark" matButton="outlined" type="button" (click)="mark.emit(number)">
        Mark #{{ number }} as seen
      </button>
    }
  `,
  styles: `
    @use 'styles/tokens';

    :host {
      align-items: start;
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem 1rem;
    }
    /* Beside the button on a wide window, above it on a narrow one */
    .what {
      flex: 1 1 20rem;
      min-width: 0;
      overflow-wrap: anywhere;
    }
    .pull {
      align-items: center;
      display: flex;
      flex-wrap: wrap;
      gap: 0 0.5rem;
    }
    .name {
      font-weight: 600;
    }
    .do {
      margin: 0.15rem 0 0.35rem;
      max-width: 46rem;
    }
    blockquote {
      border-inline-start: 2px solid var(--rule);
      margin: 0.4rem 0 0.6rem;
      max-width: 46rem;
      padding-inline-start: 0.8rem;
    }
    .quote {
      margin: 0;
      white-space: pre-wrap;
    }
    .quiet {
      @include tokens.quiet;
      margin: 0;
    }
    ul {
      list-style: none;
      margin: 0;
      padding: 0;
    }
    li {
      padding-block: 0.15rem;
    }
    app-command-line {
      margin-block: 0.25rem 0.35rem;
    }
  `,
})
export class AttentionItem {
  readonly item = input.required<Item>();
  /** The pull request with this number is to be marked as seen. */
  readonly mark = output<number>();

  protected readonly opened = signal(false);
  protected readonly quote = computed(() =>
    this.opened() ? this.item().quote : excerpt(this.item().quote),
  );
  /** The sentence of a review says already how many threads are open. */
  protected readonly facts = computed<PullFacts | null>(() => {
    const { pull, task } = this.item();
    return pull && task === 'review' ? { ...pull, unresolved: 0 } : pull;
  });
}
