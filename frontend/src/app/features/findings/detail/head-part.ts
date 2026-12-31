import { Clipboard } from '@angular/cdk/clipboard';
import { Component, computed, inject, input } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { RouterLink } from '@angular/router';
import { Notify } from '../../../core/errors';
import { findingState, findingWords } from '../../../core/look';
import { FINDING_STATUSES, FindingStatus, isFinished } from '../../../core/models';
import { Ask } from '../../../shared/ask';
import { CommandLine } from '../../../shared/command-line';
import { Glyph } from '../../../shared/glyph';
import { StateTag } from '../../../shared/state-tag';
import { When } from '../../../shared/when';
import { EditState } from './edit-state';
import {
  ME,
  STATE_ACTION,
  commitOf,
  commitToLand,
  landCommand,
  statePatch,
  stateQuestion,
} from './finding-model';
import { FindingStore } from './finding-store';
import { FindingDetail } from './finding-types';
import { errorText, filled, rule } from './form-errors';
import { watchUnsaved } from './unsaved';

/** What the finding is and in which state, and the actions on it as a whole. */
@Component({
  selector: 'app-head-part',
  imports: [
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatMenuModule,
    MatTooltipModule,
    ReactiveFormsModule,
    RouterLink,
    CommandLine,
    Glyph,
    StateTag,
    When,
  ],
  templateUrl: './head-part.html',
  styleUrls: ['./part.scss', './head-part.scss'],
})
export class HeadPart {
  readonly finding = input.required<FindingDetail>();

  private readonly store = inject(FindingStore);
  private readonly ask = inject(Ask);
  private readonly notify = inject(Notify);
  private readonly clipboard = inject(Clipboard);
  private readonly build = inject(NonNullableFormBuilder);

  protected readonly errorText = errorText;
  protected readonly action = STATE_ACTION;
  protected readonly state = computed(() => findingState(this.finding().status));
  protected readonly stateWords = computed(() => findingWords(this.finding().status));
  protected readonly waits = computed(
    () => this.finding().heat.blocked && this.finding().status !== 'blocked',
  );
  protected readonly others = computed(() =>
    FINDING_STATUSES.filter((status) => status !== this.finding().status),
  );
  /** A finished finding cannot be claimed: the tracker refuses it. */
  protected readonly claimable = computed(() => !isFinished(this.finding().status));
  protected readonly mine = computed(() => this.finding().claimed_by === ME);

  protected readonly naming = new EditState('title');
  protected readonly titleForm = this.build.group({
    title: ['', [filled, Validators.maxLength(255)]],
    advice: ['', Validators.maxLength(255)],
  });
  private base: FindingDetail | null = null;

  protected readonly landing = new EditState('land');
  protected readonly landForm = this.build.group({
    commit: [
      '',
      [
        filled,
        rule((text) => (commitOf(text) ? '' : 'A commit is 7 to 40 of the signs 0-9 and a-f')),
      ],
    ],
    remaining: '',
  });
  private readonly landText = toSignal(this.landForm.valueChanges, {
    initialValue: this.landForm.value,
  });
  protected readonly landCommand = computed(() => {
    const { commit = '', remaining = '' } = this.landText();
    return landCommand(this.finding().id, commit, remaining);
  });

  /** Answers that did not get through. The dialog is gone by then, so the next one has them. */
  private readonly unsent = new Map<string, string>();

  constructor() {
    watchUnsaved(
      () =>
        (this.naming.open() && this.titleForm.dirty) ||
        (this.landing.open() && this.landForm.dirty),
    );
  }

  protected copyNumber(): void {
    const name = `F${this.finding().id}`;
    if (this.clipboard.copy(name)) this.notify.done(`Copied ${name}`);
  }

  protected startNaming(): void {
    const { title, advice } = (this.base = this.finding());
    this.titleForm.reset({ title, advice });
    this.naming.start();
  }

  protected async saveNaming(): Promise<void> {
    const base = this.base;
    if (!base) return;
    if (this.titleForm.invalid) {
      this.titleForm.markAllAsTouched();
      this.naming.focusWrong();
      return;
    }
    const { title, advice } = this.titleForm.getRawValue();
    await this.naming.run(() =>
      this.store.save(
        base,
        { title: title.trim(), advice: advice.trim() },
        {
          done: 'Saved the changes to the title and advice',
          failed: 'Could not save the title and advice',
        },
      ),
    );
  }

  protected async setState(to: FindingStatus): Promise<void> {
    const finding = this.finding();
    const question = stateQuestion(finding, to);
    let answer: string | null = null;
    if (question) {
      answer = await this.ask.text({
        title: question.title,
        text: question.text,
        label: question.label,
        value: this.unsent.get(to) ?? question.value,
        required: question.required,
        yes: STATE_ACTION[to].button,
      });
    }
    if (!question || answer !== null) {
      const saved = await this.store.save(finding, statePatch(finding, to, answer), {
        done: STATE_ACTION[to].done(finding.id),
        failed: `Could not set F${finding.id} to ${findingWords(to)}`,
      });
      if (saved) this.unsent.delete(to);
      else if (answer) this.unsent.set(to, answer);
    }
    this.naming.focus('[data-state-menu]');
  }

  protected async claim(): Promise<void> {
    const { id } = this.finding();
    const by = await this.ask.text({
      title: `Claim F${id}`,
      text: 'Others then leave it alone for 8 hours, or until it is released.',
      label: 'Claim it as',
      value: this.unsent.get('claim') ?? ME,
      required: true,
      yes: 'Claim it',
    });
    if (by !== null) await this.claimAs(by);
    this.naming.focus('[data-claim]');
  }

  protected async claimAs(by: string): Promise<void> {
    const { id } = this.finding();
    const claimed = await this.store.write({
      method: 'POST',
      path: `findings/${id}/claim`,
      body: { by },
      done: `Claimed F${id} as ${by}`,
      failed: `Could not claim F${id}`,
      keepsTree: true,
    });
    if (claimed) this.unsent.delete('claim');
    else this.unsent.set('claim', by);
  }

  protected async release(): Promise<void> {
    const { id, claimed_by } = this.finding();
    const free =
      this.mine() ||
      (await this.ask.confirm({
        title: `Release the claim of ${claimed_by}?`,
        text: `${claimed_by} may still be working on F${id}. Released, anybody can claim it.`,
        yes: 'Release it',
        danger: true,
      }));
    if (free) {
      await this.store.write({
        method: 'POST',
        // Only somebody else's claim needs force, and that was asked about
        path: `findings/${id}/release${this.mine() ? '' : '?force=true'}`,
        body: { by: ME },
        done: `Released F${id}`,
        failed: `Could not release F${id}`,
        keepsTree: true,
      });
    }
    this.naming.focus('[data-claim]');
  }

  protected startLanding(): void {
    const finding = this.finding();
    this.landForm.reset({ commit: commitToLand(finding), remaining: finding.remaining });
    this.landing.start();
  }

  protected async land(): Promise<void> {
    if (this.landForm.invalid) {
      this.landForm.markAllAsTouched();
      this.landing.focusWrong();
      return;
    }
    const { commit, remaining } = this.landForm.getRawValue();
    const { id } = this.finding();
    await this.landing.run(() =>
      this.store.write({
        method: 'POST',
        path: `findings/${id}/land`,
        body: { commit: commit.trim().toLowerCase(), remaining: remaining.trim() },
        done: `Landed F${id}, ${remaining.trim() ? 'partly done' : 'done'}`,
        failed: `Could not land F${id}`,
      }),
    );
  }
}
