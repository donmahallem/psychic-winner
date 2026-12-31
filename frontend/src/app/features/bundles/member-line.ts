import { Component, input } from '@angular/core';
import { FindingLine } from '../../shared/finding-line';
import { PullLink } from '../../shared/pull-link';
import { Member } from './bundles-model';

/** A finding of a bundle: which it is, and how pressing. */
@Component({
  selector: 'app-member-line',
  imports: [FindingLine, PullLink],
  template: `
    @let m = member();
    <app-finding-line [number]="m.number" [status]="m.status" [title]="m.title" />
    <p>
      <span>heat {{ m.heat.toFixed(0) }}</span>
      <span>severity {{ m.severity }}</span>
      <span>{{ m.files }} {{ m.files === 1 ? 'file' : 'files' }}</span>
      @if (m.tags.length) {
        <span>{{ m.tags.join(', ') }}</span>
      }
      @if (m.pr; as pr) {
        <span>pull request <app-pull-link [number]="pr" map /></span>
      }
    </p>
  `,
  styles: `
    @use 'styles/tokens';

    :host {
      display: block;
    }
    p {
      @include tokens.quiet;
      align-items: baseline;
      display: flex;
      flex-wrap: wrap;
      gap: 0.1rem 0.9rem;
      margin: 0.1rem 0 0;
    }
  `,
})
export class MemberLine {
  readonly member = input.required<Member>();
}
