import { HttpErrorResponse } from '@angular/common/http';
import { of, throwError } from 'rxjs';
import {
  LeadSelection,
  ORDERS,
  SORTS,
  canDismiss,
  canFold,
  canPromote,
  choiceFrom,
  filePlaces,
  ingestWords,
  lastPage,
  leadNumber,
  measuredSeconds,
  nameOf,
  openedFrom,
  openedToAddress,
  optionsFrom,
  outcomeWords,
  requestFor,
  runEach,
  secondsFrom,
  sortToAddress,
  statusesFrom,
  statusesToAddress,
  tagsFrom,
  targetsNear,
  waysToLoosen,
} from './leads-model';
import { aFile, aLead, aMeeting } from './testing';

describe('the address of the leads', () => {
  it('asks for the new leads, the newest first, when it says nothing', () => {
    expect(requestFor(choiceFrom({}))).toEqual({
      status: 'new',
      sort: 'id',
      dir: 'desc',
      offset: 0,
      limit: 50,
    });
  });

  it('turns every choice into a parameter of the request', () => {
    const choice = choiceFrom({
      q: ' L-5 ',
      status: 'all',
      source: 'review',
      tag: 'bug',
      sort: 'title',
      page: '3',
      size: '25',
    });
    expect(requestFor(choice)).toEqual({
      q: 'L-5',
      status: 'all',
      source_is: 'review',
      tag: 'bug',
      sort: 'title',
      dir: 'asc',
      offset: 50,
      limit: 25,
    });
  });

  it('does not pass on what the tracker would refuse', () => {
    expect(requestFor(choiceFrom({ sort: 'heat', dir: 'up', status: 'open' }))).toMatchObject({
      sort: 'id',
      dir: 'desc',
      status: 'new',
    });
  });

  it('reads and writes the states', () => {
    expect(statusesFrom('folded,promoted')).toEqual(['promoted', 'folded']);
    expect(statusesFrom('all')).toHaveLength(4);
    expect(statusesToAddress(['new'])).toBeNull();
    expect(statusesToAddress(['folded', 'new'])).toBe('new,folded');
    expect(statusesToAddress([])).toBe('all');
    expect(statusesToAddress(['new', 'promoted', 'folded', 'dismissed'])).toBe('all');
  });

  it('leaves the usual order out', () => {
    expect(sortToAddress('id', 'desc')).toEqual({ sort: null, dir: null });
    expect(sortToAddress('id', 'asc')).toEqual({ sort: null, dir: 'asc' });
    expect(sortToAddress('title', 'asc')).toEqual({ sort: 'title', dir: null });
    expect(sortToAddress('updated', 'asc')).toEqual({ sort: 'updated', dir: 'asc' });
  });

  it('has words for every order, and each comes back from the address as it was', () => {
    expect(ORDERS).toHaveLength(SORTS.length * 2);
    for (const { key, sort, dir } of ORDERS) {
      const address = sortToAddress(sort, dir);
      const choice = choiceFrom({
        sort: (address['sort'] as string | null) ?? undefined,
        dir: (address['dir'] as string | null) ?? undefined,
      });
      expect(`${choice.sort}-${choice.dir}`).toBe(key);
    }
  });

  it('opens the lead that the search names, and lets it be closed', () => {
    expect(leadNumber('L-5')).toBe(5);
    expect(leadNumber('l5')).toBe(5);
    expect(leadNumber('5')).toBeNull();
    expect(openedFrom(undefined, 'L-5')).toBe(5);
    expect(openedFrom('none', 'L-5')).toBeNull();
    expect(openedFrom('L-7', 'L-5')).toBe(7);
    expect(openedToAddress(null, 'L-5')).toBe('none');
    expect(openedToAddress(5, 'L-5')).toBeNull();
    expect(openedToAddress(7, undefined)).toBe('L-7');
    expect(openedToAddress(null, undefined)).toBeNull();
  });

  it('names the filters that can be loosened', () => {
    expect(waysToLoosen(choiceFrom({ q: 'x', tag: 'bug' })).map((w) => w.change)).toEqual([
      { status: 'all' },
      { tag: null },
      { q: null },
      { status: 'all', tag: null, q: null },
    ]);
    // With one filter, "all of these" would say the same twice
    expect(waysToLoosen(choiceFrom({ status: 'all', q: 'x' }))).toHaveLength(1);
    expect(waysToLoosen(choiceFrom({ status: 'all' }))).toEqual([]);
  });

  it('knows the last page', () => {
    expect(lastPage(51, 50)).toBe(2);
    expect(lastPage(50, 50)).toBe(1);
    expect(lastPage(0, 50)).toBe(1);
  });
});

describe('a lead', () => {
  it('says what can be done with it', () => {
    const can = (lead: ReturnType<typeof aLead>) => [
      canDismiss(lead),
      canFold(lead),
      canPromote(lead),
    ];
    expect(can(aLead(1))).toEqual([true, true, true]);
    expect(can(aLead(1, { status: 'dismissed' }))).toEqual([false, true, true]);
    expect(can(aLead(1, { status: 'dismissed', promoted_finding_id: 9 }))).toEqual([
      false,
      true,
      false,
    ]);
    expect(can(aLead(1, { status: 'folded', promoted_finding_id: 9 }))).toEqual([
      false,
      false,
      false,
    ]);
  });

  it('names each file once, with its places', () => {
    const files = [
      aFile('a.rs', 3697, 3697),
      aFile('b.rs', null, null),
      aFile('a.rs', 10, 20, 'write'),
      aFile('a.rs', 3697, 3697),
    ];
    expect(filePlaces(files)).toEqual([
      { path: 'a.rs', crate: 'scx-make', places: ['3697', 'write, 10-20'] },
      { path: 'b.rs', crate: 'scx-make', places: [] },
    ]);
  });

  it('reads the measured seconds, if there are any', () => {
    expect(measuredSeconds(aLead(1, { metrics_json: '{"seconds": 1050.0}' }))).toBe(1050);
    expect(measuredSeconds(aLead(1, { metrics_json: '{}' }))).toBeNull();
    expect(measuredSeconds(aLead(1, { metrics_json: '' }))).toBeNull();
    expect(measuredSeconds(aLead(1, { metrics_json: 'null' }))).toBeNull();
  });

  it('finds the findings near some leads, each once', () => {
    const meetings = [aMeeting(1, 50), aMeeting(2, 50), aMeeting(3, 51)];
    expect(targetsNear(meetings, [aLead(1), aLead(2)]).map((t) => t.id)).toEqual([50]);
  });
});

describe('the filters', () => {
  it('offer what the tracker counts, the most leads first', () => {
    expect(optionsFrom({ perf: 135, bug: 10710, clone: 3, bench: 3 }, 'bug')).toEqual([
      { name: 'bug', count: 10710 },
      { name: 'perf', count: 135 },
      { name: 'bench', count: 3 },
      { name: 'clone', count: 3 },
    ]);
    expect(optionsFrom(undefined, '')).toEqual([]);
  });

  it('offer the chosen one even if no lead has it', () => {
    expect(optionsFrom({ bug: 7 }, 'mine')[0]).toEqual({ name: 'mine', count: null });
    expect(optionsFrom(undefined, 'mine')).toHaveLength(1);
  });
});

describe('LeadSelection', () => {
  it('ticks one, all, and none again', () => {
    const selection = new LeadSelection();
    selection.toggle(5);
    expect([...selection.ids()]).toEqual([5]);
    selection.toggleAll([5, 6, 7]);
    expect(selection.ids().size).toBe(3);
    selection.toggleAll([5, 6, 7]);
    expect(selection.ids().size).toBe(0);
  });

  it('keeps only what is on the page', () => {
    const selection = new LeadSelection();
    selection.toggleAll([5, 6, 7]);
    selection.keepOnly([6, 8]);
    expect([...selection.ids()]).toEqual([6]);
    selection.drop([6]);
    expect(selection.ids().size).toBe(0);
  });
});

describe('an action on leads', () => {
  const leads = [aLead(5), aLead(6), aLead(7)];
  const ids = [5, 6, 7];

  it('goes on after a lead that fails', async () => {
    const tried: number[] = [];
    const outcome = await runEach(
      ids,
      (id) => (id === 6 ? throwError(() => new Error('no')) : of(id * 10)),
      (n) => tried.push(n),
    );
    expect(outcome.done).toEqual([
      { id: 5, answer: 50 },
      { id: 7, answer: 70 },
    ]);
    expect(outcome.failed.map((f) => f.id)).toEqual([6]);
    expect(tried).toEqual([1, 2, 3]);
    expect(outcomeWords('Dismissed', leads, outcome)).toBe('Dismissed 2 of 3 leads, not L-6');
  });

  it('stops when the tracker does not answer', async () => {
    const asked: number[] = [];
    const outcome = await runEach(ids, (id) => {
      asked.push(id);
      return throwError(() => new HttpErrorResponse({ status: 0 }));
    });
    expect(asked).toEqual([5]);
    expect(outcomeWords('Dismissed', leads, outcome)).toBe('3 leads were not dismissed');
    expect(outcomeWords('Folded', [leads[0]], outcome)).toBe('L-5 was not folded');
  });

  it('is named with the same word before and after', async () => {
    const outcome = await runEach(ids, (id) => of(id));
    expect(nameOf(leads)).toBe('3 leads');
    expect(nameOf([leads[0]])).toBe('L-5');
    expect(outcomeWords('Folded', leads, outcome, ' into F9')).toBe('Folded 3 leads into F9');
  });
});

describe('words and numbers', () => {
  it('say what was taken in, and what was left', () => {
    expect(ingestWords({ created_count: 1, skipped_existing: 1200, left_over: {} })).toBe(
      'Took in 1 new lead, 1,200 hits were known.',
    );
    expect(
      ingestWords({ created_count: 30, skipped_existing: 0, left_over: { crap: 12, rca: 0 } }),
    ).toContain('Not taken yet: 12 of coverage.');
  });

  it('are read from a form', () => {
    expect(tagsFrom(' Bug, perf,,bug ')).toEqual(['bug', 'perf']);
    expect(secondsFrom(' ')).toBeNull();
    expect(secondsFrom('90,5')).toBe(90.5);
    expect(secondsFrom('soon')).toBeUndefined();
    expect(secondsFrom('0')).toBeUndefined();
  });
});
