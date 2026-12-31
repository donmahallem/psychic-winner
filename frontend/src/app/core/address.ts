import { inject } from '@angular/core';
import { Router } from '@angular/router';

/** Query parameters to change in the address; `null` takes one out. */
export type AddressChange = Record<string, string | number | null>;

/**
 * Writes the state of a page into the address. Call it where `inject` works:
 * `private readonly go = injectAddress();`, then `this.go({ q: text || null, page: null })`.
 *
 * How a list is narrowed or sorted takes the place of the entry in the history, so that the back
 * button leaves the page and does not undo filters one by one. What is opened or gone to, such as
 * a node, a row or another page of the list, is a `step` that the back button takes back.
 */
export function injectAddress(): (change: AddressChange, how?: 'replace' | 'step') => void {
  const router = inject(Router);
  return (change, how = 'replace') =>
    void router.navigate([], {
      queryParams: change,
      queryParamsHandling: 'merge',
      replaceUrl: how === 'replace',
    });
}
