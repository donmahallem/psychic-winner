import { Component, computed, input } from '@angular/core';
import { injectAddress } from '../../core/address';
import { CodeIndex } from '../../core/models';
import { When } from '../../shared/when';
import { commitWords, indexFor, shortSha, toCommit } from './commit-model';

/**
 * Which commit the page shows, and which one it compares that with. It stands in the line about the
 * index, so it has the select of the browser and not a field of Material's height.
 */
@Component({
  selector: 'app-commit-choice',
  imports: [When],
  template: `
    <span>
      <label for="code-commit">Index of commit</label>&ngsp;<select
        #commit
        id="code-commit"
        data-commit-choice
        (change)="chooseCommit(+commit.value)"
      >
        @for (one of indexes(); track one.id) {
          <option [value]="one.id" [selected]="one.id === shown().id">{{ words(one) }}</option>
        }</select
      >, built <app-when [time]="shown().built_at" />
    </span>
    @if (older()) {
      <span class="older">This is not the newest: all of the page describes older code</span>
    }
    <span>
      <label for="code-since">Compare with</label>&ngsp;<select
        #other
        id="code-since"
        data-since-choice
        (change)="go({ since: other.value || null })"
      >
        <option value="" [selected]="!since()">nothing</option>
        @for (one of others(); track one.id) {
          <option [value]="sha(one.commit)" [selected]="one.id === since()?.id">
            {{ words(one) }}
          </option>
        }
      </select>
    </span>
  `,
  styles: `
    :host {
      display: contents;
    }
    select {
      background: var(--panel);
      border: 1px solid var(--rule);
      border-radius: var(--radius-s);
      color: var(--ink);
      font: inherit;
      max-width: min(22rem, 80vw);
      min-height: 24px;
      text-overflow: ellipsis;
    }
    .older {
      color: var(--state-partial);
    }
  `,
})
export class CommitChoice {
  /** All that are loaded, the newest first. */
  readonly indexes = input.required<readonly CodeIndex[]>();
  readonly shown = input.required<CodeIndex>();
  readonly since = input<CodeIndex | null>(null);

  protected readonly go = injectAddress();
  protected readonly words = commitWords;
  protected readonly sha = shortSha;
  protected readonly others = computed(() =>
    this.indexes().filter((one) => one.id !== this.shown().id),
  );
  protected readonly older = computed(
    () => this.shown().id !== indexFor(this.indexes(), undefined)?.id,
  );

  protected chooseCommit(id: number): void {
    this.go(toCommit(this.indexes(), id, this.since()));
  }
}
