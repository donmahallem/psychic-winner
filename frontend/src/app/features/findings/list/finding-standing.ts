import { Component, input } from '@angular/core';
import { PullLink } from '../../../shared/pull-link';
import { Ref } from '../../../shared/ref';
import { StateTag } from '../../../shared/state-tag';
import { When } from '../../../shared/when';
import { Row } from './finding-row';

/** How a finding stands: its state, what it waits for, and who works on it. */
@Component({
  selector: 'app-finding-standing',
  imports: [PullLink, Ref, StateTag, When],
  template: `
    <app-state-tag [state]="row().state">{{ row().stateWords }}</app-state-tag>
    @if (row().waitsFor.length || row().waitsForPulls.length) {
      <span class="line">
        waits for
        @for (id of row().waitsFor; track id) {
          <app-ref [id]="id" />
        }
        @for (number of row().waitsForPulls; track number) {
          <app-pull-link [number]="number" />
        }
      </span>
    }
    @if (row().claimedBy) {
      <span class="line">
        claimed by {{ row().claimedBy }} <app-when [time]="row().claimedAt" />
      </span>
    }
  `,
  styles: `
    @use 'styles/tokens';

    :host {
      align-items: baseline;
      display: flex;
      flex-wrap: wrap;
      gap: 0.15rem 0.6rem;
    }
    .line {
      @include tokens.quiet;
      overflow-wrap: anywhere;
    }
  `,
})
export class FindingStanding {
  readonly row = input.required<Row>();
}
