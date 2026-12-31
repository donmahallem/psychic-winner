import { Pull } from '../../core/models';
import {
  NO_TITLE,
  ORDERS,
  clashRequest,
  listRequest,
  orderFrom,
  orderId,
  orderToAddress,
  orderWords,
  pathsFrom,
  rowOf,
  statesFrom,
  statesToText,
  syncOf,
  withFindings,
} from './pulls-model';

function pull(change: Partial<Pull> = {}): Pull {
  return {
    number: 2407,
    title: 'A search that ends',
    author: 'someone',
    state: 'OPEN',
    ci: 'pass',
    unresolved: 0,
    maintainer_note: '',
    maintainer_at: null,
    landed_commit: '',
    changed_files: 1,
    synced_at: '2026-12-29T08:00:00',
    findings: [],
    ...change,
  };
}

describe('a pull request', () => {
  it('says its state in one form, in colour and in words', () => {
    const look = (change: Partial<Pull>) => {
      const { state, words } = rowOf(pull(change));
      return [state, words];
    };
    expect(look({})).toEqual(['review', 'open']);
    expect(look({ state: 'DRAFT', ci: 'pending' })).toEqual(['review', 'draft, CI pending']);
    expect(look({ ci: 'fail' })).toEqual(['blocked', 'open, CI fail']);
    expect(look({ state: 'CLOSED', landed_commit: 'ea04dff' })).toEqual(['done', 'on main']);
  });

  it('says that it was never synced, in place of a title', () => {
    const row = rowOf(pull({ state: '', title: '', ci: '', synced_at: null }));
    expect(row).toMatchObject({ words: 'not synced', title: NO_TITLE, known: false });
  });

  it('counts open threads only where somebody has to answer them', () => {
    expect(rowOf(pull({ unresolved: 2 })).threads).toBe(2);
    expect(rowOf(pull({ unresolved: 2, state: 'CLOSED' })).threads).toBe(0);
  });

  it('names its findings by what it is to them', () => {
    const row = rowOf(
      pull({
        findings: [
          { id: 30, role: 'waits_for', status: 'blocked' },
          { id: 12, role: 'fixes', status: 'in_review' },
          { id: 7, role: 'fixes', status: 'done' },
        ],
      }),
    );
    expect(row.links.map((g) => [g.phrase, g.findings.map((f) => f.id)])).toEqual([
      ['Fixes', ['F7', 'F12']],
      ['Awaited by', ['F30']],
    ]);
    expect(row.links[0].findings[1].words).toBe('in review');
  });
});

describe('the list of pull requests', () => {
  it('reads the states from the address: the open ones at first', () => {
    expect(statesFrom(undefined)).toEqual(['open']);
    expect(statesFrom('nonsense')).toEqual(['open']);
    expect(statesFrom('CLOSED,landed')).toEqual(['landed', 'closed']);
    expect(statesFrom('unsynced')).toEqual(['unsynced']);
    expect(statesFrom('all')).toEqual([]);
  });

  it('writes them back, leaving out what is usual', () => {
    expect(statesToText(['open'])).toBeNull();
    expect(statesToText([])).toBe('all');
    expect(statesToText(['closed', 'draft'])).toBe('draft,closed');
  });

  it('reads the order from the address, each in its usual direction', () => {
    expect(orderFrom(undefined, undefined)).toEqual({ key: 'number', dir: 'desc' });
    expect(orderFrom('title', undefined)).toEqual({ key: 'title', dir: 'asc' });
    expect(orderFrom('wrote', 'asc')).toEqual({ key: 'wrote', dir: 'asc' });
    expect(orderFrom('nonsense', 'up')).toEqual({ key: 'number', dir: 'desc' });
    // As `mat-sort` says that there is no direction
    expect(orderFrom('author', '')).toEqual({ key: 'author', dir: 'asc' });
  });

  it('writes the order back, leaving out what is usual', () => {
    expect(orderToAddress({ key: 'number', dir: 'desc' })).toEqual({ sort: null, dir: null });
    expect(orderToAddress({ key: 'number', dir: 'asc' })).toEqual({ sort: null, dir: 'asc' });
    expect(orderToAddress({ key: 'title', dir: 'asc' })).toEqual({ sort: 'title', dir: null });
  });

  it('has a name for every order', () => {
    expect(new Set(ORDERS.map(orderId)).size).toBe(10);
    expect(new Set(ORDERS.map(orderWords)).size).toBe(10);
  });

  it('asks the tracker for a page of what was chosen', () => {
    expect(
      listRequest({
        q: ' sweep ',
        states: ['open', 'landed'],
        linked: true,
        order: { key: 'title', dir: 'desc' },
        page: { index: 2, size: 25 },
      }),
    ).toEqual({
      url: '/api/pulls',
      params: {
        q: 'sweep',
        state: 'open,landed',
        linked: true,
        sort: 'title',
        dir: 'desc',
        offset: 50,
        limit: 25,
      },
    });
    // Every state is no state at all: the tracker knows no `all`
    expect(
      listRequest({
        q: undefined,
        states: [],
        linked: false,
        order: { key: 'number', dir: 'desc' },
        page: { index: 0, size: 50 },
      }).params,
    ).toEqual({ offset: 0, limit: 50 });
  });
});

describe('pull requests by file', () => {
  it('reads files and folders from a text or from several', () => {
    expect(pathsFrom(undefined)).toEqual([]);
    expect(pathsFrom('  ')).toEqual([]);
    expect(pathsFrom('crates\\a\\src\\x.rs:42-60, crates/b/')).toEqual([
      'crates/a/src/x.rs',
      'crates/b/',
    ]);
    expect(pathsFrom(['a/', 'b/ a/'])).toEqual(['a/', 'b/']);
  });

  it('asks for a name without an ending as a file and as a folder', () => {
    expect(clashRequest(['crates/a', 'crates/b/', 'c/x.rs', '.github']).params.path).toEqual([
      'crates/a',
      'crates/a/',
      'crates/b/',
      'c/x.rs',
      '.github',
      '.github/',
    ]);
  });

  it('adds the findings that the answer does not name', () => {
    const findings = [{ id: 7, role: 'fixes', status: 'in_review' } as const];
    const [known, other] = withFindings(
      [pull({ findings: undefined, files: ['a.rs'] }), pull({ number: 1, findings: undefined })],
      [pull({ findings: [...findings] })],
    );
    expect(known.findings).toEqual(findings);
    expect(rowOf(known).files).toEqual(['a.rs']);
    expect(rowOf(other).links).toEqual([]);
  });
});

describe('the last sync', () => {
  it('is the newest, with the number of those that were never read', () => {
    expect(
      syncOf([
        pull({ number: 3, synced_at: null, state: '', title: '' }),
        pull({ number: 2, synced_at: '2026-12-30T09:00:00' }),
        pull({ number: 1, synced_at: '2026-12-28T09:00:00' }),
      ]),
    ).toEqual({ last: '2026-12-30T09:00:00', never: 1 });
    expect(syncOf([])).toEqual({ last: null, never: 0 });
  });
});
