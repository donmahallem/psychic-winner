import { findingNumber } from '../../../core/ids';
import {
  FINDING_STATUSES,
  Freshness,
  PullOfFinding,
  RelationOfFinding,
} from '../../../core/models';
import {
  changedFields,
  changedRating,
  commitToLand,
  fileState,
  freshnessWords,
  givenRating,
  heatBasis,
  heatParts,
  landCommand,
  linesOf,
  names,
  numbers,
  overwritten,
  parsePlace,
  parsePlaces,
  ratingWords,
  refOf,
  relationGroups,
  statePatch,
  stateQuestion,
  textsOf,
} from './finding-model';
import { sampleFinding } from './finding-sample';

const pull = (change: Partial<PullOfFinding>): PullOfFinding => ({
  number: 2407,
  role: 'fixes',
  note: '',
  title: '',
  state: 'OPEN',
  ci: '',
  unresolved: 0,
  landed_commit: '',
  landed: false,
  url: '',
  ...change,
});

describe('what somebody types', () => {
  it('hands old names of findings on as they are', () => {
    expect(refOf('F119')).toBe('119');
    expect(refOf('bugs-0013')).toBe('bugs-0013');
  });

  it('says which of several numbers is none', () => {
    expect(numbers('F12, 15, x, 12', findingNumber)).toEqual({ numbers: [12, 15], wrong: ['x'] });
    expect(names(' bug, ,perf,bug')).toEqual(['bug', 'perf']);
  });

  it('reads a place in the code', () => {
    const path = 'crates/x/src/a.rs';
    expect(parsePlace(path).place).toEqual({ file_path: path, start_line: null, end_line: null });
    expect(parsePlace(`${path}:42`).place).toEqual({
      file_path: path,
      start_line: 42,
      end_line: 42,
    });
    expect(parsePlace('crates\\x\\src\\a.rs:42-60').place).toEqual({
      file_path: path,
      start_line: 42,
      end_line: 60,
    });
  });

  it('says what it cannot read and does not leave it out', () => {
    for (const wrong of ['', 'E:/scx/a.rs:4', 'a.rs:10-20,30', '/a.rs', 'a.rs:0', 'a.rs:9-3']) {
      expect(parsePlace(wrong).error, wrong).toBeTruthy();
    }
    expect(parsePlaces('a.rs:1\n\nb.rs:x').error).toMatch(/^Line 3: /);
    expect(parsePlaces('a.rs:1\n\nb.rs').places.map((p) => p.file_path)).toEqual(['a.rs', 'b.rs']);
  });

  it('writes the lines of a place', () => {
    expect(linesOf({ file_path: 'a', start_line: null, end_line: null })).toBe('');
    expect(linesOf({ file_path: 'a', start_line: 4, end_line: 4 })).toBe('4');
    expect(linesOf({ file_path: 'a', start_line: 4, end_line: 9 })).toBe('4-9');
  });
});

describe('saving a part', () => {
  const base = sampleFinding({ tags: ['bug', 'perf'] });

  it('sends only what was changed', () => {
    expect(changedFields(base, { plan: 'New', cause: base.cause, tags: ['perf', 'bug'] })).toEqual({
      plan: 'New',
    });
    expect(changedFields(base, { issue_number: null })).toEqual({});
  });

  it('finds what would be overwritten', () => {
    const now = { ...base, plan: 'Theirs', cause: 'Theirs' };
    expect(overwritten(base, now, { plan: 'Mine' })).toEqual(['plan']);
    expect(overwritten(base, now, { plan: 'Theirs' })).toEqual([]);
    expect(overwritten(base, now, { problem: 'Mine' })).toEqual([]);
  });
});

describe('changing the state', () => {
  it('asks what the tracker needs to know', () => {
    const open = sampleFinding();
    const asked = FINDING_STATUSES.map((to) => {
      const question = stateQuestion(open, to);
      return question ? `${to}: ${question.field}${question.required ? ' required' : ''}` : to;
    });
    expect(asked).toEqual([
      'open',
      'in_review',
      'partial: remaining required',
      'blocked: status_reason required',
      'done: status_reason required',
      'wontfix: status_reason required',
    ]);
  });

  it('needs no reason for done when a commit is on main', () => {
    expect(stateQuestion(sampleFinding({ landed_commit: 'cafe8b1dce' }), 'done')?.required).toBe(
      false,
    );
  });

  it('sends the answer in its field', () => {
    const finding = sampleFinding({ remaining: 'two copies' });
    expect(statePatch(finding, 'wontfix', 'no fault')).toEqual({
      status: 'wontfix',
      status_reason: 'no fault',
    });
    expect(statePatch(finding, 'open', null)).toEqual({ status: 'open' });
    expect(statePatch(finding, 'done', 'covered')).toEqual({
      status: 'done',
      status_reason: 'covered',
      remaining: '',
    });
  });

  it('begins the landing with the commit of the pull request that fixes it', () => {
    const prs = [
      pull({ role: 'related', landed_commit: 'aaaaaaa' }),
      pull({ landed_commit: 'bbbbbbb' }),
    ];
    expect(commitToLand(sampleFinding({ prs }))).toBe('bbbbbbb');
    expect(commitToLand(sampleFinding())).toBe('');
  });

  it('gives the command for the same landing', () => {
    expect(landCommand(119, ' CAFE8B1 ', '')).toBe('python cli.py land 119 cafe8b1');
    expect(landCommand(119, 'main', '')).toBe('python cli.py land 119 COMMIT');
    expect(landCommand(119, 'cafe8b1', "the other's\n$(copy)")).toBe(
      "python cli.py land 119 cafe8b1 --left 'the other´s $(copy)'",
    );
  });
});

describe('what is shown', () => {
  it('keeps a place for the main texts and offers the others', () => {
    const finding = sampleFinding({ remaining: 'two copies' });
    expect(textsOf(finding, new Set(['extra_md']))).toEqual({
      shown: ['remaining', 'problem', 'cause', 'plan', 'verification', 'extra_md'],
      more: ['status_reason', 'scope_notes'],
    });
  });

  it('says of each file what the tracker knows of it', () => {
    const [file] = sampleFinding().files;
    const words = (freshness: Freshness) => fileState({ ...file, freshness }).words;
    expect(words('fresh')).toBe('as it was');
    expect(words('changed')).toBe('changed or gone since the check');
    expect(words('unknown')).toBe('could not be compared');
  });

  it('says above the files how many changed and how many it could not compare', () => {
    const [file] = sampleFinding().files;
    const words = (...states: Freshness[]) =>
      freshnessWords(sampleFinding({ files: states.map((freshness) => ({ ...file, freshness })) }));
    expect(words()).toBe('It names no file.');
    expect(words('fresh')).toBe('The file is as it was at the last check (cafe8b1dce).');
    expect(words('fresh', 'fresh')).toContain('The files are as they were');
    expect(words('changed')).toBe('The file changed or is gone since the last check (cafe8b1dce).');
    expect(words('changed', 'changed', 'unknown')).toBe(
      '2 of 3 places are in files that changed or are gone since the last check (cafe8b1dce). ' +
        '1 of 3 places could not be compared: nothing was noted at the last check, or the file was gone by then.',
    );
  });

  it('puts relations under the words for them', () => {
    const relation = (
      id: number,
      kind: RelationOfFinding['kind'],
      direction: RelationOfFinding['direction'],
    ): RelationOfFinding => ({
      id,
      kind,
      direction,
      from_id: 1,
      to_id: 2,
      reason: '',
      other_id: id,
      other_title: '',
      other_status: 'open',
    });
    const groups = relationGroups([
      relation(1, 'overlaps', 'incoming'),
      relation(2, 'overlaps', 'outgoing'),
      relation(3, 'depends_on', 'incoming'),
    ]);
    expect(groups.map((g) => [g.words, g.relations.map((r) => r.id)])).toEqual([
      ['Is needed by', [3]],
      ['Overlaps with', [2, 1]],
    ]);
  });
});

describe('the ranking', () => {
  const { heat, rank_given: none } = sampleFinding();
  const some = { ...none, effort: true, conflict_risk: true };
  const all = {
    impact: true,
    confidence: true,
    effort: true,
    conflict_risk: true,
    maintainer_signal: true,
  };

  it('adds up to the heat', () => {
    const points = heatParts(heat, none).reduce((sum, part) => sum + part.points, 0);
    expect(points).toBe(3 * 6 + 3 * 4 + 3 * 4 + 4 * 3);
    const waiting = heatParts({ ...heat, blocked: true, unblocks_count: 9 }, none);
    expect(waiting.slice(-2).map((part) => part.points)).toEqual([12, -25]);
  });

  it('does not show a value that nobody gave', () => {
    expect(heatParts(heat, some).map((part) => part.value)).toEqual([
      'not given',
      'not given',
      '3 of 5',
      '2 of 5',
      'not given',
    ]);
    expect(ratingWords(sampleFinding({ rank_given: some }))).toBe('effort 3, conflict risk 2');
    expect(ratingWords(sampleFinding())).toBe('');
  });

  it('says what the heat rests on where nobody gave a value', () => {
    expect(heatBasis(none)).toBe('Nobody rated it: this rests on the severity alone.');
    expect(heatBasis(some)).toContain('for the impact the severity');
    expect(heatBasis({ ...some, impact: true })).toBe(
      'Where no value was given, a usual one counts.',
    );
    expect(heatBasis(all)).toBe('');
  });

  it('sends only the values that were changed, also one that is as the usual one', () => {
    const base = givenRating(sampleFinding({ rank_given: some }));
    expect(base).toEqual({
      impact: null,
      confidence: null,
      effort: 3,
      conflict_risk: 2,
      maintainer_signal: null,
    });
    expect(changedRating(base, { ...base, impact: 3, effort: 1 })).toEqual({
      impact: 3,
      effort: 1,
    });
    expect(changedRating(base, base)).toEqual({});
  });
});
