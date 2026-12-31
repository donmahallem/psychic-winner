import { tell } from './history';

const told = (
  event_type: string,
  summary: string,
  rest: { author?: string; detail?: string } = {},
) => tell({ event_type, summary, author: '', detail: '', ...rest });
const text = (event_type: string, summary: string): string => told(event_type, summary).text;

describe('the history', () => {
  it('says who claimed it', () => {
    expect(told('claim', 'Claimed', { author: 'fable-ui' })).toEqual({
      text: 'fable-ui claimed it',
      more: '',
    });
    expect(told('claim', 'Released', { author: 'web' }).text).toBe('web released it');
    expect(text('claim', 'Claimed')).toBe('Somebody claimed it');
  });

  it('tells a change in the words of the page', () => {
    expect(text('created', 'Created (open, medium)')).toBe(
      'Created as open, with the severity medium',
    );
    expect(text('updated', 'status: open -> in_review')).toBe(
      'State changed from open to in review',
    );
    expect(text('updated', 'status: open -> blocked, status_reason, plan')).toBe(
      'State changed from open to blocked. Reason for the state and plan changed',
    );
    expect(text('updated', 'severity: medium -> high, issue_number: None -> 12')).toBe(
      'Severity changed from medium to high. Issue #12 was named',
    );
    expect(text('updated', 'issue_number: 12 -> None')).toBe('Issue #12 was taken away');
    expect(text('updated', 'PR #2407: fixes, parent_id')).toBe(
      'Linked #2407, which fixes it. Bundle changed',
    );
    expect(text('updated', 'title, tags, maintainer_signal')).toBe(
      'Title, tags and maintainer signal changed',
    );
  });

  it('tells what happened with pull requests and commits', () => {
    expect(text('pr', 'PR #2407: waits_for')).toBe('Linked #2407, which it waits for');
    expect(text('pr', 'PR #2407: related')).toBe('Linked #2407, which is related');
    expect(text('pr', 'PR #2407 removed')).toBe('Unlinked #2407');
    expect(text('landed', 'On main as ea04dffbf4, done')).toBe('Landed on main as ea04dffbf4');
    expect(told('landed', 'On main as ea04dffbf4, partial', { detail: 'two copies' })).toEqual({
      text: 'A part of it landed on main as ea04dffbf4',
      more: 'Left: two copies',
    });
    expect(text('verified', `Checked against ${'ab12'.repeat(10)} (3 locations)`)).toBe(
      'Checked against the code at ab12ab12ab',
    );
  });

  it('keeps the reason of a ranking and of a relation', () => {
    expect(told('ranked', 'impact=5, effort=1 (Checked (against the code); small)')).toEqual({
      text: 'Rated impact 5 and effort 1',
      more: 'Checked (against the code); small',
    });
    expect(text('ranked', 'conflict_risk=1')).toBe('Rated conflict risk 1');
    expect(told('ranked', 'Only a reason')).toEqual({
      text: 'The reason for the ranking was given',
      more: 'Only a reason',
    });
    expect(told('ranked', `impact=5 (${'x'.repeat(245)}`).more).toBe(`${'x'.repeat(245)}…`);
    expect(told('relation', 'depends_on -> #13 (It lands first)')).toEqual({
      text: 'Relation added: depends on F13',
      more: 'It lands first',
    });
  });

  it('tells how it came to be with others', () => {
    expect(text('bundled', 'Bundled sub-findings: #1, #2')).toBe('Took F1 and F2 into its bundle');
    expect(text('unbundled', 'Removed from bundle #5')).toBe('Taken out of the bundle of F5');
    expect(text('folded', 'Folded lead L-5 (clippy)')).toBe('Took in the lead L-5 from clippy');
    expect(text('migrated', 'Migrated from SQLite (bugs-0013 -> #13)')).toBe(
      'Moved here from the old database, where it was bugs-0013',
    );
  });

  it('shows what it does not know as the tracker wrote it', () => {
    expect(text('imported', 'Imported from bugs.md (bugs-0013)')).toBe(
      'Imported from bugs.md (bugs-0013)',
    );
    expect(text('landed', 'Somehow')).toBe('Somehow');
    expect(told('some_day', '', { author: 'main' })).toEqual({ text: 'Some day', more: 'by main' });
  });
});
