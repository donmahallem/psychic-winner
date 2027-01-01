import { Location } from '@angular/common';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { MatSort } from '@angular/material/sort';
import { Router, provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { provideIcons } from '../../core/icons';
import { CodeSymbol } from '../../core/models';
import {
  CRATES,
  FILES,
  INDEX,
  OUTLINE,
  PAIRS_INDEX,
  SCORED_INDEX,
  TREE,
  TWO_INDEXES,
  symbol,
} from './code-example';
import { CodePage } from './code-page';

// The browser of the code page with the real router: the address is what holds it together.
describe('the browser of the code', () => {
  const FILE = OUTLINE.file.path;
  const TOP = [symbol(9, 'Point3', { crate: 'scx-num', kind: 'struct', in: 10878 })];
  let http: HttpTestingController;
  let harness: RouterTestingHarness;
  let page: HTMLElement;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'code', component: CodePage }], withComponentInputBinding()),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideIcons(),
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  const words = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, ' ').trim();
  const all = (selector: string) => [...page.querySelectorAll<HTMLElement>(selector)];
  const trail = () => all('app-code-trail li').map((li) => words(li)?.replace(/ ?\/$/, ''));
  const query = () => TestBed.inject(Router).parseUrl(TestBed.inject(Router).url).queryParams;

  async function open(address: string, index = INDEX): Promise<void> {
    harness = await RouterTestingHarness.create(address);
    page = harness.routeNativeElement as HTMLElement;
    TestBed.tick();
    http.expectOne('/api/code/index').flush(index);
    http.expectOne('/api/health').flush({ repo_head: INDEX.current?.commit });
    http.expectOne((r) => r.url === '/api/code/crates').flush(CRATES);
  }

  /** Lets the address change and the page follow it, up to its questions to the tracker. */
  async function settle(): Promise<void> {
    await new Promise((done) => setTimeout(done));
    TestBed.tick();
  }

  async function click(target: HTMLElement | null | undefined): Promise<void> {
    if (!target) throw new Error('There is nothing to click');
    target.focus();
    target.click();
    await settle();
  }

  async function answerCrate(files = FILES, top: CodeSymbol[] = TOP): Promise<void> {
    http.expectOne((r) => r.url === '/api/code/files').flush(files);
    http.expectOne((r) => r.url === '/api/code/symbols').flush(top);
    await harness.fixture.whenStable();
  }

  async function answerOutline(): Promise<void> {
    http.expectOne((r) => r.url === '/api/code/outline').flush(OUTLINE);
    await harness.fixture.whenStable();
  }

  it('starts with all crates, without the choices for a tree', async () => {
    await open('/code');
    await harness.fixture.whenStable();
    expect(trail()).toEqual(['Code']);
    expect(all('app-crate-list [data-crate]').map(words)).toEqual(CRATES.map((c) => c.crate));
    expect(words(all('app-crate-list tr.mat-mdc-row')[1])).toMatch(
      /scx-blend ?380 ?546,828 ?16,285/,
    );
    expect(words(page.querySelector('app-crate-list [role="status"]'))).toBe('5 crates');
    expect(page.querySelector('app-stepper')).toBeNull();
    expect(page.querySelector('mat-button-toggle-group')).toBeNull();
  });

  it('narrows and sorts the crates through the address', async () => {
    await open('/code?q=nurbs&sort=lines');
    await harness.fixture.whenStable();
    expect(all('app-crate-list [data-crate]').map(words)).toEqual([
      'scx-nurbs-surface',
      'scx-nurbs',
    ]);
    expect(words(page.querySelector('app-crate-list [role="status"]'))).toBe('2 of 5 crates');
    const sort = harness.fixture.debugElement.query(By.directive(MatSort)).injector.get(MatSort);
    sort.sortChange.emit({ active: 'files', direction: 'asc' });
    await settle();
    expect(query()).toEqual({ q: 'nurbs', sort: 'files', dir: 'asc' });
  });

  it('goes from a crate to a file to a symbol, and back by the trail', async () => {
    await open('/code?q=base&up=3');
    await harness.fixture.whenStable();
    await click(all('app-crate-list [data-crate="scx-base"]')[0]);
    // What narrowed the crates is gone, how a tree is shown is not
    expect(query()).toEqual({ crate: 'scx-base', up: '3' });
    await answerCrate([OUTLINE.file]);
    expect(trail()).toEqual(['Code', 'scx-base']);
    // The link that was pressed is gone, so the focus is where the trail says where one is
    expect(words(document.activeElement)).toBe('scx-base');

    await click(all(`app-crate-view [data-file="${FILE}"]`)[0]);
    expect(query()).toEqual({ file: FILE, up: '3' });
    await answerOutline();
    expect(trail()).toEqual(['Code', 'scx-base', 'src/error.rs']);

    const chain = OUTLINE.symbols[5];
    await click(all('app-file-outline [data-symbol]').find((a) => words(a) === chain.name));
    expect(query()).toEqual({ at: chain.id, up: '3' });
    const tree = http.expectOne((r) => r.url === '/api/code/tree');
    expect(tree.request.params.get('id')).toBe(chain.id);
    tree.flush({ ...TREE, root: chain });
    await harness.fixture.whenStable();
    expect(trail()).toEqual(['Code', 'scx-base', 'src/error.rs', 'chain']);
    expect(all('app-stepper').length).toBe(2);

    await click(all('app-code-trail a')[2]);
    expect(query()).toEqual({ file: FILE, up: '3' });
    await answerOutline();
    await click(all('app-code-trail a')[0]);
    expect(query()).toEqual({ up: '3' });
    expect(all('app-crate-list [data-crate]').length).toBe(5);
  });

  it('makes each place a step of the browser, back and forward', async () => {
    await open('/code');
    await harness.fixture.whenStable();
    TestBed.inject(Router).setUpLocationChangeListener();
    const location = TestBed.inject(Location);
    /** The router follows the browser a moment later. */
    const follow = async () => {
      await new Promise((done) => setTimeout(done, 20));
      await settle();
    };
    await click(all('app-crate-list [data-crate="scx-base"]')[0]);
    await answerCrate();
    location.back();
    await follow();
    expect(query()).toEqual({});
    expect(all('app-crate-list [data-crate]').length).toBe(5);
    location.forward();
    await follow();
    expect(query()).toEqual({ crate: 'scx-base' });
    await answerCrate();
    expect(trail()).toEqual(['Code', 'scx-base']);
  });

  it('leads from the facts of a symbol to its crate and its file', async () => {
    await open(`/code?at=${encodeURIComponent(TREE.root.id)}`);
    http.expectOne((r) => r.url === '/api/code/tree').flush(TREE);
    await harness.fixture.whenStable();
    expect(trail()).toEqual(['Code', 'scx-blend', 'src/rim.rs', 'floor_profile']);
    expect(all('app-symbol-facts [data-crate]').map(words)).toEqual(['scx-blend']);
    await click(all('app-symbol-facts [data-file]')[0]);
    expect(query()).toEqual({ file: TREE.root.path });
    await answerOutline();
  });

  it('shows a crate as folders of files, and what is referred to most', async () => {
    await open('/code?crate=scx-num');
    const asked = http.expectOne((r) => r.url === '/api/code/symbols');
    expect(asked.request.params.toString()).toBe('crate=scx-num&limit=20');
    asked.flush(TOP);
    http.expectOne('/api/code/files?crate=scx-num&limit=500').flush(FILES);
    await harness.fixture.whenStable();
    expect(all('app-crate-view summary').map(words)).toEqual([
      'src/ 2 files, 2,750 lines',
      'src/cert/ 2 files, 1,350 lines',
      'src/fmath/ 1 file, 500 lines',
    ]);
    expect(all('app-crate-view details[open]').length).toBe(3);
    expect(words(all('app-crate-view details li')[1])).toBe('vector3d.rs 2,450 lines 165 symbols');
    expect(words(page.querySelector('app-crate-view [role="status"]'))).toBe('5 files');
    expect(words(all('app-crate-view [data-symbol]')[0])).toContain(
      '10,878 symbols call or use it',
    );
  });

  it('lists the functions of a crate with the worst scores, by the one that is chosen', async () => {
    const metrics = { cognitive: 661, cyclomatic: 638, ploc: 1727, mi: -160.9 };
    await open('/code?crate=scx-num', SCORED_INDEX);
    http.expectOne((r) => r.url === '/api/code/files').flush(FILES);
    http.expectOne((r) => r.url === '/api/code/symbols' && !r.params.has('sort')).flush(TOP);
    // They are asked for only once the index says that there are any
    await settle();
    http
      .expectOne('/api/code/symbols?crate=scx-num&sort=cognitive&limit=10')
      .flush([symbol(7, 'pair', { crate: 'scx-num', metrics })], {
        headers: { 'X-Total-Count': '3081' },
      });
    await harness.fixture.whenStable();
    const list = () => words(page.querySelector('app-crate-scores'));
    expect(list()).toContain(
      'cognitive 661, cyclomatic 638, 1,727 lines of code, maintainability index -160.9',
    );
    expect(list()).toContain('1 of 3,081 functions');
    await click(all('app-crate-scores mat-chip-option button')[3]);
    http.expectOne('/api/code/symbols?crate=scx-num&sort=mi&limit=10').flush([]);
    await harness.fixture.whenStable();
    expect(list()).toContain('The lowest is the worst');
  });

  it('shows the score of each function in an outline, if there are any', async () => {
    await open(`/code?file=${encodeURIComponent(FILE)}`);
    const metrics = { cognitive: 34, cyclomatic: 12, ploc: 88, mi: 14.2 };
    const [first, second, ...rest] = OUTLINE.symbols;
    http
      .expectOne((r) => r.url === '/api/code/outline')
      .flush({
        ...OUTLINE,
        symbols: [first, { ...second, metrics }, ...rest],
      });
    await harness.fixture.whenStable();
    const [score, ...others] = all('app-file-outline [data-score]');
    expect([words(score), others.length]).toEqual(['cognitive 34', 0]);
    expect(score.getAttribute('title')).toContain('maintainability index 14.2');
    expect(score.classList).toContain('hard');
  });

  it('lists the similar pairs of a crate, in pages', async () => {
    const pair = (n: number) => ({
      a: symbol(n, 'size', { crate: 'scx-curve' }),
      b: symbol(n + 1, 'size_of', { crate: 'scx-num' }),
      score: 0.885,
      by: { semantic: 0.885 },
      lines: 14,
      same: 0.83,
    });
    const headers = { 'X-Total-Count': '22' };
    await open('/code?crate=scx-num', PAIRS_INDEX);
    http.expectOne((r) => r.url === '/api/code/files').flush(FILES);
    http.expectOne((r) => r.url === '/api/code/symbols').flush(TOP);
    // The pairs are asked for only once the index says that there are any
    await settle();
    http.expectOne('/api/code/similar?crate=scx-num&limit=20').flush(
      Array.from({ length: 20 }, (_, i) => pair(100 + 2 * i)),
      { headers },
    );
    await harness.fixture.whenStable();
    const pairs = () => all('app-crate-view [data-pair]');
    expect(pairs().length).toBe(20);
    // The one of this crate first
    expect([...pairs()[0].querySelectorAll('a')].map(words)).toEqual(['size_of', 'size']);
    expect(words(pairs()[0])).toContain('89% alike in what they do, 83% of the text is equal');
    await click(all('app-crate-pairs button')[0]);
    http
      .expectOne('/api/code/similar?crate=scx-num&limit=20&offset=20')
      .flush([pair(200), pair(202)], { headers });
    await harness.fixture.whenStable();
    expect(pairs().length).toBe(22);
    expect(words(all('app-crate-pairs button')[0])).toBe('All are shown');
  });

  it('shows what changed in a file, and leads on with the commits in the address', async () => {
    const FROM = 'aaaa3c1eec';
    await open(`/code?file=${encodeURIComponent(FILE)}&since=${FROM}`, TWO_INDEXES);
    const [kind, ...rest] = OUTLINE.symbols;
    http
      .expectOne((r) => r.url === '/api/code/outline' && r.params.get('since') === FROM)
      .flush({
        ...OUTLINE,
        file: { ...OUTLINE.file, changes: { added: 0, changed: 1, removed: 1 } },
        symbols: [{ ...kind, change: 'changed' }, ...rest],
        removed: [symbol(90, 'gone', { start: 5, end: 9 })],
      });
    await harness.fixture.whenStable();
    expect(words(all('app-file-outline li[data-change="changed"]')[0])).toContain('changed');
    expect(words(all('app-file-outline li[data-change="removed"]')[0])).toContain(
      'was in lines 5 to 9',
    );
    await click(all('app-file-outline [data-only="changed"] button')[0]);
    expect(query()).toEqual({ file: FILE, since: FROM, changed: '1' });
    expect(all('app-file-outline [data-symbol]').length).toBe(1);

    await click(all('app-file-outline a[data-changes]')[0]);
    expect(query()).toEqual({ file: FILE, since: FROM, show: 'changes' });
    http
      .expectOne((r) => r.url === '/api/code/diff/symbols' && r.params.get('from') === FROM)
      .flush([
        { ...kind, change: 'changed', sig_was: 'enum ErrorKind', lines_was: [11, 20] },
        { ...symbol(90, 'gone', { start: 5, end: 9 }), path: FILE, change: 'removed' },
      ]);
    await harness.fixture.whenStable();
    const rows = all('app-code-changes li[data-change]');
    expect(words(rows[0])).toContain('Before: enum ErrorKind');
    expect(rows[1].querySelector('a')).toBeNull();
    await click(all('app-code-changes [data-back]')[0]);
    expect(query()).toEqual({ file: FILE, since: FROM });
    http.expectOne((r) => r.url === '/api/code/outline').flush(OUTLINE);
    await harness.fixture.whenStable();
  });

  it('closes the folders of a large crate until it is narrowed', async () => {
    const many = Array.from({ length: 101 }, (_, i) => ({
      ...FILES[0],
      path: `crates/scx-num/src/part/f${i}.rs`,
    }));
    await open('/code?crate=scx-num');
    await answerCrate(many);
    expect(all('app-crate-view details[open]').length).toBe(0);
    await harness.navigateByUrl('/code?crate=scx-num&q=f100');
    await harness.fixture.whenStable();
    expect(all('app-crate-view details[open]').length).toBe(1);
    expect(words(page.querySelector('app-crate-view [role="status"]'))).toBe('1 of 101 files');
  });

  it('says so of a crate from outside, and of one that does not exist', async () => {
    await open('/code?crate=core');
    await answerCrate([]);
    expect(words(page.querySelector('app-crate-view'))).toContain('has no file in scx');
    expect(all('app-crate-view [data-symbol]').length).toBe(1);

    await harness.navigateByUrl('/code?crate=nowhere');
    TestBed.tick();
    http
      .expectOne((r) => r.url === '/api/code/files')
      .flush({ detail: 'No such crate' }, { status: 404, statusText: 'Not found' });
    http.expectOne((r) => r.url === '/api/code/symbols').flush([]);
    await harness.fixture.whenStable();
    expect(words(page.querySelector('app-crate-view'))).toContain('no crate called "nowhere"');
    expect(page.querySelector('[role="alert"]')).toBeNull();
  });

  it('shows the outline of a file under the owners of its symbols', async () => {
    await open(`/code?file=${encodeURIComponent('src/error.rs')}`);
    expect(trail()).toEqual(['Code', 'src/error.rs']);
    await answerOutline();
    // Only the end of the path was asked for; the trail knows the whole of it now
    expect(trail()).toEqual(['Code', 'scx-base', 'src/error.rs']);
    expect(all('app-file-outline h3').map(words)).toEqual(['ErrorKind', '<ErrorKind as Display>']);
    expect(words(all('app-file-outline li.row')[0])).toBe(
      'ErrorKind pub enum ErrorKind lines 11 to 26 used by 544',
    );
    expect(all('app-file-outline li.row svg')[0].getAttribute('aria-label')).toBe('Enum');
    expect(words(page.querySelector('app-file-outline [role="status"]'))).toBe(
      '7 symbols in 166 lines',
    );
  });

  it('narrows the outline by kind and by name', async () => {
    await open(`/code?file=${encodeURIComponent(FILE)}&q=e`);
    await answerOutline();
    const chips = all('app-file-outline mat-chip-option button');
    expect(chips.map(words)).toEqual(['3 functions', '1 struct', '1 enum', '2 enum variants']);
    await click(chips[3]);
    expect(query()).toEqual({ file: FILE, q: 'e', kind: 'variant' });
    await harness.navigateByUrl(`/code?file=${encodeURIComponent(FILE)}&q=ref&kind=variant`);
    await harness.fixture.whenStable();
    expect(all('app-file-outline [data-symbol]').map(words)).toEqual(['Refused']);
    expect(words(page.querySelector('app-file-outline [role="status"]'))).toBe('1 of 7 symbols');
  });

  it('offers the files when an ending fits several, and says when none does', async () => {
    await open('/code?file=error.rs');
    const candidates = [OUTLINE.file, { ...OUTLINE.file, path: 'crates/scx-ssi/src/error.rs' }];
    http
      .expectOne((r) => r.url === '/api/code/outline')
      .flush(
        { detail: { message: '2 files fit', candidates } },
        { status: 409, statusText: 'Conflict' },
      );
    await harness.fixture.whenStable();
    expect(words(page.querySelector('app-file-outline .message'))).toContain('2 files end in');
    await click(all('app-file-outline [data-file]')[1]);
    expect(query()).toEqual({ file: 'crates/scx-ssi/src/error.rs' });
    http
      .expectOne((r) => r.url === '/api/code/outline')
      .flush({ detail: 'No such file' }, { status: 404, statusText: 'Not found' });
    await harness.fixture.whenStable();
    expect(words(page.querySelector('app-file-outline .message'))).toContain(
      'The index has no file',
    );
    expect(page.querySelector('[role="alert"]')).toBeNull();
  });

  it('says when the outline did not load, and loads it again', async () => {
    await open(`/code?file=${encodeURIComponent(FILE)}`);
    http
      .expectOne((r) => r.url === '/api/code/outline')
      .flush({ detail: 'The database is busy' }, { status: 500, statusText: 'Error' });
    await harness.fixture.whenStable();
    expect(words(page.querySelector('[role="alert"]'))).toContain('The outline did not load.');
    page.querySelector<HTMLElement>('[role="alert"] button')?.click();
    TestBed.tick();
    await answerOutline();
    expect(all('app-file-outline li.row').length).toBe(7);
  });

  it('offers crates before symbols in the search field', async () => {
    await open('/code');
    await harness.fixture.whenStable();
    const box = page.querySelector('app-symbol-search input') as HTMLInputElement;
    box.focus();
    box.value = 'nurbs';
    box.dispatchEvent(new Event('input'));
    await new Promise((done) => setTimeout(done, 400));
    TestBed.tick();
    http.expectOne('/api/code/symbols?q=nurbs&limit=20').flush([symbol(3, 'nurbs')]);
    await harness.fixture.whenStable();
    const options = [...document.querySelectorAll<HTMLElement>('mat-option')];
    expect(options.slice(0, 2).map(words)).toEqual([
      'scx-nurbs Crate, 58 files',
      'scx-nurbs-surface Crate, 71 files',
    ]);
    expect(words(options[2])).toContain('nurbs Function in scx-blend');
    await click(options[1]);
    expect(query()).toEqual({ crate: 'scx-nurbs-surface' });
    await answerCrate();
  });
});
