import { FINDING_STATUSES, UNFINISHED } from '../../../core/models';
import {
  AT_FIRST,
  ORDERS,
  addressChange,
  addressOf,
  changed,
  crateOptions,
  looseningsOf,
  optionsOf,
  presetOf,
  rangeWords,
  requestOf,
  viewFrom,
} from './findings-view';

/** The parameters that stand in the address, without those that are left out. */
const inAddress = (view = AT_FIRST) =>
  Object.fromEntries(Object.entries(addressOf(view)).filter(([, value]) => value !== null));

describe('the view of the findings', () => {
  it('shows the unfinished findings at first, hottest first', () => {
    expect(requestOf(viewFrom({}))).toEqual({
      status: 'open,in_review,partial,blocked',
      sort: 'heat',
      dir: 'desc',
      offset: 0,
      limit: 50,
    });
    expect(inAddress()).toEqual({});
  });

  it('asks the tracker for what the address names', () => {
    const view = viewFrom({
      q: ' sweep ',
      status: 'done,open',
      severity: 'low,high',
      tag: 'bug,perf',
      crate: 'scx-make',
      unblocked: '1',
      stale: '1',
      sort: 'title',
      dir: 'desc',
      page: '3',
      size: '25',
    });
    expect(requestOf(view)).toEqual({
      q: 'sweep',
      status: 'open,done',
      severity: 'high,low',
      tag: 'bug,perf',
      crate: 'scx-make',
      unblocked: true,
      stale_only: true,
      sort: 'title',
      dir: 'desc',
      offset: 50,
      limit: 25,
    });
  });

  it('comes back from the address as it went in', () => {
    const address = {
      q: 'sweep',
      status: 'open,done',
      severity: 'high',
      tag: 'bug,perf',
      crate: 'scx-make',
      unblocked: 1,
      stale: 1,
      sort: 'files',
      dir: 'asc',
      page: 3,
      size: 25,
    };
    const asText = Object.fromEntries(Object.entries(address).map(([k, v]) => [k, String(v)]));
    expect(inAddress(viewFrom(asText))).toEqual(address);
  });

  it('takes the usual for what the tracker would refuse', () => {
    expect(viewFrom({ sort: 'colour', dir: 'up', status: 'lost', severity: 'dire' })).toEqual(
      AT_FIRST,
    );
    expect(viewFrom({ sort: 'id' }).dir).toBe('asc');
  });

  it('names every state for all findings, so that `unblocked` leaves out only what waits', () => {
    const all = viewFrom({ status: 'all', unblocked: '1' });
    expect(all.statuses).toEqual([]);
    expect(requestOf(all)['status']).toBe(FINDING_STATUSES.join(','));
    expect(inAddress(all)).toEqual({ status: 'all', unblocked: 1 });
  });

  it('knows the two usual choices of states', () => {
    expect(presetOf(AT_FIRST)).toBe('unfinished');
    expect(presetOf({ ...AT_FIRST, statuses: [...UNFINISHED].reverse() })).toBe('unfinished');
    expect(presetOf({ ...AT_FIRST, statuses: [] })).toBe('all');
    expect(presetOf({ ...AT_FIRST, statuses: FINDING_STATUSES })).toBe('all');
    expect(presetOf({ ...AT_FIRST, statuses: ['done'] })).toBeNull();
  });

  it('starts at the first page after another choice, and only then', () => {
    const third = viewFrom({ page: '3' });
    expect(changed(third, { tags: ['bug'] }).window.index).toBe(0);
    expect(changed(third, { sort: 'updated', dir: 'desc' }).window.index).toBe(0);
    expect(changed(third, { q: '' }).window.index).toBe(2);
    expect(changed(third, { window: { index: 3, size: 50 } }).window.index).toBe(3);
    expect(changed(third, { q: 'arc', window: { index: 3, size: 50 } }).window.index).toBe(0);
  });

  it('writes only what a change changes into the address', () => {
    const third = viewFrom({ page: '3', tag: 'bug', dir: 'asc' });
    expect(addressChange(third, { q: 'arc' })).toEqual({ q: 'arc', page: null });
    expect(addressChange(third, { sort: 'updated', dir: 'desc' })).toEqual({
      sort: 'updated',
      dir: null,
      page: null,
    });
    expect(addressChange(third, { window: { index: 3, size: 50 } })).toEqual({ page: 4 });
    expect(addressChange(third, { statuses: [] })).toEqual({ status: 'all', page: null });
    expect(addressChange(third, { tags: ['bug'] })).toEqual({});
  });

  it('says which choice to loosen', () => {
    const view = viewFrom({ q: 'arc', tag: 'bug', stale: '1' });
    const words = looseningsOf(view).map((l) => l.words);
    expect(words).toEqual([
      'Drop the search for “arc”',
      'Any tag',
      'Also with unchanged files',
      'Any state',
    ]);
    const loose = looseningsOf(view).reduce((v, l) => changed(v, l.change), view);
    expect(looseningsOf(loose)).toEqual([]);
  });

  it('says what the list shows', () => {
    const order = { sort: 'heat', dir: 'desc' } as const;
    expect(rangeWords(50, 152, { index: 1, size: 50 }, order)).toBe(
      '51 to 100 of 152 findings, hottest first',
    );
    expect(rangeWords(1, 1, { index: 0, size: 50 }, order)).toBe('1 of 1 finding');
    expect(rangeWords(0, 0, { index: 0, size: 50 }, order)).toBe('0 of 0 findings');
    expect(rangeWords(0, 12, { index: 8, size: 50 }, order)).toBe(
      'None of 12 findings on this page',
    );
  });

  it('offers each order in both directions, the usual one first', () => {
    expect(ORDERS).toHaveLength(14);
    expect(ORDERS.slice(0, 2).map((o) => o.key)).toEqual(['heat desc', 'heat asc']);
    expect(new Set(ORDERS.map((o) => o.words)).size).toBe(14);
  });

  it('offers the counted values first, then others in use, each once', () => {
    expect(optionsOf([['scx-make', 29]], ['scx-weld', 'scx-make', 'scx-arc', 'scx-weld'])).toEqual([
      { value: 'scx-make', count: 29 },
      { value: 'scx-arc', count: null },
      { value: 'scx-weld', count: null },
    ]);
  });

  it('offers every crate with its unfinished findings, also one that has none', () => {
    const all = [
      { name: 'scx-blend', active: 50, total: 62 },
      { name: 'scx-rig', active: 0, total: 1 },
    ];
    expect(crateOptions(all, ['scx-rig', 'scx-new'])).toEqual([
      { value: 'scx-blend', count: 50 },
      { value: 'scx-rig', count: 0 },
      { value: 'scx-new', count: null },
    ]);
  });
});
