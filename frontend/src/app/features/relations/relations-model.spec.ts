import { RELATION_KINDS, Relation } from '../../core/models';
import {
  Draft,
  ORDERS,
  already,
  countKinds,
  inOrder,
  kindFrom,
  meaning,
  missing,
  orderFrom,
  orderToAddress,
  pick,
  sentence,
  toSend,
} from './relations-model';

const row = (id: number, over: Partial<Relation> = {}): Relation => ({
  id,
  from_id: 160,
  from_title: 'stack_bores is slow',
  from_status: 'open',
  kind: 'depends_on',
  to_id: 102,
  to_title: 'stack_bores misses holes',
  to_status: 'done',
  reason: '',
  created_at: '2026-12-29T09:20:37',
  ...over,
});

const draft = (over: Partial<Draft> = {}): Draft => ({
  from: 198,
  to: 197,
  kind: 'depends_on',
  note: '',
  ...over,
});

describe('a relation in words', () => {
  it('is read from the first finding to the second', () => {
    expect(sentence(160, 'depends_on', 102)).toBe('F160 depends on F102');
  });

  it('says which of the two has to wait', () => {
    expect(meaning('depends_on', 198, 197)).toBe('F198 cannot start before F197 is finished.');
    expect(meaning('depends_on', null, 197)).toBe(
      'The first finding cannot start before F197 is finished.',
    );
  });

  it('has a meaning for each kind', () => {
    for (const kind of RELATION_KINDS) {
      expect(meaning(kind, 1, 2)).toMatch(/F1 .*F2/);
    }
  });
});

describe('a relation to add', () => {
  it('needs two different findings', () => {
    expect(missing(draft({ from: null, to: null }))).toContain('two findings');
    expect(missing(draft({ from: null }))).toContain('first');
    expect(missing(draft({ to: null }))).toContain('second');
    expect(missing(draft({ to: 198 }))).toContain('itself');
    expect(missing(draft())).toBe('');
    expect(toSend(draft({ to: 198 }))).toBeNull();
  });

  it('is sent the way round it was entered, with a note the tracker can keep', () => {
    expect(toSend(draft({ note: '  the same functions change ' }))).toEqual({
      from_id: 198,
      to_id: 197,
      kind: 'depends_on',
      reason: 'the same functions change',
    });
    expect(toSend(draft({ note: 'x'.repeat(300) }))?.reason.length).toBe(255);
  });

  it('is known when it is there already, the same way round only', () => {
    const rows = [row(1)];
    expect(already(rows, draft({ from: 160, to: 102 }))?.id).toBe(1);
    expect(already(rows, draft({ from: 102, to: 160 }))).toBeNull();
    expect(already(rows, draft({ from: 160, to: 102, kind: 'related' }))).toBeNull();
  });
});

describe('the list of relations', () => {
  const rows = [
    row(1),
    row(2, { kind: 'related', from_id: 102, to_id: 16, reason: 'Same cache' }),
    row(3, { from_id: 7, to_id: 8 }),
  ];
  const ids = (...args: Parameters<typeof pick>) => pick(...args).map((r) => r.id);

  it('is narrowed by kind, by the whole number of a finding and by a word', () => {
    expect(ids(rows, null)).toEqual([1, 2, 3]);
    expect(ids(rows, 'related')).toEqual([2]);
    expect(ids(rows, null, 'F102')).toEqual([1, 2]);
    expect(ids(rows, null, '16')).toEqual([2]);
    expect(ids(rows, null, ' CACHE ')).toEqual([2]);
    expect(ids(rows, 'depends_on', '102')).toEqual([1]);
  });

  it('takes only a kind it knows from the address', () => {
    expect(kindFrom('related')).toBe('related');
    expect(kindFrom('touches')).toBeNull();
    expect(kindFrom(undefined)).toBeNull();
  });

  it('counts the kinds', () => {
    expect(countKinds(rows)).toMatchObject({ depends_on: 2, related: 1, overlaps: 0 });
  });
});

describe('the order of the relations', () => {
  const rows = [
    row(1, { from_id: 9, to_id: 5, created_at: '2026-12-30T10:00:00' }),
    row(2, { from_id: 100, to_id: 5, kind: 'related', created_at: '2026-12-29T10:00:00' }),
    // Entered in the same second as the one before
    row(3, { from_id: 9, to_id: 40, kind: 'supersedes', created_at: '2026-12-29T10:00:00' }),
  ];
  const ids = (sort?: string, dir?: string) => inOrder(rows, orderFrom(sort, dir)).map((r) => r.id);

  it('is by time, the newest first, when the address says nothing', () => {
    expect(ids()).toEqual([1, 3, 2]);
    expect(ids('entered', 'asc')).toEqual([2, 3, 1]);
  });

  it('goes by number and by the words of the kind, the latest first of those alike', () => {
    expect(ids('from')).toEqual([3, 1, 2]);
    expect(ids('from', 'desc')).toEqual([2, 3, 1]);
    expect(ids('to')).toEqual([2, 1, 3]);
    // Depends on, Related to, Replaces
    expect(ids('kind')).toEqual([1, 2, 3]);
  });

  it('leaves the rows it was given as they are', () => {
    inOrder(rows, orderFrom('from', 'desc'));
    expect(rows.map((r) => r.id)).toEqual([1, 2, 3]);
  });

  it('takes from the address only what it knows', () => {
    expect(orderFrom(undefined, undefined)).toEqual({ sort: 'entered', dir: 'desc' });
    expect(orderFrom('title', 'up')).toEqual({ sort: 'entered', dir: 'desc' });
    expect(orderFrom('kind', undefined)).toEqual({ sort: 'kind', dir: 'asc' });
  });

  it('comes back from the address as it went there', () => {
    expect(orderToAddress({ sort: 'entered', dir: 'desc' })).toEqual({ sort: null, dir: null });
    expect(orderToAddress({ sort: 'kind', dir: 'asc' })).toEqual({ sort: 'kind', dir: null });
    for (const { sort, dir } of ORDERS) {
      const there = orderToAddress({ sort, dir });
      expect(orderFrom(there.sort ?? undefined, there.dir ?? undefined)).toEqual({ sort, dir });
    }
  });
});
