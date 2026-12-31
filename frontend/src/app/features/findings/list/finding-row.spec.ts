import { columnsFor, rowOf } from './finding-row';
import { sampleFinding, samplePull } from './finding-sample';

describe('a finding as a row', () => {
  it('has its id, its state in words and its heat as a whole number', () => {
    expect(rowOf(sampleFinding())).toMatchObject({
      id: 'F119',
      state: 'review',
      stateWords: 'in review',
      heat: '85',
      filesWords: '1 file',
      filesChanged: false,
      legacy: '',
    });
  });

  it('names the findings and the pull requests it waits for', () => {
    const row = rowOf(sampleFinding({ blocked_by: [7, 12], waits_for_prs: [2560] }));
    expect(row.waitsFor).toEqual(['F7', 'F12']);
    expect(row.waitsForPulls).toEqual([2560]);
  });

  it('names a few of the pull requests that change its files, and counts the rest', () => {
    const row = rowOf(sampleFinding({ clashing_prs: [1, 2, 3, 4, 5, 6], freshness: 'changed' }));
    expect(row.clashes).toEqual([1, 2, 3, 4]);
    expect(row.moreClashes).toBe(2);
    expect(row.filesChanged).toBe(true);
    expect(rowOf(sampleFinding({ clashing_prs: [1] })).moreClashes).toBe(0);
  });

  it('says what a pull request is to the finding, unless it fixes it', () => {
    const prs = [
      samplePull(),
      samplePull({ number: 2560, role: 'waits_for' }),
      samplePull({ number: 2449, role: 'related' }),
    ];
    const { pulls } = rowOf(sampleFinding({ prs }));
    expect(pulls.map((p) => p.role)).toEqual(['', 'waits for', 'see']);
    expect(pulls.map((p) => p.pull)).toEqual(prs);
  });

  it('keeps the number, the title and the way to the map however narrow the window is', () => {
    for (const room of ['wide', 'middle', 'narrow'] as const) {
      expect(columnsFor(room)).toEqual(expect.arrayContaining(['id', 'title', 'map']));
    }
  });
});
