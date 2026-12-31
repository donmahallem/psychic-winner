import { NewFindingText, newFinding, newRelations } from './new-finding';

const text = (change: Partial<NewFindingText> = {}): NewFindingText => ({
  title: ' A fault ',
  severity: 'high',
  tags: 'Bug, perf',
  files: '',
  problem: '',
  cause: '',
  plan: '',
  verification: '',
  scope_notes: '',
  extra_md: '',
  advice: '',
  crates: '',
  source: '',
  baseline_commit: '',
  issue: '',
  fixes: '',
  waits_for: '',
  found_during: '',
  depends_on: '',
  impact: null,
  confidence: null,
  effort: null,
  conflict_risk: null,
  maintainer_signal: null,
  ...change,
});

describe('a new finding', () => {
  it('leaves out what was not filled in', () => {
    expect(newFinding(text())).toEqual({
      title: 'A fault',
      severity: 'high',
      source: 'manual',
      tags: ['bug', 'perf'],
      crates: [],
      files: [],
    });
  });

  it('sends what was', () => {
    const out = newFinding(
      text({
        files: 'crates/x/src/a.rs:4-9',
        problem: 'It hangs',
        issue: '#7',
        fixes: '2407, 2500',
        waits_for: '2500',
        maintainer_signal: 0,
      }),
    );
    expect(out.files).toEqual([{ file_path: 'crates/x/src/a.rs', start_line: 4, end_line: 9 }]);
    expect(out.problem).toBe('It hangs');
    expect(out.issue_number).toBe(7);
    expect(out.prs).toEqual({ 2407: 'fixes', 2500: 'waits_for' });
    expect(out.maintainer_signal).toBe(0);
    expect(out).not.toHaveProperty('impact');
  });

  it('is related once it has a number', () => {
    const relations = newRelations(text({ found_during: 'F13', depends_on: '14' }));
    expect(relations.map(({ from, to, kind }) => [from, to, kind])).toEqual([
      ['new', 13, 'found_during'],
      ['new', 14, 'depends_on'],
    ]);
  });
});
