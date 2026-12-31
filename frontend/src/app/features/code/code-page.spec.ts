import { BreakpointObserver, BreakpointState } from '@angular/cdk/layout';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import type { MockInstance } from 'vitest';
import { provideIcons } from '../../core/icons';
import { CodeIndexState, CodeTree } from '../../core/models';
import { wayTo } from './browse-model';
import {
  CRATES,
  INDEX,
  LOADING,
  PAIRS_INDEX,
  SIMILAR_TREE,
  TREE,
  TWO_INDEXES,
  row,
  symbol,
} from './code-example';
import { CodePage } from './code-page';

const ID = TREE.root.id;

describe('CodePage', () => {
  let fixture: ComponentFixture<CodePage>;
  let http: HttpTestingController;
  let page: HTMLElement;
  let go: MockInstance<Router['navigate']>;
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
    fixture = TestBed.createComponent(CodePage);
    http = TestBed.inject(HttpTestingController);
    page = fixture.nativeElement as HTMLElement;
  });

  afterEach(() => {
    http.verify();
    vi.restoreAllMocks();
  });

  const words = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, ' ').trim();
  const node = (key: string) => page.querySelector<SVGGElement>(`[data-key="${key}"]`);
  const keys = () =>
    [...page.querySelectorAll('[data-key]')].map((g) => g.getAttribute('data-key'));
  const facts = () => words(page.querySelector('app-symbol-facts'));
  const button = (name: string) => {
    const found = [...page.querySelectorAll('button')].find(
      (b) => words(b) === name || b.getAttribute('aria-label') === name,
    );
    if (!found) throw new Error(`There is no button ${name}`);
    return found;
  };
  const wentTo = (queryParams: Record<string, unknown>, step = false) =>
    expect(go).toHaveBeenLastCalledWith(
      [],
      expect.objectContaining({ queryParams, replaceUrl: !step }),
    );
  /** The next question for a tree, with what it asks for. */
  const asked = () => {
    TestBed.tick();
    const request = http.expectOne((r) => r.url === '/api/code/tree');
    const params = request.request.params;
    return {
      request,
      params: Object.fromEntries(params.keys().map((key) => [key, params.get(key)])),
    };
  };

  async function begin(
    at?: string,
    index: CodeIndexState = INDEX,
    head = '73563c1eec',
  ): Promise<void> {
    fixture.componentRef.setInput('at', at);
    TestBed.tick();
    http.expectOne('/api/code/index').flush(index);
    http.expectOne('/api/health').flush({ repo_head: head });
    http.expectOne('/api/code/crates').flush(CRATES);
    if (!at) await fixture.whenStable();
  }

  async function show(tree: CodeTree = TREE, index = INDEX): Promise<void> {
    await begin(tree.root.id, index);
    asked().request.flush(tree);
    await fixture.whenStable();
  }

  it('shows the crates before a symbol is picked, and asks for no tree', async () => {
    await begin();
    expect(page.querySelectorAll('app-crate-list [data-crate]').length).toBe(CRATES.length);
    expect(words(page.querySelector('.about'))).toContain('Index of commit 73563c1eec, built');
    expect(page.querySelector('.stale')).toBeNull();
  });

  it('puts a symbol that was found into the address, as a step', async () => {
    await begin();
    const box = page.querySelector('app-symbol-search input') as HTMLInputElement;
    box.focus();
    box.value = 'floor';
    box.dispatchEvent(new Event('input'));
    await new Promise((done) => setTimeout(done, 400));
    TestBed.tick();
    http
      .expectOne('/api/code/symbols?q=floor&limit=20')
      .flush([TREE.root, TREE.down[1]], { headers: { 'X-Total-Count': '31' } });
    await fixture.whenStable();
    const options = [...document.querySelectorAll('mat-option')];
    expect(words(options[0])).toBe(`floor_profile Function in scx-blend ${ID}`);
    expect(words(options[1])).toContain('Standard library, in alloc');
    expect(words(options[2])).toContain('29 more match');
    (options[0] as HTMLElement).click();
    wentTo(wayTo({ at: ID }), true);
  });

  it('draws the symbol with both sides, and shows its facts', async () => {
    await show();
    expect(keys()).toEqual(['middle', 'up:2', 'up:3', 'up:4', 'down:5', 'down:6']);
    expect(words(page.querySelector('.about [role="status"]'))).toBe('3 callers, 2 callees');
    expect(facts()).toContain('Follows the rim.');
    expect(facts()).toContain('fn floor_profile(rim: &Rim) -> Result<Profile>');
    expect(facts()).toContain('crates/scx-blend/src/rim.rs');
    expect(facts()).toContain('10 to 15');
    const counts = [...page.querySelectorAll('app-symbol-facts dd')].slice(-2).map(words);
    expect(counts).toEqual(['1 symbol', '2 symbols']);
    expect(page.querySelector('app-symbol-facts app-command-line')?.textContent).toContain(ID);
  });

  it('asks again with other steps and other kinds of relation', async () => {
    fixture.componentRef.setInput('up', '3');
    await begin(ID);
    const first = asked();
    expect(first.params).toEqual({ id: ID, up: '3', down: '2', kinds: 'calls,implements' });
    first.request.flush(TREE);
    await fixture.whenStable();

    button('One step more of callers').click();
    wentTo({ up: 4 });
    button('One step less of callees').click();
    wentTo({ down: 1 });
    const chips = [...page.querySelectorAll<HTMLElement>('mat-chip-option button')];
    chips.find((chip) => words(chip) === 'Uses')?.click();
    wentTo({ kinds: 'calls,uses,implements' });

    fixture.componentRef.setInput('kinds', 'uses');
    fixture.componentRef.setInput('down', '0');
    const second = asked();
    expect(second.params).toEqual({ id: ID, up: '3', down: '0', kinds: 'uses' });
    // The picture stays until the next one is there
    expect(keys().length).toBe(6);
    second.request.flush({ ...TREE, down: [] });
    await fixture.whenStable();
    expect(keys().length).toBe(4);
  });

  it('says at a branch that was cut how much is missing and why', async () => {
    await show();
    expect(words(node('up:3')?.querySelector('.more'))).toBe('+14');
    expect(node('up:3')?.getAttribute('aria-label')).toContain('further away than the steps');
    expect(words(node('down:5')?.querySelector('.more'))).toBe('+1,400');
    expect(words(node('down:5')?.querySelector('title'))).toContain('too many to follow');
    expect(node('up:4')?.querySelector('.more')).toBeNull();
    expect(node('down:6')?.getAttribute('data-home')).toBe('outside');
  });

  describe('the names of the symbols in the picture', () => {
    beforeEach(() =>
      show({
        ...TREE,
        cut: { up: { more: 10855, why: 'limit' }, down: { more: 3, why: 'size' } },
        down: [
          ...TREE.down,
          row(7, 'farthest_from_segment_end', 1, { owner: '<Rim as Far>' }),
          row(8, 'knot_vector', 1, {
            crate: 'scx-nurbs-surface',
            owner: 'NurbsSurface<D>',
            more: 2,
            why: 'depth',
          }),
        ],
      }),
    );

    const items = () => [...page.querySelectorAll('[role="treeitem"]')];
    const label = (key: string) => node(key)?.getAttribute('aria-label');
    /** What is drawn inside a symbol, spaces between the texts included; a title is not drawn. */
    const drawnParts = (item: Element) =>
      [...item.childNodes].filter(
        (part) => part.nodeType !== Node.COMMENT_NODE && part.nodeName !== 'title',
      );

    // The rule of axe, "label-content-name-mismatch": it compares words, not letters, and takes
    // what is drawn even where it is hidden from a screen reader
    it('hold all the words that are drawn, in one run', () => {
      const wordsOf = (text: string) =>
        ` ${text
          .toLowerCase()
          .split(/[^\p{L}\p{N}]+/u)
          .filter(Boolean)
          .join(' ')} `;
      expect(items().length).toBe(8);
      for (const item of items()) {
        const drawn = wordsOf(
          drawnParts(item)
            .map((part) => part.textContent)
            .join(''),
        );
        expect(drawn.trim()).not.toBe('');
        expect(wordsOf(item.getAttribute('aria-label') ?? '')).toContain(drawn);
      }
    });

    it('stand apart: there is a space between the texts of a symbol', () => {
      for (const item of items()) {
        const texts = drawnParts(item)
          .map((part) => (part.nodeName === 'text' ? 'T' : part.textContent))
          .join('')
          .trim();
        expect(texts).toMatch(/^T(\s+T)+$/);
      }
    });

    it('go on with what the drawn texts do not say', () => {
      expect(label('middle')).toBe(
        'floor_profile scx-blend 10,855 more callers 3 more callees. Function, in the middle. ' +
          'More callers: only those used most are shown. ' +
          'More callees: there is no room for more on this side.',
      );
      expect(label('up:3')).toBe(
        'blend scx-blend +14. Function, calls fill. ' +
          '14 more callers: further away than the steps chosen.',
      );
      expect(label('down:6')).toBe(
        'push Vec<T, A> in alloc. Standard library, called by floor_profile.',
      );
      // Shortened: the name, then the second line. The whole of it follows
      expect(label('down:7')).toBe(
        'farthest_from_segme… Rim as Far. ' +
          'farthest_from_segment_end, Function in scx-blend, called by floor_profile.',
      );
      expect(words(node('down:8')?.querySelector('.place'))).toMatch(/^NurbsSurface<D> in .*…$/);
      expect(label('down:8')).toMatch(
        /^knot_vector NurbsSurface<D> in .*… \+2\. of NurbsSurface<D>, Function in scx-nurbs-surface, called by floor_profile\. 2 more callees: /,
      );
    });
  });

  it('says at the middle too what is left out on either side', async () => {
    await show({
      ...TREE,
      cut: { up: { more: 10855, why: 'limit' }, down: { more: 0, why: '' } },
    });
    const beside = [...(node('middle')?.querySelectorAll('.more') ?? [])].map(words);
    expect(beside).toEqual(['10,855 more callers']);
    expect(facts()).toContain('10,855 more callers: only those used most are shown.');
  });

  it('asks again without the symbols from outside scx', async () => {
    await show();
    page.querySelector<HTMLElement>('mat-slide-toggle button')?.click();
    wentTo({ outside: 0 });
    fixture.componentRef.setInput('outside', '0');
    const next = asked();
    expect(next.params['external']).toBe('0');
    // The words belong to the picture that is still there
    expect(words(page.querySelector('.about'))).not.toContain('hidden');
    next.request.flush({ ...TREE, down: [TREE.down[0]] });
    await fixture.whenStable();
    expect(keys()).not.toContain('down:6');
    expect(words(page.querySelector('.about'))).toContain('1 callee, outside symbols hidden');
  });

  it('chooses with a click, and puts in the middle with the button or a double click', async () => {
    await show();
    node('up:2')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await fixture.whenStable();
    expect(node('up:2')?.getAttribute('aria-selected')).toBe('true');
    expect(facts()).toContain('Calls floor_profile 2 times');
    expect(facts()).toContain('First in line 21 of rim.rs');
    expect(go).not.toHaveBeenCalled();

    button('Put in the middle').click();
    wentTo(wayTo({ at: TREE.up[0].id }), true);
    node('down:5')?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    wentTo(wayTo({ at: TREE.down[0].id }), true);
    expect(document.activeElement).toBe(node('middle'));
  });

  it('walks with the arrow keys, lights the way to the middle and chooses with Enter', async () => {
    await show();
    const press = async (key: string) => {
      document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      await fixture.whenStable();
    };
    expect(page.querySelectorAll('[data-key][tabindex="0"]').length).toBe(1);
    node('middle')?.focus();
    await press('ArrowLeft');
    await press('ArrowLeft');
    expect(document.activeElement).toBe(node('up:3'));
    expect(node('up:3')?.getAttribute('tabindex')).toBe('0');
    const lit = [...page.querySelectorAll('.node.lit')].map((g) => g.getAttribute('data-key'));
    expect(lit).toEqual(['middle', 'up:2', 'up:3']);
    await press('Enter');
    expect(facts()).toContain('14 more callers');
  });

  it('gives the same as a list, which a narrow window starts with', async () => {
    narrow.next({ matches: true, breakpoints: {} });
    await show();
    expect(page.querySelector('app-tree-picture')).toBeNull();
    const [up, down] = [...page.querySelectorAll('app-tree-list section')];
    expect(words(up.querySelector('h2'))).toBe('What refers to floor_profile');
    expect([...up.querySelectorAll('li li .name')].map(words)).toEqual(['blend', 'close']);
    expect(words(up)).toContain('calls floor_profile 2 times');
    expect(words(up)).toContain('first in line 21 of rim.rs');
    expect(words(up)).toContain('14 more callers');
    expect(words(down)).toContain('of Vec<T, A>, Standard library, in alloc');

    up.querySelector<HTMLElement>('li .name')?.click();
    await fixture.whenStable();
    expect(facts()).toContain('fill');
    up.querySelector<HTMLElement>('.to-middle')?.click();
    wentTo(wayTo({ at: TREE.up[0].id }), true);

    fixture.componentRef.setInput('view', 'picture');
    await fixture.whenStable();
    expect(page.querySelector('app-tree-picture')).not.toBeNull();
  });

  it('says that there is no index yet, and how to make one', async () => {
    await begin(undefined, { ...INDEX, current: null, indexes: [] });
    const message = words(page.querySelector('.message'));
    expect(message).toContain('no index');
    expect(message).toContain('..\\code-index\\run_index.ps1');
    button('Look again').click();
    TestBed.tick();
    http.expectOne('/api/code/index').flush(INDEX);
    // The answer arrives before the page asks for the crates of the new index
    await new Promise((done) => setTimeout(done));
    TestBed.tick();
    http.expectOne('/api/code/crates').flush(CRATES);
    await fixture.whenStable();
    expect(page.querySelector('.message')).toBeNull();
    expect(page.querySelector('app-crate-list')).not.toBeNull();
  });

  it('says how far a load is, and loads the tree when it is done', async () => {
    await begin(ID, { current: null, indexes: [], loading: LOADING, failed: null });
    asked().request.flush(
      { detail: 'No code index is loaded' },
      { status: 404, statusText: 'Not found' },
    );
    await fixture.whenStable();
    expect(words(page.querySelector('.about'))).toContain('A new index is being loaded: 40%');
    expect(words(page.querySelector('.message'))).toContain('no index');
    expect(page.querySelector('[role="alert"]')).toBeNull();

    await new Promise((done) => setTimeout(done, 1700));
    TestBed.tick();
    http.expectOne('/api/code/index').flush(INDEX);
    // The answer arrives before the page asks for the tree and the crates again
    await new Promise((done) => setTimeout(done));
    asked().request.flush(TREE);
    http.expectOne('/api/code/crates').flush(CRATES);
    await fixture.whenStable();
    expect(keys().length).toBe(6);
    expect(words(page.querySelector('.about'))).not.toContain('being loaded');
  });

  it('says why the last load failed', async () => {
    const failed = {
      id: 2,
      commit: 'aaaaaaaaaa',
      started_at: '2026-12-31T18:00:00Z',
      ended_at: '2026-12-31T18:01:00Z',
      error: 'edges.jsonl ends early',
    };
    await begin(undefined, { ...INDEX, failed });
    expect(words(page.querySelector('.stale'))).toContain('edges.jsonl ends early');
  });

  it('warns when the clone is at another commit than the index', async () => {
    await begin(undefined, INDEX, 'aaaaaaaaaa');
    expect(words(page.querySelector('.stale'))).toContain('at another commit now, aaaaaaaaaa');
  });

  it('offers the symbols to pick from when the name fits several', async () => {
    await begin('close_end');
    const candidates = [symbol(7, 'close_end'), symbol(8, 'close_end', { crate: 'scx-curve' })];
    asked().request.flush(
      { detail: { message: "2 symbols fit 'close_end'.", candidates } },
      { status: 409, statusText: 'Conflict' },
    );
    await fixture.whenStable();
    expect(page.querySelector('[role="alert"]')).toBeNull();
    expect(words(page.querySelector('.message'))).toContain('2 symbols fit "close_end"');
    const choices = page.querySelectorAll<HTMLElement>('.candidates button');
    choices[1].click();
    wentTo(wayTo({ at: candidates[1].id }), true);
  });

  it('says what went wrong and loads again', async () => {
    await begin('nowhere');
    asked().request.flush(
      { detail: 'No symbol is called nowhere' },
      { status: 404, statusText: 'Not found' },
    );
    await fixture.whenStable();
    expect(words(page.querySelector('[role="alert"]'))).toContain(
      'The tree did not load. No symbol is called nowhere',
    );
    button('Load the tree again').click();
    asked().request.flush(TREE);
    await fixture.whenStable();
    expect(keys().length).toBe(6);
  });

  it('shows what is similar to the middle, and hides it through the address', async () => {
    await show(SIMILAR_TREE, PAIRS_INDEX);
    expect(keys().slice(-2)).toEqual(['similar:7', 'similar:8']);
    expect(node('similar:7')?.getAttribute('aria-label')).toBe(
      'roof_profile scx-blend 93% alike, 95% equal text. Function, similar to floor_profile.',
    );
    expect(node('up:2')?.getAttribute('aria-label')).toBe(
      'fill scx-blend 2. Function, calls floor_profile 2 times, has 2 similar symbols.',
    );
    expect(words(node('middle')?.querySelector('.more'))).toBe('1 more similar symbol');
    node('similar:8')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await fixture.whenStable();
    expect(facts()).toContain('4% of the text is equal');

    page.querySelector<HTMLElement>('[data-similar-choice] button')?.click();
    wentTo({ similar: 0 });
  });

  it('has nothing about similar symbols where the index has none', async () => {
    const note = 'Run code-index\\run_similar.ps1.';
    const current = INDEX.current && { ...INDEX.current, similar_note: note };
    await show(TREE, { ...INDEX, current });
    expect(page.querySelector('[data-similar-choice]')).toBeNull();
    expect(words(page.querySelector('app-picture-legend'))).not.toContain('similar');
    expect(words(page.querySelector('.about'))).toContain(note);
  });

  it('gives no choice of commits where only one is loaded', async () => {
    await show();
    expect(page.querySelector('[data-commit-choice], [data-since-choice]')).toBeNull();
    expect(words(page.querySelector('.about'))).toContain('Index of commit 73563c1eec, built');
  });

  it('lets one choose the commit, and one to compare it with', async () => {
    const [newest, older] = TWO_INDEXES.indexes;
    fixture.componentRef.setInput('commit', 'aaaa3c1eec');
    fixture.componentRef.setInput('since', '73563c1eec');
    fixture.componentRef.setInput('at', ID);
    TestBed.tick();
    http.expectOne('/api/code/index').flush(TWO_INDEXES);
    http.expectOne('/api/health').flush({ repo_head: newest.commit });
    http.expectOne('/api/code/crates?commit=aaaa3c1eec&since=73563c1eec').flush(CRATES);
    const { request, params } = asked();
    expect([params['commit'], params['since']]).toEqual(['aaaa3c1eec', '73563c1eec']);
    request.flush({ ...TREE, up: [{ ...TREE.up[0], change: 'added' }] });
    await fixture.whenStable();

    expect(node('up:2')?.getAttribute('data-change')).toBe('added');
    expect(node('up:2')?.getAttribute('aria-label')).toContain(', new.');
    expect(words(page.querySelector('.about'))).toContain('This is not the newest');
    const pick = (selector: string, value: string) => {
      const select = page.querySelector(selector) as HTMLSelectElement;
      select.value = value;
      select.dispatchEvent(new Event('change'));
    };
    expect(page.querySelector<HTMLSelectElement>('[data-commit-choice]')?.value).toBe(
      `${older.id}`,
    );
    pick('[data-since-choice]', '');
    wentTo({ since: null });
    // It was the one compared with, so there is nothing to compare any more
    pick('[data-commit-choice]', `${newest.id}`);
    wentTo({ commit: null, since: null });
  });

  it('says so when the commit of the address is not loaded, and offers those that are', async () => {
    fixture.componentRef.setInput('commit', 'bbbb');
    fixture.componentRef.setInput('at', ID);
    TestBed.tick();
    const gone = { status: 404, statusText: 'Not found' };
    http.expectOne('/api/code/index').flush(TWO_INDEXES);
    http.expectOne('/api/health').flush({ repo_head: '' });
    http.expectOne('/api/code/crates?commit=bbbb').flush({ detail: 'No such commit' }, gone);
    asked().request.flush({ detail: 'No such commit' }, gone);
    await fixture.whenStable();
    const message = page.querySelector('[data-missing-commit]');
    expect(words(message)).toContain('names commit "bbbb"');
    message?.querySelectorAll('button')[1].click();
    wentTo({ commit: 'aaaa3c1eec', since: null });
  });

  it('says so of a symbol without any relation', async () => {
    await show({ ...TREE, root: { ...TREE.root, in: 0, out: 0 }, up: [], down: [] });
    expect(keys()).toEqual(['middle']);
    expect([...page.querySelectorAll('.empty')].map(words)).toEqual([
      'Nothing in scx refers to floor_profile.',
      'floor_profile refers to no other symbol.',
    ]);
  });
});
