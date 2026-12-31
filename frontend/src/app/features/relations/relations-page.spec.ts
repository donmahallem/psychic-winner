import { BreakpointObserver, BreakpointState } from '@angular/cdk/layout';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatSort } from '@angular/material/sort';
import { By } from '@angular/platform-browser';
import { Router, provideRouter } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { Notify } from '../../core/errors';
import { provideIcons } from '../../core/icons';
import { FindingNode, Relation } from '../../core/models';
import { Ask } from '../../shared/ask';
import { Jump } from '../../shared/jump';
import { RelationsPage } from './relations-page';

const ROWS: Relation[] = [
  {
    id: 73,
    from_id: 160,
    from_title: 'stack_bores is <i>slow</i>',
    from_status: 'wontfix',
    kind: 'depends_on',
    to_id: 102,
    to_title: 'stack_bores misses holes',
    to_status: 'done',
    reason: 'Follow-up',
    created_at: '2026-12-29T09:20:37',
  },
  {
    id: 80,
    from_id: 7,
    from_title: 'Seven',
    from_status: 'open',
    kind: 'related',
    to_id: 8,
    to_title: 'Eight',
    to_status: 'open',
    reason: '',
    created_at: '2026-12-30T09:20:37',
  },
];

const finding = (n: number): FindingNode => ({
  id: `F${n}`,
  type: 'finding',
  label: `F${n}`,
  title: `Finding ${n}`,
  number: n,
  status: 'open',
  severity: 'medium',
  tags: [],
  crates: [],
  heat: 30,
  blocked: false,
  active: true,
  claimed_by: '',
  legacy_id: '',
  degree: 0,
});

describe('RelationsPage', () => {
  let fixture: ComponentFixture<RelationsPage>;
  let http: HttpTestingController;
  let window: BehaviorSubject<BreakpointState>;
  const notify = { done: vi.fn(), failed: vi.fn() };
  const ask = { confirm: vi.fn(), text: vi.fn() };
  const page = () => fixture.nativeElement as HTMLElement;
  const button = (words: string) => {
    const found = [...page().querySelectorAll('button')].find(
      (b) => b.textContent?.trim() === words,
    );
    if (!found) throw new Error(`There is no button "${words}"`);
    return found;
  };
  const rows = () => [...page().querySelectorAll('tr[mat-row]')].map((r) => r.textContent ?? '');
  const heads = () =>
    [...page().querySelectorAll('th')].map((th) => th.textContent?.trim().replace(/\s+/g, ' '));
  const count = () => page().querySelector('p[role="status"]')?.textContent;

  async function load(): Promise<void> {
    TestBed.tick();
    http.expectOne('/api/relations').flush(ROWS);
    await fixture.whenStable();
  }

  async function open(...nodes: FindingNode[]): Promise<void> {
    button('Add a relation').click();
    await fixture.whenStable();
    const fields = fixture.debugElement.queryAll(By.directive(Jump));
    nodes.forEach((node, i) => (fields[i].componentInstance as Jump).picked.emit(node));
    await fixture.whenStable();
  }

  beforeEach(() => {
    vi.resetAllMocks();
    window = new BehaviorSubject<BreakpointState>({ matches: false, breakpoints: {} });
    TestBed.configureTestingModule({
      imports: [RelationsPage],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideIcons(),
        { provide: Notify, useValue: notify },
        { provide: Ask, useValue: ask },
        { provide: BreakpointObserver, useValue: { observe: () => window } },
      ],
    });
    fixture = TestBed.createComponent(RelationsPage);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('lists the relations in words, the newest first, and titles as plain text', async () => {
    await load();
    expect(count()).toBe('2 relations');
    expect(rows()[0]).toContain('Related to');
    expect(rows()[0]).toContain('None');
    expect(rows()[1]).toContain('Depends on');
    expect(rows()[1]).toContain('stack_bores is <i>slow</i>');
    expect(page().querySelector('a[href="/findings/160"]')).not.toBeNull();
    expect(page().querySelector('a[href="/map?at=F102"]')).not.toBeNull();
    // Cut after two lines, so the whole title has to be under the pointer.
    const title = page().querySelector('app-finding-line [title="stack_bores misses holes"]');
    expect(title?.textContent).toContain('stack_bores misses holes');
    expect(page().querySelector('time')?.getAttribute('datetime')).toBe('2026-12-30T09:20:37.000Z');
  });

  it('narrows by what the address says', async () => {
    fixture.componentRef.setInput('q', '102');
    await load();
    expect(rows().length).toBe(1);
    expect(count()).toBe('1 of 2 relations');
    fixture.componentRef.setInput('kind', 'related');
    await fixture.whenStable();
    expect(page().querySelector('.message')?.textContent).toContain('matches these choices');
  });

  it('sorts by a heading through the address', async () => {
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    await load();
    const sort = fixture.debugElement.query(By.directive(MatSort)).injector.get(MatSort);
    sort.sortChange.emit({ active: 'entered', direction: 'asc' });
    expect(navigate).toHaveBeenCalledExactlyOnceWith(
      [],
      expect.objectContaining({ queryParams: { sort: null, dir: 'asc' } }),
    );
    fixture.componentRef.setInput('dir', 'asc');
    await fixture.whenStable();
    expect(rows()[0]).toContain('Depends on');
  });

  it('puts a relation into one cell in a narrow window, with the order to choose', async () => {
    await load();
    expect(heads()).toContain('Why');
    window.next({ matches: true, breakpoints: {} });
    await fixture.whenStable();
    expect(heads()).toEqual(['Relation']);
    for (const part of ['F160', 'Depends on', 'F102', 'Follow-up', 'Entered', 'Remove']) {
      expect(rows()[1]).toContain(part);
    }
    const labels = [...page().querySelectorAll('mat-label')].map((l) => l.textContent?.trim());
    expect(labels).toContain('Order');
  });

  it('adds a relation the way round it was entered and loads the list again', async () => {
    await load();
    await open(finding(198), finding(197));
    expect(page().querySelector('app-relation-form')?.textContent).toContain(
      'F198 cannot start before F197 is finished.',
    );
    button('Add the relation').click();
    const sent = http.expectOne({ method: 'POST', url: '/api/relations' });
    expect(sent.request.body).toEqual({
      from_id: 198,
      to_id: 197,
      kind: 'depends_on',
      reason: '',
    });
    sent.flush({ id: 144, created: true }, { status: 201, statusText: 'Created' });
    expect(notify.done).toHaveBeenCalledWith('Added the relation: F198 depends on F197');
    await load();
    expect(page().querySelector('app-relation-form')).toBeNull();
  });

  it('swaps the two findings', async () => {
    await load();
    await open(finding(198), finding(197));
    button('Swap the two findings').click();
    await fixture.whenStable();
    button('Add the relation').click();
    const sent = http.expectOne({ method: 'POST', url: '/api/relations' });
    expect(sent.request.body).toMatchObject({ from_id: 197, to_id: 198 });
    sent.flush({ detail: 'neither could start' }, { status: 400, statusText: 'Bad Request' });
    await fixture.whenStable();
    expect(notify.failed).toHaveBeenCalledOnce();
    expect(page().querySelector('app-relation-form')).not.toBeNull();
  });

  it('says so when the relation is there already', async () => {
    await load();
    await open(finding(160), finding(102));
    button('Change the note').click();
    http
      .expectOne({ method: 'POST', url: '/api/relations' })
      .flush({ id: 73, updated: true }, { status: 201, statusText: 'Created' });
    expect(notify.done).toHaveBeenCalledWith('Changed the note: F160 depends on F102');
    await load();
  });

  it('looks for findings only, and waits for both', async () => {
    await load();
    await open(finding(160));
    const fields = fixture.debugElement.queryAll(By.directive(Jump));
    expect(fields.map((f) => (f.componentInstance as Jump).types())).toEqual([
      ['finding'],
      ['finding'],
    ]);
    expect(button('Add the relation').disabled).toBe(true);
  });

  it('removes a relation after asking, and not without', async () => {
    await load();
    ask.confirm.mockResolvedValueOnce(false);
    const remove = page().querySelector<HTMLButtonElement>(
      'button[aria-label="Remove the relation: F160 depends on F102"]',
    );
    remove?.click();
    await fixture.whenStable();
    http.expectNone({ method: 'DELETE' });

    ask.confirm.mockResolvedValueOnce(true);
    remove?.click();
    // The answer of the dialog is a promise: the request goes out after it.
    await new Promise((done) => setTimeout(done));
    http
      .expectOne({ method: 'DELETE', url: '/api/relations/73' })
      .flush(null, { status: 204, statusText: 'No Content' });
    expect(notify.done).toHaveBeenCalledWith('Removed the relation: F160 depends on F102');
    await load();
  });
});
