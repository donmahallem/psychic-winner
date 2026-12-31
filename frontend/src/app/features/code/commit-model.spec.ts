import { TWO_INDEXES } from './code-example';
import { commitWords, indexFor, toCommit } from './commit-model';

describe('the commits of the code page', () => {
  const { indexes } = TWO_INDEXES;
  const [newest, older] = indexes;

  it('are found by the beginning of their name; without one it is the newest', () => {
    expect(indexFor(indexes, undefined)).toBe(newest);
    expect(indexFor([older, newest], 'latest')).toBe(newest);
    expect(indexFor(indexes, 'AAAA3c')).toBe(older);
    expect(indexFor(indexes, older.commit)).toBe(older);
    expect(indexFor(indexes, 'bbbb')).toBeNull();
    expect(indexFor([], undefined)).toBeNull();
  });

  it('go into the address, the newest left out, and none is compared with itself', () => {
    expect(toCommit(indexes, older.id, null)).toEqual({ commit: 'aaaa3c1eec' });
    expect(toCommit(indexes, newest.id, null)).toEqual({ commit: null });
    expect(toCommit(indexes, older.id, older)).toEqual({ commit: 'aaaa3c1eec', since: null });
  });

  it('are named by date and subject as far as these are known', () => {
    expect(commitWords(newest)).toBe('73563c1eec, 29 Dec 2026, Round the rim');
    expect(commitWords(older)).toBe('aaaa3c1eec, 1 Dec 2026');
    const long = commitWords({ ...older, commit_subject: 'x'.repeat(80) });
    expect(long.endsWith(`${'x'.repeat(59)}…`)).toBe(true);
  });
});
