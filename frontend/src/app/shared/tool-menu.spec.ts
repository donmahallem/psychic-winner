import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Notify } from '../core/errors';
import { provideIcons } from '../core/icons';
import { Theme, ThemeChoice } from '../core/theme';
import { Ask } from './ask';
import { ToolMenu, importedWords } from './tool-menu';

describe('importedWords', () => {
  it('says what was taken over and what was left alone', () => {
    expect(importedWords({ created: 1, updated: 2, skipped: 40, relations_added: 0 })).toBe(
      'Read in the markdown files: 1 new finding, 2 updated, 40 unchanged.',
    );
    expect(
      importedWords({
        created: 0,
        updated: 0,
        skipped: 3,
        relations_added: 1,
        conflicts: ['bugs-0013', 'perf-0002'],
      }),
    ).toBe(
      'Read in the markdown files: 0 new findings, 0 updated, 1 unchanged, 1 new relation. Changed both here and in the file, so left alone: bugs-0013, perf-0002.',
    );
  });
});

describe('ToolMenu', () => {
  const IMPORT = '/api/import/md?overwrite=false';

  async function menu(sure = true) {
    const notify = { done: vi.fn(), report: vi.fn(), failed: vi.fn() };
    const ask = { confirm: vi.fn().mockResolvedValue(sure) };
    const theme = { choice: signal<ThemeChoice>('light'), set: vi.fn() };
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideIcons(),
        { provide: Notify, useValue: notify },
        { provide: Ask, useValue: ask },
        { provide: Theme, useValue: theme },
      ],
    });
    const fixture = TestBed.createComponent(ToolMenu);
    fixture.componentRef.setInput('label', 'More of the tracker');
    await fixture.whenStable();
    (fixture.nativeElement as HTMLElement).querySelector('button')?.click();
    await fixture.whenStable();
    const item = (words: string) => {
      const items = [...document.querySelectorAll<HTMLElement>('[mat-menu-item]')];
      const found = items.find((el) => el.textContent?.includes(words));
      if (!found) throw new Error(`No "${words}" in the menu`);
      return found;
    };
    const press = async (words: string) => {
      item(words).click();
      // The answer to the question comes a moment later
      await new Promise((done) => setTimeout(done));
    };
    return { item, press, notify, ask, theme, http: TestBed.inject(HttpTestingController) };
  }

  it('opens the API documentation beside the tracker', async () => {
    const { item } = await menu();
    expect(item('API documentation').getAttribute('href')).toBe('/docs');
    expect(item('API documentation').getAttribute('target')).toBe('_blank');
  });

  it('marks the colours that are in use and changes them', async () => {
    const { item, press, theme } = await menu();
    expect(item('Light colours').getAttribute('aria-checked')).toBe('true');
    expect(item('Dark colours').getAttribute('aria-checked')).toBe('false');
    await press('Dark colours');
    expect(theme.set).toHaveBeenCalledWith('dark');
  });

  it('asks, reads in the files and says what was taken over', async () => {
    const { press, ask, notify, http } = await menu();
    await press('Read in the markdown files');
    expect(ask.confirm).toHaveBeenCalledOnce();
    http.expectOne(IMPORT).flush({ created: 2, updated: 0, skipped: 5, conflicts: [] });
    expect(notify.report).toHaveBeenCalledWith(
      'Read in the markdown files: 2 new findings, 0 updated, 5 unchanged.',
    );
  });

  it('reads nothing without a yes', async () => {
    const { press, http } = await menu(false);
    await press('Read in the markdown files');
    http.expectNone(IMPORT);
  });

  it('says when the folder of the files is not there', async () => {
    const { press, notify, http } = await menu();
    await press('Read in the markdown files');
    http.expectOne(IMPORT).flush({ error: 'Directory not found: /x', created: 0, updated: 0 });
    expect(notify.report).not.toHaveBeenCalled();
    expect(notify.failed).toHaveBeenCalledOnce();
  });
});
