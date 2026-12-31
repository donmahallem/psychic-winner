import { Component, computed, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { FindingLine } from '../../shared/finding-line';
import { MapLink } from '../../shared/map-link';
import { Markdown } from '../../shared/markdown';
import { Ref } from '../../shared/ref';
import { When } from '../../shared/when';
import {
  Lead,
  Meeting,
  canDismiss,
  canFold,
  canPromote,
  filePlaces,
  filesAreOnMap,
  isSlowTest,
} from './leads-model';

/** All of one lead: its text, its files, the findings it meets, and what can be done with it. */
@Component({
  selector: 'app-lead-detail',
  imports: [MatButtonModule, FindingLine, MapLink, Markdown, Ref, When],
  templateUrl: './lead-detail.html',
  styleUrl: './lead-detail.scss',
})
export class LeadDetail {
  readonly lead = input.required<Lead>();
  /** Unfinished findings about the same lines. */
  readonly meetings = input<readonly Meeting[]>([]);
  readonly busy = input(false);

  readonly promote = output<void>();
  readonly fold = output<void>();
  readonly foldInto = output<Meeting>();
  readonly expectSlow = output<void>();
  readonly dismiss = output<void>();

  protected readonly files = computed(() => filePlaces(this.lead().files));
  protected readonly onMap = computed(() => filesAreOnMap(this.lead()));
  protected readonly can = computed(() => {
    const lead = this.lead();
    return {
      promote: canPromote(lead),
      fold: canFold(lead),
      dismiss: canDismiss(lead),
      slow: isSlowTest(lead),
    };
  });
  protected readonly ledTo = computed(() => {
    const { status } = this.lead();
    if (status === 'promoted') return 'Promoted to';
    return status === 'folded' ? 'Folded into' : 'Led to';
  });
}
