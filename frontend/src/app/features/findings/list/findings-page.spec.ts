import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  TestRequest,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { provideIcons } from '../../../core/icons';
import { FindingSummary, Stats } from '../../../core/models';
import { sampleFinding, samplePull } from './finding-sample';
import { FindingsPage } from './findings-page';

const STATS: Stats = {
  total_findings: 241,
  new_leads: 52,
  repo_head: '73563c1eec',
  by_status: { open: 91, done: 82 },
  by_tag: { bug: 87 },
  top_active_crates: [{ crate: 'scx-blend', count: 50 }],
  crates_all: [
    { name: 'scx-blend', active: 50, total: 62 },
    { name: 'scx-rig', active: 0, total: 1 },
  ],
  overlapping_files: 105,
};

const FINDING = sampleFinding({
  legacy_id: 'bugs-0007',
  title: 'A title with <b>marks</b> in it',
  status: 'open',
  prs: [samplePull({ ci: 'pending' }), samplePull({ number: 2449, role: 'related' })],
  remaining: 'the second half',
  claimed_by: 'somebody',
  claimed_at: '2026-12-29T08:40:13',
  blocked_by: [7],
  waits_for_prs: [2560],
  clashing_prs: [2587],
});

/** Long enough for the router to go to the new address, or for the typing to end. */
const settle = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

describe('FindingsPage', () => {
  let http: HttpTestingController;
  let page: HTMLElement;

  async function open(address: string): Promise<void> {
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(address, FindingsPage);
    TestBed.tick();
    page = harness.routeNativeElement as HTMLElement;
    http.expectOne('/api/stats').flush(STATS);
  }

  const request = (): TestRequest => http.expectOne((r) => r.url === '/api/findings');

  async function answer(
    to: TestRequest,
    rows: FindingSummary[],
    total = rows.length,
  ): Promise<void> {
    to.flush(rows, { headers: { 'X-Total-Count': String(total) } });
    await TestBed.inject(ApplicationRef).whenStable();
  }

  function type(text: string): HTMLInputElement {
    const field = page.querySelector('app-search-field input') as HTMLInputElement;
    field.value = text;
    field.dispatchEvent(new Event('input'));
    return field;
  }

  function button(words: string): HTMLButtonElement {
    const found = [...page.querySelectorAll('button')].find(
      (b) => b.textContent?.includes(words) || b.getAttribute('aria-label') === words,
    );
    if (!found) throw new Error(`No button "${words}"`);
    return found;
  }

  const countLine = () => page.querySelector('[role="status"]');

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'findings', component: FindingsPage }], withComponentInputBinding()),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideIcons(),
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    vi.restoreAllMocks();
  });

  it('asks for what the address names and shows the rows', async () => {
    await open('/findings?tag=bug&page=2&size=25');
    const asked = request();
    expect(asked.request.params.get('tag')).toBe('bug');
    expect(asked.request.params.get('status')).toBe('open,in_review,partial,blocked');
    expect(asked.request.params.has('unblocked')).toBe(false);
    expect(asked.request.params.get('offset')).toBe('25');
    expect(asked.request.params.get('limit')).toBe('25');
    await answer(asked, [FINDING], 26);

    const row = page.querySelector('tr[mat-row]') as HTMLElement;
    const hrefs = [...row.querySelectorAll('a')].map((a) => a.getAttribute('href'));
    expect(hrefs).toEqual(
      expect.arrayContaining([
        '/findings/119',
        '/findings/7',
        '/map?at=F119',
        'https://github.com/tangency-labs/scx/pull/2407',
        'https://github.com/tangency-labs/scx/pull/2560',
        'https://github.com/tangency-labs/scx/pull/2587',
      ]),
    );
    expect(row.textContent).toContain('A title with <b>marks</b> in it');
    expect(row.textContent).toContain('Left: the second half');
    expect(row.textContent).toContain('claimed by somebody');
    expect(row.textContent).toContain('open, CI pending');
    expect(row.querySelector('.pull-list li:last-child')?.textContent).toContain('see');
    expect(countLine()?.textContent).toBe('26 to 26 of 26 findings, hottest first');
  });

  it('gives the time of the last change with its zone, and says None without pull requests', async () => {
    await open('/findings');
    await answer(request(), [sampleFinding()]);
    const row = page.querySelector('tr[mat-row]') as HTMLElement;
    expect(row.querySelector('time')?.getAttribute('datetime')).toBe('2026-12-29T08:40:13.000Z');
    expect(row.querySelector('.pulls')?.textContent?.trim()).toBe('None');
    expect(countLine()?.textContent).toBe('1 of 1 finding');
  });

  it('searches from the first page, in place, and keeps the old rows until then', async () => {
    await open('/findings?page=2&size=25');
    await answer(request(), [FINDING], 26);
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate');

    type('sweep').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await settle();
    TestBed.tick();
    expect(TestBed.inject(Router).url).toBe('/findings?size=25&q=sweep');
    expect(navigate).toHaveBeenCalledExactlyOnceWith(
      [],
      expect.objectContaining({ queryParams: { q: 'sweep', page: null }, replaceUrl: true }),
    );
    const asked = request();
    expect(asked.request.params.get('q')).toBe('sweep');
    expect(asked.request.params.get('offset')).toBe('0');
    expect(page.querySelectorAll('tr[mat-row]')).toHaveLength(1);

    await answer(asked, []);
    expect(page.querySelectorAll('tr[mat-row]')).toHaveLength(0);
    expect(countLine()?.textContent).toBe('0 of 0 findings');
    expect(page.textContent).toContain('Drop the search for “sweep”');
  });

  it('clears the filters, and with them what was typed and not sent', async () => {
    await open('/findings?tag=bug&sort=title');
    await answer(request(), [FINDING]);
    const field = type('sweep');
    button('Clear the filters').click();
    await settle();
    TestBed.tick();
    expect(TestBed.inject(Router).url).toBe('/findings?sort=title');
    await answer(request(), [FINDING]);
    // Longer than the pause of the search field: `verify` finds no further request
    await settle(350);
    TestBed.tick();
    expect(field.value).toBe('');
    expect(TestBed.inject(Router).url).toBe('/findings?sort=title');
  });

  it('puts the order of a header into the address', async () => {
    await open('/findings');
    await answer(request(), [FINDING]);
    const header = [...page.querySelectorAll('th')].find((th) => th.textContent?.includes('Title'));
    header?.click();
    await settle();
    TestBed.tick();
    expect(TestBed.inject(Router).url).toBe('/findings?sort=title');
    const asked = request();
    expect(asked.request.params.get('dir')).toBe('asc');
    await answer(asked, [FINDING]);
  });

  it('turns the page as a step for the back button, and goes to the top of the list', async () => {
    await open('/findings');
    await answer(request(), [FINDING], 120);
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate');
    button('Next page').click();
    await settle();
    TestBed.tick();
    expect(navigate).toHaveBeenCalledExactlyOnceWith(
      [],
      expect.objectContaining({ queryParams: { page: 2 }, replaceUrl: false }),
    );
    expect(document.activeElement).toBe(countLine());
    await answer(request(), [FINDING], 120);
  });

  it('offers the first page where the address names one that is empty', async () => {
    await open('/findings?page=9');
    await answer(request(), [], 12);
    expect(countLine()?.textContent).toBe('None of 12 findings on this page');
    button('Go to the first page').click();
    await settle();
    TestBed.tick();
    expect(TestBed.inject(Router).url).toBe('/findings');
    await answer(request(), [FINDING], 12);
  });

  it('says what went wrong and loads again', async () => {
    await open('/findings');
    request().flush({ detail: 'The database is away' }, { status: 503, statusText: 'Away' });
    await TestBed.inject(ApplicationRef).whenStable();
    expect(page.querySelector('[role="alert"]')?.textContent).toContain(
      'The findings did not load. The database is away',
    );
    button('Load the findings again').click();
    TestBed.tick();
    await answer(request(), [FINDING]);
    expect(page.querySelectorAll('tr[mat-row]')).toHaveLength(1);
  });
});
