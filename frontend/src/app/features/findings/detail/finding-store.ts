import { HttpErrorResponse, httpResource } from '@angular/common/http';
import { Injectable, computed, inject, linkedSignal, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { Api } from '../../../core/api';
import { AttentionCount } from '../../../core/attention';
import { Notify } from '../../../core/errors';
import { Ask } from '../../../shared/ask';
import { FIELD_NAME, changedFields, overwritten } from './finding-model';
import { Deps, FindingDetail, FindingPatch } from './finding-types';

export interface Write {
  method: 'POST' | 'PATCH' | 'DELETE';
  /** Below `/api/`. */
  path: string;
  /** A function is asked right before sending, when the writes before it are through. */
  body?: unknown;
  /** The message when it worked, in the words of the button. */
  done: string;
  /** What did not work: "Could not add the note". The reason is added. */
  failed: string;
  /** The dependency tree cannot be different after it. */
  keepsTree?: boolean;
}

/**
 * The finding of the page: reads it, and sends what the parts of the page change. It belongs to
 * the page (`providers` there), so each page has one of its own.
 *
 * Writes go one after the other. Every answer then is newer than the one before, and the
 * revision that a change is checked against is the one that the page knows.
 */
@Injectable()
export class FindingStore {
  private readonly api = inject(Api);
  private readonly ask = inject(Ask);
  private readonly notify = inject(Notify);
  private readonly attention = inject(AttentionCount);

  /** The finding as the API takes it: a number, or an old name. */
  readonly ref = signal('');

  readonly loaded = httpResource<FindingDetail>(() => {
    const ref = this.ref();
    return ref ? `/api/findings/${encodeURIComponent(ref)}` : undefined;
  });

  /** The last good answer. It stays when loading again fails, and with it what is being typed. */
  readonly finding = linkedSignal<
    { ref: string; value: FindingDetail | undefined },
    FindingDetail | undefined
  >({
    source: () => ({
      ref: this.ref(),
      value: this.loaded.hasValue() ? this.loaded.value() : undefined,
    }),
    computation: (now, before) =>
      now.value ?? (before && before.source.ref === now.ref ? before.value : undefined),
  });

  private readonly number = computed(() => this.finding()?.id);
  readonly deps = httpResource<Deps>(() => {
    const id = this.number();
    return id ? `/api/findings/${id}/deps` : undefined;
  });

  readonly missing = computed(() => {
    const error = this.loaded.error();
    return error instanceof HttpErrorResponse && error.status === 404;
  });

  /** Ends when all writes so far are through. */
  private tail: Promise<unknown> = Promise.resolve();

  /** Sends a change and shows what came of it. Says whether it worked. */
  write(write: Write): Promise<boolean> {
    const turn = this.tail.then(() => this.send(write));
    this.tail = turn;
    return turn;
  }

  /**
   * Saves the fields of a part that were changed since `base`, the finding as it was when the
   * editing began. What somebody else changed meanwhile is not replaced without asking.
   */
  async save(
    base: FindingDetail,
    draft: FindingPatch,
    words: Pick<Write, 'done' | 'failed'>,
  ): Promise<boolean> {
    const patch = changedFields(base, draft);
    if (!Object.keys(patch).length) return true;
    await this.tail;
    const now = this.known(base);
    const lost = overwritten(base, now, patch);
    if (lost.length) {
      const fields = lost.map((field) => FIELD_NAME[field]).join(', ');
      const replace = await this.ask.confirm({
        title: 'Replace what was changed meanwhile?',
        text: `Changed since you began: ${fields}. Saving puts your version in its place.`,
        yes: 'Replace it',
        danger: true,
      });
      if (!replace) return false;
    }
    return this.write({
      ...words,
      method: 'PATCH',
      path: `findings/${base.id}`,
      body: () => ({ ...patch, expected_revision: this.known(base).revision }),
    });
  }

  /** The newest answer about this finding; the page may show another one by now. */
  private known(base: FindingDetail): FindingDetail {
    const now = this.finding();
    return now?.id === base.id ? now : base;
  }

  /** Reads the finding and its tree again. */
  refresh(): void {
    this.loaded.reload();
    this.deps.reload();
  }

  /** Notes that somebody compared the finding with the code as it is now. */
  verify(): Promise<boolean> {
    const id = this.finding()?.id;
    return this.write({
      method: 'POST',
      path: `findings/${id}/verify`,
      done: `Marked F${id} as checked`,
      failed: `Could not mark F${id} as checked`,
      keepsTree: true,
    });
  }

  private async send(write: Write): Promise<boolean> {
    const ref = this.ref();
    try {
      const body = typeof write.body === 'function' ? (write.body as () => unknown)() : write.body;
      this.take(ref, await firstValueFrom(this.api.send<unknown>(write.method, write.path, body)));
      if (!write.keepsTree) this.deps.reload();
      // A state, a claim, a commit or a pull request can be what the tracker asks somebody to do
      this.attention.reload();
      this.notify.done(write.done);
      return true;
    } catch (error) {
      this.notify.failed(write.failed, error);
      // Somebody else was here: show how it stands now. The forms keep what was typed.
      const changed = error instanceof HttpErrorResponse && [404, 409].includes(error.status);
      if (changed && this.ref() === ref) this.loaded.reload();
      return false;
    }
  }

  /** Most answers are the finding as it is now. After the others it is read again. */
  private take(ref: string, answer: unknown): void {
    if (this.ref() !== ref) return;
    const detail = answer as Partial<FindingDetail> | null;
    if (detail?.revision !== undefined && detail.id === this.finding()?.id) {
      this.loaded.set(detail as FindingDetail);
    } else {
      this.loaded.reload();
    }
  }
}
