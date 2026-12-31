import { Component, computed, inject, input, output, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatRadioModule } from '@angular/material/radio';
import { Api } from '../../core/api';
import { Notify } from '../../core/errors';
import { edgePhrase } from '../../core/look';
import { FindingNode, GraphNode, RELATION_KINDS, Relation, RelationKind } from '../../core/models';
import { FindingLine } from '../../shared/finding-line';
import { Jump } from '../../shared/jump';
import { Draft, NOTE_LENGTH, already, meaning, missing, sentence, toSend } from './relations-model';

type Side = 'from' | 'to';

/** Adds a relation: two findings, what the one is to the other, and why. */
@Component({
  selector: 'app-relation-form',
  imports: [
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatRadioModule,
    FindingLine,
    Jump,
  ],
  templateUrl: './relation-form.html',
  styleUrl: './relation-form.scss',
})
export class RelationForm {
  /** The relations there are, to tell when this one is among them. */
  readonly relations = input.required<readonly Relation[]>();
  readonly saved = output<void>();
  readonly closed = output<void>();

  private readonly api = inject(Api);
  private readonly notify = inject(Notify);

  protected readonly noteLength = NOTE_LENGTH;
  protected readonly sides: readonly { side: Side; label: string }[] = [
    { side: 'from', label: 'First finding' },
    { side: 'to', label: 'Second finding' },
  ];

  protected readonly picked = signal<Record<Side, FindingNode | null>>({ from: null, to: null });
  protected readonly kind = signal<RelationKind>('depends_on');
  protected readonly note = signal('');
  protected readonly busy = signal(false);

  private readonly draft = computed<Draft>(() => ({
    from: this.picked().from?.number ?? null,
    to: this.picked().to?.number ?? null,
    kind: this.kind(),
    note: this.note(),
  }));
  protected readonly missing = computed(() => missing(this.draft()));
  protected readonly there = computed(() => already(this.relations(), this.draft()));
  protected readonly choices = computed(() => {
    const { from, to } = this.draft();
    return RELATION_KINDS.map((kind) => ({
      kind,
      phrase: edgePhrase(kind, 'out'),
      meaning: meaning(kind, from, to),
    }));
  });

  /** The field finds findings only; its type says any node. */
  protected take(side: Side, node: GraphNode): void {
    if (node.type === 'finding') this.picked.update((had) => ({ ...had, [side]: node }));
  }

  protected swap(): void {
    this.picked.update(({ from, to }) => ({ from: to, to: from }));
  }

  protected send(): void {
    const body = toSend(this.draft());
    if (!body || this.busy()) return;
    const words = sentence(body.from_id, body.kind, body.to_id);
    this.busy.set(true);
    this.api.send<{ id: number; updated?: boolean }>('POST', 'relations', body).subscribe({
      next: (answer) => {
        this.busy.set(false);
        this.notify.done(
          answer.updated ? `Changed the note: ${words}` : `Added the relation: ${words}`,
        );
        this.saved.emit();
      },
      error: (error: unknown) => {
        this.busy.set(false);
        this.notify.failed('The relation was not added', error);
      },
    });
  }
}
