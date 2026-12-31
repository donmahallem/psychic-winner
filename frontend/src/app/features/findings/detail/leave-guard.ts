import { inject } from '@angular/core';
import { CanDeactivateFn } from '@angular/router';
import { Ask } from '../../../shared/ask';

/** A page that knows whether something was typed on it and not saved. */
export interface PageWithText {
  hasUnsavedText(): boolean;
}

/** Asks before text that was not saved is lost. For `canDeactivate` of a route. */
export const leaveGuard: CanDeactivateFn<PageWithText> = (page) =>
  !page.hasUnsavedText() ||
  inject(Ask).confirm({
    title: 'Leave without saving?',
    text: 'What you typed on this page is not saved yet. It is lost when you leave.',
    yes: 'Leave without saving',
    danger: true,
  });
