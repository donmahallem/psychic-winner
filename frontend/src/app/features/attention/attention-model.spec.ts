import { AttentionKind, AttentionRow, Pull } from '../../core/models';
import { commandOf, commitOf, excerpt, groupsOf, itemsOf, sentenceOf } from './attention-model';

const COMMIT = 'ea04dffbf4098c6c3d5120d498f8e00e39a3b930';

function row(change: Partial<AttentionRow> = {}): AttentionRow {
  return {
    kind: 'review',
    rank: 1,
    what: '1 open review thread(s)',
    detail: '',
    finding_id: 7,
    legacy_id: null,
    title: 'A finding',
    status: 'in_review',
    pr_number: 2587,
    ...change,
  };
}

const LANDED = row({ kind: 'landed', what: 'its fix is on main', detail: COMMIT });

const PULL: Pull = {
  number: 2587,
  title: 'Blend: arcs of a slot',
  author: 'someone',
  state: 'OPEN',
  ci: 'fail',
  unresolved: 1,
  maintainer_note: '',
  maintainer_at: null,
  landed_commit: '',
  changed_files: 2,
  synced_at: '2026-12-30T10:00:00',
};

describe('what needs attention', () => {
  it('has a group for every kind of the tracker', () => {
    const kinds: AttentionKind[] = [
      'ci',
      'review',
      'landed',
      'closed',
      'can_start',
      'waits_for_closed',
      'maintainer_wrote',
      'no_pr',
      'claim_ran_out',
    ];
    const items = itemsOf(
      kinds.map((kind) => row({ kind, what: kind })),
      [],
    );
    expect(groupsOf(items).map((group) => group.task)).toEqual(kinds);
  });

  it('goes by the kind, whatever the text says', () => {
    const [item] = itemsOf([row({ kind: 'ci', what: 'the build is red' })], []);
    expect(item.task).toBe('ci');
    expect(item.sentence).toContain('CI failed.');
  });

  it('puts the most pressing group first', () => {
    const items = itemsOf(
      [
        row({ kind: 'claim_ran_out', rank: 4, what: 'the claim of a ran out', pr_number: null }),
        row({ kind: 'landed', rank: 1, what: 'its fix is on main', pr_number: 9 }),
        row(),
        row({ kind: 'ci', rank: 0, what: 'CI failed' }),
      ],
      [],
    );
    expect(groupsOf(items).map((group) => group.task)).toEqual([
      'ci',
      'review',
      'landed',
      'claim_ran_out',
    ]);
  });

  it('makes one item of a pull request with several findings', () => {
    const items = itemsOf([row(), row({ finding_id: 171 })], [PULL]);
    expect(items).toHaveLength(1);
    expect(items[0].findings.map((finding) => finding.number)).toEqual([7, 171]);
    expect(items[0].pull?.title).toBe('Blend: arcs of a slot');
    expect(items[0].sentence).toBe('One review thread is open: answer it.');
  });

  it('counts as the tracker does: the pull request or the finding, with what is said', () => {
    const claim = { kind: 'claim_ran_out', pr_number: null } as const;
    const items = itemsOf(
      [
        row(),
        row({ finding_id: 8 }), // the same thing
        row({ kind: 'ci', what: 'CI failed' }),
        row({ ...claim, what: 'the claim of a ran out' }),
        row({ ...claim, what: 'the claim of a ran out', finding_id: 8 }),
      ],
      [],
    );
    expect(items).toHaveLength(4);
  });

  it('names the number alone if nothing else is known of the pull request', () => {
    const [item] = itemsOf([row()], []);
    expect(item.number).toBe(2587);
    expect(item.pull).toBeNull();
  });

  it('keeps when it was marked as seen', () => {
    const at = '2026-12-31T10:00:00';
    const items = itemsOf([row({ seen_at: at }), row({ pr_number: 9, seen_at: null })], []);
    expect(items.map((item) => item.seenAt)).toEqual([at, null]);
  });

  it('gives the command that lands a finding, with the commit if there is one', () => {
    expect(commandOf(LANDED)).toBe('python cli.py land F7 ea04dffbf4');
    expect(commandOf({ ...LANDED, detail: '' })).toBe('python cli.py land F7 COMMIT');
    expect(commandOf(row())).toBe('');
    // The commit stands in the sentence and is nobody's words
    const [item] = itemsOf([LANDED], []);
    expect(item.quote).toBe('');
    expect(item.sentence).toContain('on main as ea04dffbf4');
  });

  it('says whose claim ran out', () => {
    const claim = row({ kind: 'claim_ran_out', what: 'the claim of agent-7 ran out' });
    expect(sentenceOf(claim)).toContain('The claim of agent-7 ran out.');
    expect(sentenceOf({ ...claim, what: 'reworded' })).toContain('The claim ran out.');
  });

  it('keeps what a maintainer wrote', () => {
    const wrote = { kind: 'maintainer_wrote', what: 'a maintainer wrote' } as const;
    const [item] = itemsOf([row({ ...wrote, detail: ' Please <b>split</b> ' })], []);
    expect(item.quote).toBe('Please <b>split</b>');
  });

  it('shows a kind it does not know in the words of the tracker', () => {
    const kind = 'something_new' as AttentionKind;
    const [group] = groupsOf(itemsOf([row({ kind, what: 'something new', detail: 'more' })], []));
    expect(group.task).toBe('other');
    expect(group.items[0]).toMatchObject({ sentence: 'Something new', quote: 'more' });
  });

  it('takes only a hash for a commit', () => {
    expect(commitOf(COMMIT)).toBe('ea04dffbf4');
    expect(commitOf('Thanks, landed')).toBe('');
  });

  it('cuts a long text between two words', () => {
    expect(excerpt('short')).toBe('short');
    const cut = excerpt('word '.repeat(200));
    expect(cut.length).toBeLessThan(330);
    expect(cut.endsWith('word …')).toBe(true);
  });
});
