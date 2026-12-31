import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { provideIcons } from '../../core/icons';
import { OverlapGroup } from './overlaps-model';
import { OverlapsPage } from './overlaps-page';

const GROUPS: OverlapGroup[] = [
  {
    file_path: 'crates/scx-num/src/interval.rs',
    crate_name: 'scx-num',
    finding_count: 2,
    line_overlap: true,
    findings: [
      {
        id: 59,
        legacy_id: null,
        title: 'Small <b>methods</b> missing',
        status: 'open',
        pr_number: null,
        lines: 'L492-L511',
      },
      {
        id: 60,
        legacy_id: null,
        title: 'Rounding',
        status: 'in_review',
        pr_number: 7,
        lines: 'L500',
      },
    ],
  },
  {
    file_path: 'crates/scx-curve/src/area.rs',
    crate_name: 'scx-curve',
    finding_count: 2,
    line_overlap: false,
    findings: [],
  },
];

describe('OverlapsPage', () => {
  let fixture: ComponentFixture<OverlapsPage>;
  let http: HttpTestingController;
  const page = () => fixture.nativeElement as HTMLElement;
  const files = () => [...page().querySelectorAll('h2 .name')].map((e) => e.textContent?.trim());
  const count = () => page().querySelector('p[role="status"]')?.textContent;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [OverlapsPage],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideIcons(),
      ],
    });
    fixture = TestBed.createComponent(OverlapsPage);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    vi.restoreAllMocks();
  });

  it('lists the files with their findings, and titles as plain text', async () => {
    TestBed.tick();
    expect(count()).toBe('');
    http.expectOne('/api/overlaps?active_only=true').flush(GROUPS);
    await fixture.whenStable();
    expect(count()).toBe('2 files, lines meet in 1');
    expect(files()).toEqual(['interval.rs', 'area.rs']);
    const first = page().querySelector('li.group');
    expect(first?.textContent).toContain('same lines as F60');
    expect(first?.textContent).toContain('Small <b>methods</b> missing');
    expect(first?.querySelector('a[href="/findings/59"]')).not.toBeNull();
    expect(first?.querySelector('a[href="/map?at=PR7"]')).not.toBeNull();
    expect(first?.querySelector('.head a')?.getAttribute('href')).toBe(
      '/map?at=file:crates%2Fscx-num%2Fsrc%2Finterval.rs',
    );
  });

  it('asks for all findings, and narrows by what the address says', async () => {
    fixture.componentRef.setInput('status', 'all');
    fixture.componentRef.setInput('crate', 'scx-curve');
    TestBed.tick();
    http.expectOne('/api/overlaps?active_only=false').flush(GROUPS);
    await fixture.whenStable();
    expect(files()).toEqual(['area.rs']);
    fixture.componentRef.setInput('meeting', '1');
    await fixture.whenStable();
    expect(files()).toEqual([]);
    expect(page().querySelector('.message')?.textContent).toContain('matches these choices');
  });

  it('writes the search into the address when the typing ends, without spaces around it', async () => {
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    TestBed.tick();
    http.expectOne('/api/overlaps?active_only=true').flush(GROUPS);
    await fixture.whenStable();
    const box = page().querySelector<HTMLInputElement>('app-search-field input');
    if (!box) throw new Error('There is no search field');
    box.value = ' num ';
    box.dispatchEvent(new Event('input'));
    expect(navigate).not.toHaveBeenCalled();
    box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(navigate).toHaveBeenCalledExactlyOnceWith(
      [],
      expect.objectContaining({ queryParams: { file: 'num' } }),
    );
  });

  it('says what went wrong and loads again', async () => {
    TestBed.tick();
    http
      .expectOne('/api/overlaps?active_only=true')
      .flush({ detail: 'The database is away' }, { status: 500, statusText: 'Error' });
    await fixture.whenStable();
    const alert = page().querySelector('[role="alert"]');
    expect(alert?.textContent).toContain('The overlaps did not load. The database is away');
    alert?.querySelector('button')?.click();
    TestBed.tick();
    http.expectOne('/api/overlaps?active_only=true').flush([]);
    await fixture.whenStable();
    expect(page().querySelector('[role="alert"]')).toBeNull();
    expect(page().querySelector('.message')?.textContent).toContain('second finding');
  });
});
