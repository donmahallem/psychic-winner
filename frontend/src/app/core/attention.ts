import { httpResource } from '@angular/common/http';
import { Service, computed, signal } from '@angular/core';

/** "1 thing to do", "63 things to do": with a digit, as the count lines of the lists. */
export function thingsToDo(count: number): string {
  return count === 1 ? '1 thing to do' : `${count} things to do`;
}

/** The number of things to do, for the frame of the app. The tracker counts them. */
@Service()
export class AttentionCount {
  private readonly watched = signal(false);
  private readonly answer = httpResource<{ count: number }>(() =>
    this.watched() ? '/api/attention/count' : undefined,
  );

  /** `null` while it is not known, also when the tracker did not answer. */
  readonly count = computed(() => (this.answer.hasValue() ? this.answer.value().count : null));

  /** Begins to ask the tracker. Only the frame does this, so that no page asks for it by itself. */
  watch(): void {
    this.watched.set(true);
  }

  /** Counts again: call it after a change to what needs attention. */
  reload(): void {
    this.answer.reload();
  }
}
