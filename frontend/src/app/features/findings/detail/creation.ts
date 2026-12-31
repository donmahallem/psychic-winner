import { signal } from '@angular/core';
import { Observable, firstValueFrom } from 'rxjs';
import { RelationKind } from '../../../core/models';
import { FindingDetail, NewFinding } from './finding-types';

/** A relation of a finding that has no number yet: `new` stands for it. */
export interface PlannedRelation {
  from: number | 'new';
  to: number | 'new';
  kind: RelationKind;
  reason: string;
}

type Send = (method: 'POST', path: string, body: unknown) => Observable<unknown>;

/**
 * Creates a finding and then its relations, which are requests of their own. When one of those
 * fails, the finding is there already: running it again goes on where it stopped, and does not
 * create the finding a second time.
 */
export class Creation {
  readonly created = signal<FindingDetail | null>(null);
  private left: PlannedRelation[] = [];

  constructor(private readonly send: Send) {}

  async run(finding: NewFinding, relations: readonly PlannedRelation[]): Promise<FindingDetail> {
    let created = this.created();
    if (!created) {
      created = (await firstValueFrom(this.send('POST', 'findings', finding))) as FindingDetail;
      this.left = [...relations];
      this.created.set(created);
    }
    while (this.left.length) {
      const { from, to, kind, reason } = this.left[0];
      await firstValueFrom(
        this.send('POST', 'relations', {
          from_id: from === 'new' ? created.id : from,
          to_id: to === 'new' ? created.id : to,
          kind,
          reason,
        }),
      );
      this.left.shift();
    }
    return created;
  }
}

/** The relations of a piece that is taken out of a finding: it is needed there, and came from it. */
export function partOutRelations(parent: number, reason: string): PlannedRelation[] {
  const why = reason.trim() || `Parted out of F${parent}`;
  return [
    { from: parent, to: 'new', kind: 'depends_on', reason: why },
    { from: 'new', to: parent, kind: 'found_during', reason: why },
  ];
}
