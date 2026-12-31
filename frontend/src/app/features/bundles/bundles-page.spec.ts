import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideIcons } from '../../core/icons';
import { BundleNode } from './bundles-model';
import { BundlesPage } from './bundles-page';

const node = (id: number, over: Partial<BundleNode> = {}): BundleNode => ({
  id,
  legacy_id: null,
  title: `Finding ${id}`,
  status: 'open',
  severity: 'medium',
  tags: ['perf'],
  heat_score: 58.6,
  pr_number: null,
  parent_id: null,
  crates: ['scx-ssi'],
  file_count: 1,
  children: [],
  ...over,
});

describe('BundlesPage', () => {
  let fixture: ComponentFixture<BundlesPage>;
  let http: HttpTestingController;
  const page = () => fixture.nativeElement as HTMLElement;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [BundlesPage],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideIcons(),
      ],
    });
    fixture = TestBed.createComponent(BundlesPage);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('shows a bundle with its findings and how much is finished', async () => {
    TestBed.tick();
    http
      .expectOne('/api/bundles?include_resolved=true&bundled_only=true')
      .flush([
        node(154, { children: [node(156, { pr_number: 7 }), node(159, { status: 'done' })] }),
      ]);
    await fixture.whenStable();
    expect(page().querySelector('p[role="status"]')?.textContent).toBe('1 bundle');
    expect(
      [...page().querySelectorAll('mat-button-toggle')].map((b) => b.textContent?.trim()),
    ).toEqual(['Unfinished', 'All findings']);
    expect(page().querySelector('a[href="/map?at=PR7"]')).not.toBeNull();
    const text = page().querySelector('.group')?.textContent;
    expect(text).toContain('Bundle of F154');
    expect(text).toContain('1 of 3 findings finished');
    expect(text).toContain('scx-ssi');
    expect(text).toContain('heat 59');
    expect(page().querySelectorAll('.under li').length).toBe(2);
    expect(page().querySelector('.head a')?.getAttribute('href')).toBe(
      '/map?around=F154&depth=1&at=F154',
    );
  });

  it('lists the findings in no bundle when asked to', async () => {
    fixture.componentRef.setInput('alone', '1');
    TestBed.tick();
    http
      .expectOne('/api/bundles?include_resolved=true&bundled_only=false')
      .flush([node(5), node(6, { status: 'done' })]);
    await fixture.whenStable();
    expect(page().querySelectorAll('.alone li').length).toBe(1);
    expect(page().querySelector('p[role="status"]')?.textContent).toBe(
      '0 bundles, 1 finding in no bundle',
    );
    expect(page().querySelector('.message')?.textContent).toContain('no unfinished bundle');
  });
});
