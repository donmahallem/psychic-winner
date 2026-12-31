import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { AttentionCount } from '../../core/attention';
import { provideIcons } from '../../core/icons';
import { AttentionRow, Pull } from '../../core/models';
import { AttentionPage } from './attention-page';

const ROW: AttentionRow = {
  kind: 'review',
  rank: 1,
  what: '2 open review thread(s)',
  detail: '',
  finding_id: 7,
  legacy_id: 'bugs-0007',
  title: 'Carrier::of ignores arcs',
  status: 'in_review',
  pr_number: 2587,
};
const PULL: Pull = {
  number: 2587,
  title: 'Slots <img src=x> of arcs',
  author: 'someone',
  state: 'OPEN',
  ci: 'pass',
  unresolved: 2,
  maintainer_note: '',
  maintainer_at: null,
  landed_commit: '',
  changed_files: 1,
  synced_at: '2026-12-30T10:00:00',
  findings: [{ id: 7, role: 'fixes', status: 'in_review' }],
};

describe('AttentionPage', () => {
  let fixture: ComponentFixture<AttentionPage>;
  let http: HttpTestingController;
  let page: HTMLElement;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideIcons(),
      ],
    });
    fixture = TestBed.createComponent(AttentionPage);
    http = TestBed.inject(HttpTestingController);
    page = fixture.nativeElement as HTMLElement;
  });

  afterEach(() => http.verify());

  const attention = (url = '/api/attention') => http.expectOne(url);
  const pulls = () => http.expectOne('/api/pulls?linked=true');
  const words = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, ' ').trim();
  const count = () => words(page.querySelector('p[role="status"]'));

  async function open(rows: AttentionRow[], url?: string): Promise<void> {
    TestBed.tick();
    attention(url).flush(rows);
    pulls().flush([PULL]);
    await fixture.whenStable();
  }

  it('says what to do, for which pull request and which finding', async () => {
    await open([ROW]);
    expect(page.querySelector('h2')?.textContent).toContain('Reviews to answer');
    const item = page.querySelector('.item') as HTMLElement;
    expect(item.textContent).toContain('2 review threads are open: answer them.');
    // Said once, in the sentence
    expect(item.querySelector('app-pull-link .threads')).toBeNull();
    // A title is text, whatever it holds
    expect(item.textContent).toContain('Slots <img src=x> of arcs');
    expect(item.querySelector('img')).toBeNull();
    expect(words(item.querySelector('app-finding-line'))).toContain('bugs-0007');
    const links = [...item.querySelectorAll('a')].map((a) => a.getAttribute('href'));
    expect(links).toEqual([
      'https://github.com/tangency-labs/scx/pull/2587',
      '/map?at=PR2587',
      '/findings/7',
      '/map?at=F7',
    ]);
  });

  it('begins with the number of things, and has the command for the sync at the foot', async () => {
    await open([ROW, { ...ROW, finding_id: 8 }, { ...ROW, pr_number: 9 }]);
    expect(count()).toMatch(/^2 things to do as of the last sync with GitHub, /);
    const sync = page.querySelector('app-sync-note') as HTMLElement;
    expect(sync.querySelector('code')?.textContent).toBe('python cli.py sync-github');
    const last = [...page.querySelectorAll('.item')].at(-1) as HTMLElement;
    expect(last.compareDocumentPosition(sync)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('shows the command that lands a finding', async () => {
    const what = 'its fix is on main: check';
    await open([{ ...ROW, kind: 'landed', what, detail: 'ea04dffbf4098c6c3d51' }]);
    expect(page.querySelector('.item code')?.textContent).toBe('python cli.py land F7 ea04dffbf4');
  });

  it('says plainly that there is nothing to do', async () => {
    await open([]);
    expect(count()).toMatch(/^0 things to do/);
    expect(page.textContent).toContain('Nothing needs you now.');
    expect(page.querySelector('.item')).toBeNull();
  });

  it('marks a pull request as seen, then reads the list and the number beside the tab', async () => {
    const beside = vi.spyOn(TestBed.inject(AttentionCount), 'reload');
    await open([ROW]);
    const button = page.querySelector<HTMLButtonElement>('.item button.mark');
    expect(words(button)).toBe('Mark #2587 as seen');
    button?.click();
    const sent = http.expectOne('/api/pulls/2587/seen');
    expect(sent.request.method).toBe('POST');
    expect(beside).not.toHaveBeenCalled();
    sent.flush({ number: 2587, seen_at: '2026-12-31T10:00:00' });
    expect(beside).toHaveBeenCalledOnce();
    TestBed.tick();
    attention().flush([]);
    await fixture.whenStable();
    expect(page.textContent).toContain('Nothing needs you now.');
  });

  it('shows what was seen apart, and does not count it', async () => {
    fixture.componentRef.setInput('seen', '1');
    const seen = { ...ROW, pr_number: 9, seen_at: '2026-12-31T10:00:00' };
    await open([{ ...ROW, seen_at: null }, seen], '/api/attention?include_seen=true');
    expect(count()).toMatch(/^1 thing to do/);
    const [todo, marked] = page.querySelectorAll('section');
    expect(words(todo.querySelector('h2'))).toBe('Reviews to answer 1');
    expect(words(marked.querySelector('h2'))).toBe('Marked as seen 1');
    expect(words(marked.querySelector('.item'))).toContain('Marked as seen');
    expect(marked.querySelector('.item time')?.getAttribute('datetime')).toBe(
      '2026-12-31T10:00:00.000Z',
    );
    expect(marked.querySelector('button.mark')).toBeNull();
  });

  it('puts the choice to show what was seen into the address', async () => {
    fixture.componentRef.setInput('seen', '1');
    await open([ROW], '/api/attention?include_seen=true');
    expect(page.textContent).toContain('Nothing is marked as seen.');
    const go = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    page.querySelector<HTMLButtonElement>('mat-slide-toggle button')?.click();
    expect(go).toHaveBeenCalledWith(
      [],
      expect.objectContaining({ queryParams: { seen: null }, queryParamsHandling: 'merge' }),
    );
  });

  it('says what went wrong and loads again', async () => {
    TestBed.tick();
    attention().flush({ detail: 'The database is away' }, { status: 503, statusText: 'Away' });
    pulls().flush([]);
    await fixture.whenStable();
    const message = page.querySelector('[role=alert]') as HTMLElement;
    expect(message.textContent).toContain('The things to do did not load. The database is away');
    message.querySelector('button')?.click();
    TestBed.tick();
    attention().flush([ROW]);
    await fixture.whenStable();
    expect(page.querySelectorAll('.item')).toHaveLength(1);
  });

  it('shows the list even if the titles cannot be read', async () => {
    TestBed.tick();
    attention().flush([ROW]);
    pulls().flush({ detail: 'No' }, { status: 500, statusText: 'Error' });
    await fixture.whenStable();
    expect(page.querySelectorAll('.item')).toHaveLength(1);
    expect(words(page.querySelector('[role=alert] p'))).toBe(
      'The titles and states of the pull requests did not load. No',
    );
  });
});
