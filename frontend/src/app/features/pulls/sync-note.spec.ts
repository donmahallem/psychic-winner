import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideIcons } from '../../core/icons';
import { Pull } from '../../core/models';
import { SyncNote } from './sync-note';

function pull(number: number, synced_at: string | null): Pull {
  return {
    number,
    title: '',
    author: '',
    state: synced_at ? 'OPEN' : '',
    ci: '',
    unresolved: 0,
    maintainer_note: '',
    maintainer_at: null,
    landed_commit: '',
    changed_files: 0,
    synced_at,
    findings: [{ id: 1, role: 'fixes', status: 'in_review' }],
  };
}

describe('SyncNote', () => {
  async function show(pulls: Pull[]): Promise<HTMLElement> {
    TestBed.configureTestingModule({ providers: [provideRouter([]), provideIcons()] });
    const fixture = TestBed.createComponent(SyncNote);
    fixture.componentRef.setInput('linked', pulls);
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  }
  const words = (el: Element | null) => el?.textContent?.replace(/\s+/g, ' ').trim();

  it('counts what was never synced and leads to the list of exactly those', async () => {
    const note = await show([
      pull(3874, null),
      pull(3867, null),
      pull(2407, '2026-12-30T09:00:00'),
    ]);
    const link = note.querySelector('a');
    expect(words(link)).toBe('2 pull requests of findings were never synced');
    expect(link?.getAttribute('href')).toBe('/pulls?state=unsynced&linked=1');
    expect(note.querySelector('time')?.getAttribute('datetime')).toBe('2026-12-30T09:00:00.000Z');
    expect(note.querySelector('code')?.textContent).toBe('python cli.py sync-github');
  });

  it('names nothing missing when everything was synced', async () => {
    const note = await show([pull(2407, '2026-12-30T09:00:00')]);
    expect(note.querySelector('a')).toBeNull();
  });

  it('says that there was no sync yet', async () => {
    expect(words(await show([]))).toContain('Never synced with GitHub yet.');
  });
});
