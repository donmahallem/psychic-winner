import { DOCUMENT } from '@angular/common';
import { httpResource } from '@angular/common/http';
import { Component, computed, inject, input } from '@angular/core';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { injectAddress } from '../../core/address';
import { Api } from '../../core/api';
import { AttentionCount, thingsToDo } from '../../core/attention';
import { Notify } from '../../core/errors';
import { AttentionRow, Pull } from '../../core/models';
import { query } from '../../core/paging';
import { LoadState } from '../../shared/load-state';
import { When } from '../../shared/when';
import { LINKED_REQUEST, syncOf } from '../pulls/pulls-model';
import { SyncNote } from '../pulls/sync-note';
import { AttentionItem } from './attention-item';
import { Group, groupsOf, itemsOf } from './attention-model';

/** What needs somebody now, by what has to be done, the most pressing first. */
@Component({
  selector: 'app-attention-page',
  imports: [MatSlideToggleModule, AttentionItem, LoadState, SyncNote, When],
  templateUrl: './attention-page.html',
  styleUrl: './attention-page.scss',
})
export class AttentionPage {
  /** `1`: also what was marked as seen. */
  readonly seen = input<string>();

  protected readonly go = injectAddress();
  private readonly api = inject(Api);
  private readonly beside = inject(AttentionCount);
  private readonly notify = inject(Notify);
  private readonly document = inject(DOCUMENT);

  protected readonly withSeen = computed(() => this.seen() === '1');
  protected readonly attention = httpResource<AttentionRow[]>(() => ({
    url: '/api/attention',
    params: query({ include_seen: this.withSeen() || null }),
  }));
  /** The titles and states of the pull requests, which the answer above only numbers. */
  protected readonly pulls = httpResource<Pull[]>(() => LINKED_REQUEST);

  protected readonly linked = computed(() => (this.pulls.hasValue() ? this.pulls.value() : null));
  protected readonly lastSync = computed(() => syncOf(this.linked() ?? []).last);
  private readonly items = computed(() =>
    this.attention.hasValue() ? itemsOf(this.attention.value(), this.linked() ?? []) : null,
  );
  /** Still to do: what the number beside the tab counts. */
  private readonly todo = computed(() => this.items()?.filter((item) => !item.seenAt) ?? null);
  protected readonly groups = computed(() => {
    const todo = this.todo();
    return todo && groupsOf(todo);
  });
  protected readonly marked = computed(() => this.items()?.filter((item) => item.seenAt) ?? []);
  protected readonly count = computed(() => {
    const todo = this.todo();
    return todo ? thingsToDo(todo.length) : '';
  });

  private readonly sending = new Set<number>();

  protected markSeen(number: number, group: Group): void {
    if (this.sending.has(number)) return;
    this.sending.add(number);
    this.api.send('POST', `pulls/${number}/seen`).subscribe({
      next: () => {
        this.sending.delete(number);
        this.notify.done(`Marked #${number} as seen. It comes back when something changes there.`);
        this.leave(group);
        this.attention.reload();
        this.beside.reload();
      },
      error: (error: unknown) => {
        this.sending.delete(number);
        this.notify.failed(`#${number} was not marked as seen`, error);
      },
    });
  }

  /** The button that was pressed goes away with its item: the focus moves to what stays. */
  private leave(group: Group): void {
    const id = group.items.length > 1 ? `attention-${group.task}` : 'attention-title';
    this.document.getElementById(id)?.focus({ preventScroll: true });
  }
}
