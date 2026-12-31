import { of, throwError } from 'rxjs';
import { Creation, partOutRelations } from './creation';
import { NewFinding } from './finding-types';

const finding: NewFinding = {
  title: 'A piece',
  severity: 'medium',
  source: 'parted_out',
  tags: [],
  crates: [],
  files: [],
};

describe('Creation', () => {
  it('creates the finding, then its relations with the new number', async () => {
    const sent: [string, unknown][] = [];
    const creation = new Creation((_method, path, body) => {
      sent.push([path, body]);
      return of({ id: 250 });
    });
    await creation.run(finding, partOutRelations(119, ''));
    const reason = 'Parted out of F119';
    expect(sent).toEqual([
      ['findings', finding],
      ['relations', { from_id: 119, to_id: 250, kind: 'depends_on', reason }],
      ['relations', { from_id: 250, to_id: 119, kind: 'found_during', reason }],
    ]);
  });

  it('goes on where it stopped and creates nothing twice', async () => {
    const sent: string[] = [];
    let broken = true;
    const creation = new Creation((_method, path, body) => {
      const kind = (body as { kind?: string }).kind;
      sent.push(kind ?? path);
      return broken && kind === 'found_during'
        ? throwError(() => new Error('gone'))
        : of({ id: 250 });
    });
    const relations = partOutRelations(119, 'why');
    await expect(creation.run(finding, relations)).rejects.toThrow('gone');
    expect(creation.created()?.id).toBe(250);
    broken = false;
    await creation.run(finding, relations);
    expect(sent).toEqual(['findings', 'depends_on', 'found_during', 'found_during']);
  });
});
