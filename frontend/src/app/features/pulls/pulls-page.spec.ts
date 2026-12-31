import { BreakpointObserver, BreakpointState } from '@angular/cdk/layout';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import type { MockInstance } from 'vitest';
import { provideIcons } from '../../core/icons';
import { Pull } from '../../core/models';
import { PullsPage } from './pulls-page';

const PULL: Pull = {
  number: 2587,
  title: 'Slots <b>of</b> arcs',
  author: 'someone',
  state: 'OPEN',
  ci: 'fail',
  unresolved: 2,
  maintainer_note: '',
  maintainer_at: null,
  landed_commit: '',
  changed_files: 1,
  synced_at: '2026-12-30T10:00:00',
  findings: [{ id: 7, role: 'fixes', status: 'in_review' }],
};
const FIRST = '/api/pulls?state=open&offset=0&limit=50';

describe('PullsPage', () => {
  let fixture: ComponentFixture<PullsPage>;
  let http: HttpTestingController;
  let page: HTMLElement;
  let go: MockInstance<Router['navigate']>;
  /** Whether the window is narrow. A test says it itself: the window of jsdom has a width too. */
  let narrow: BehaviorSubject<BreakpointState>;

  beforeEach(() => {
    narrow = new BehaviorSubject<BreakpointState>({ matches: false, breakpoints: {} });
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideIcons(),
        { provide: BreakpointObserver, useValue: { observe: () => narrow } },
      ],
    });
    go = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    fixture = TestBed.createComponent(PullsPage);
    http = TestBed.inject(HttpTestingController);
    page = fixture.nativeElement as HTMLElement;
  });

  afterEach(() => http.verify());

  async function answer(url: string, rows: Pull[], total = rows.length): Promise<void> {
    TestBed.tick();
    http.expectOne('/api/pulls?linked=true').flush([PULL]);
    http.expectOne(url).flush(rows, { headers: { 'X-Total-Count': String(total) } });
    await fixture.whenStable();
  }

  const words = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, ' ').trim();
  const count = () => words(page.querySelector('p[role="status"]'));
  const cells = () => [...page.querySelectorAll('tr[mat-row] td')].map(words);
  const wentTo = (queryParams: Record<string, unknown>) =>
    expect(go).toHaveBeenCalledWith([], expect.objectContaining({ queryParams }));

  it('lists the open ones first, with their findings', async () => {
    await answer(FIRST, [PULL], 190);
    expect(count()).toBe('190 pull requests');
    const row = page.querySelector('tr[mat-row]') as HTMLElement;
    expect(row.textContent).toContain('Slots <b>of</b> arcs');
    expect(row.querySelector('b')).toBeNull();
    expect(row.textContent).toContain('open, CI fail');
    expect(row.textContent).toContain('Fixes');
    const links = [...row.querySelectorAll('a')].map((a) => a.getAttribute('href'));
    expect(links).toEqual([
      'https://github.com/tangency-labs/scx/pull/2587',
      '/map?at=PR2587',
      '/findings/7',
    ]);
  });

  it('says what is empty and what is not known', async () => {
    const plain = { ...PULL, unresolved: 0, findings: [] };
    await answer(FIRST, [plain]);
    expect(count()).toBe('1 pull request');
    // Threads, findings, when a maintainer wrote
    expect(cells().slice(4)).toEqual(['None', 'None', 'None']);
  });

  it('does not say "None" of one that was never synced', async () => {
    fixture.componentRef.setInput('state', 'unsynced');
    const never = { ...PULL, title: '', author: '', state: '', ci: '', synced_at: null };
    await answer('/api/pulls?state=unsynced&offset=0&limit=50', [{ ...never, findings: [] }]);
    expect(cells().slice(2)).toEqual(['Not known', 'not synced', 'Not known', 'None', 'Not known']);
  });

  it('asks for what the address says', async () => {
    fixture.componentRef.setInput('q', 'slot');
    fixture.componentRef.setInput('state', 'all');
    fixture.componentRef.setInput('linked', '1');
    fixture.componentRef.setInput('sort', 'wrote');
    fixture.componentRef.setInput('dir', 'asc');
    fixture.componentRef.setInput('page', '3');
    fixture.componentRef.setInput('size', '25');
    await answer('/api/pulls?q=slot&linked=true&sort=wrote&dir=asc&offset=50&limit=25', [PULL], 51);
    expect(page.querySelector<HTMLInputElement>('app-search-field input')?.value).toBe('slot');
    const sorted = [...page.querySelectorAll('th')].filter((th) =>
      ['ascending', 'descending'].includes(th.getAttribute('aria-sort') ?? ''),
    );
    expect(sorted.map((th) => [words(th), th.getAttribute('aria-sort')])).toEqual([
      ['Maintainer wrote', 'ascending'],
    ]);
  });

  it('sorts through the address and starts at the first page', async () => {
    await answer(FIRST, [PULL]);
    const header = [...page.querySelectorAll<HTMLElement>('th')].find((th) =>
      words(th)?.startsWith('Title'),
    );
    header?.click();
    wentTo({ sort: 'title', dir: null, page: null });
  });

  it('offers the orders as a choice where the window is too narrow for all headers', async () => {
    await answer(FIRST, [PULL]);
    expect(page.querySelector('.order')).toBeNull();
    narrow.next({ matches: true, breakpoints: {} });
    await fixture.whenStable();
    expect([...page.querySelectorAll('th')].map(words)).toEqual([
      'Title',
      'State and CI',
      'Findings',
    ]);
    const select = page.querySelector('.order .mat-mdc-select-trigger') as HTMLElement;
    select.click();
    await fixture.whenStable();
    expect(words(select)).toBe('Newest first');
    const options = [...document.querySelectorAll<HTMLElement>('mat-option')];
    expect(options.map(words)).toEqual([
      'Newest first',
      'Oldest first',
      'Title, A to Z',
      'Title, Z to A',
      'Author, A to Z',
      'Author, Z to A',
      'Open before closed',
      'Closed before open',
      'Maintainer wrote last',
      'Maintainer wrote longest ago',
    ]);
    options[3].click();
    wentTo({ sort: 'title', dir: 'desc', page: null });
  });

  it('puts a search into the address and starts at the first page', async () => {
    await answer(FIRST, [PULL]);
    const field = page.querySelector<HTMLInputElement>('app-search-field input')!;
    field.value = 'arcs ';
    field.dispatchEvent(new Event('input'));
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    wentTo({ q: 'arcs', page: null });
  });

  it('turns the page through the address, as a step that the back button takes back', async () => {
    await answer(FIRST, [PULL], 190);
    page.querySelector<HTMLButtonElement>('button[aria-label="Next page"]')?.click();
    wentTo({ page: 2, size: null });
    expect(go).toHaveBeenCalledWith([], expect.objectContaining({ replaceUrl: false }));
  });

  it('offers a way on when nothing matches', async () => {
    await answer(FIRST, []);
    const message = page.querySelector('.message') as HTMLElement;
    expect(message.textContent).toContain('No pull request matches these choices.');
    message.querySelector('button')?.click();
    wentTo({ state: 'all', page: null });
  });

  it('drops what was typed and not sent yet when all choices are cleared', async () => {
    await answer(FIRST, []);
    const field = page.querySelector<HTMLInputElement>('app-search-field input')!;
    field.value = 'half a wo';
    field.dispatchEvent(new Event('input'));
    // Drawn once, as in the browser, and well before the pause after which it would be sent
    await fixture.whenStable();
    expect(field.value).toBe('half a wo');
    const buttons = [...page.querySelectorAll<HTMLButtonElement>('.message button')];
    buttons.find((button) => words(button) === 'Show all open ones')?.click();
    wentTo({ q: null, state: null, linked: null, page: null });
    await fixture.whenStable();
    expect(field.value).toBe('');
  });

  it('says what went wrong and loads again', async () => {
    TestBed.tick();
    http.expectOne('/api/pulls?linked=true').flush([]);
    http.expectOne(FIRST).flush({ detail: 'Away' }, { status: 503, statusText: 'Away' });
    await fixture.whenStable();
    const message = page.querySelector('[role=alert]') as HTMLElement;
    expect(message.textContent).toContain('The pull requests did not load. Away');
    message.querySelector('button')?.click();
    TestBed.tick();
    http.expectOne(FIRST).flush([PULL]);
    await fixture.whenStable();
    expect(page.querySelectorAll('tr[mat-row]')).toHaveLength(1);
  });

  it('finds the open ones that change a file', async () => {
    fixture.componentRef.setInput('view', 'files');
    fixture.componentRef.setInput('path', 'crates/scx-num/src/ a.rs');
    const files = ['1.rs', '2.rs', '3.rs', '4.rs', '5.rs', '6.rs'];
    await answer('/api/pulls/clashes?path=crates/scx-num/src/&path=a.rs', [
      { ...PULL, findings: undefined, files },
    ]);
    expect(count()).toBe('1 open pull request');
    expect(page.querySelectorAll('.files li')).toHaveLength(5);
    page.querySelector<HTMLButtonElement>('app-pull-table button')?.click();
    await fixture.whenStable();
    expect(page.querySelectorAll('.files li')).toHaveLength(6);
    // The answer names no findings: they come from the list of linked pull requests
    expect(page.querySelector('app-ref a')?.getAttribute('href')).toBe('/findings/7');
  });

  it('asks nothing by file until a file is named', async () => {
    fixture.componentRef.setInput('view', 'files');
    TestBed.tick();
    http.expectOne('/api/pulls?linked=true').flush([PULL]);
    await fixture.whenStable();
    expect(page.querySelector('app-pull-table')).toBeNull();
    expect(page.querySelector('app-search-field input')).not.toBeNull();
  });
});
