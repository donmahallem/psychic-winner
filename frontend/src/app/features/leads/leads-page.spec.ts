import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  TestRequest,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { Notify } from '../../core/errors';
import { provideIcons } from '../../core/icons';
import { Ask } from '../../shared/ask';
import { LeadAsks } from './lead-asks';
import { Lead, Meeting } from './leads-model';
import { LeadsPage } from './leads-page';
import { aLead, aMeeting } from './testing';

describe('LeadsPage', () => {
  let http: HttpTestingController;
  let harness: RouterTestingHarness;
  let said: string[];
  let failed: string[];

  beforeEach(() => {
    said = [];
    failed = [];
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: 'leads', component: LeadsPage }], withComponentInputBinding()),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideIcons(),
        {
          provide: Notify,
          useValue: {
            done: (text: string) => said.push(text),
            failed: (text: string) => failed.push(text),
          },
        },
        {
          provide: Ask,
          useValue: {
            text: () => Promise.resolve('alike by chance'),
            confirm: () => Promise.resolve(true),
          },
        },
        {
          provide: LeadAsks,
          useValue: {
            fold: () => Promise.resolve({ id: 153, title: 'Finding 153', status: 'open' }),
            promote: () => Promise.resolve({ title: 'Better title', tags: ['bug'] }),
            slow: () => Promise.resolve({ reason: 'matrix' }),
          },
        },
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });

  /** Lets promises run and signals settle; requests may still be waiting for an answer. */
  async function settle(): Promise<void> {
    for (let i = 0; i < 3; i++) {
      await new Promise((done) => setTimeout(done));
      TestBed.tick();
    }
  }

  const listRequest = (): TestRequest => http.expectOne((r) => r.url === '/api/leads');

  /** Answers everything that the page asks for when it is loaded. */
  async function answer(
    leads: Lead[],
    { total = leads.length, meetings = [] as Meeting[] } = {},
  ): Promise<TestRequest> {
    await settle();
    const list = listRequest();
    list.flush(leads, { headers: { 'X-Total-Count': String(total) } });
    http.expectOne('/api/leads/facets').flush({
      by_status: { new: 52, dismissed: 10764 },
      by_source: { review: 17 },
      by_tag: { perf: 135, bug: 10710 },
      total: 11002,
    });
    http.expectOne('/api/collisions').flush(meetings);
    http.expectOne('/api/test-baselines').flush([]);
    await settle();
    return list;
  }

  async function visit(url: string): Promise<void> {
    harness = await RouterTestingHarness.create(url);
  }

  const page = (): HTMLElement => harness.routeNativeElement as HTMLElement;
  const rows = () => [...page().querySelectorAll('tr.row')];
  const opened = () => page().querySelector('tr.detail:not(.closed)');
  const counted = () => page().querySelector('.count')?.textContent?.trim();
  const field = (label: string) =>
    [...page().querySelectorAll('mat-form-field')].find(
      (f) => f.querySelector('mat-label')?.textContent === label,
    )?.textContent;

  function button(words: string): HTMLButtonElement {
    const found = [...page().querySelectorAll('button')].find(
      (b) => b.textContent?.replace(/\s+/g, ' ').trim() === words,
    );
    if (!found) throw new Error(`No button "${words}"`);
    return found;
  }

  async function tick(id: number): Promise<void> {
    (page().querySelector(`input[aria-label="Select L-${id}"]`) as HTMLInputElement).click();
    await settle();
  }

  it('shows the new leads at first', async () => {
    await visit('/leads');
    const list = await answer([aLead(5), aLead(6)], { total: 52 });
    expect(list.request.params.get('status')).toBe('new');
    expect(list.request.params.get('limit')).toBe('50');
    expect(rows()).toHaveLength(2);
    expect(rows()[0].textContent).toContain('Lead number 5');
    expect(counted()).toBe('52 leads');
    expect(opened()).toBeNull();
    http.verify();
  });

  it('keeps the number of leads in a line of its own while some are ticked', async () => {
    await visit('/leads');
    await answer([aLead(5), aLead(6)], { total: 1234 });
    await tick(5);
    expect(counted()).toBe('1,234 leads');
    expect(page().querySelector('.said')?.textContent?.trim()).toBe('1 selected');
  });

  it('has source and severity under the title', async () => {
    await visit('/leads');
    await answer([aLead(5, { source: 'manual: scan', severity: 'high' }), aLead(6)]);
    const cell = rows()[0].querySelector('.main')?.textContent;
    expect(cell).toContain('high severity');
    expect(cell).toContain('from manual: scan');
    expect(cell).toContain('crates/scx-make/src/a.rs: 10-20');
    const heads = [...page().querySelectorAll('th')].map((th) => th.textContent?.trim());
    expect(heads).toContain('Title');
    expect(heads).not.toContain('Source');
    expect(heads).not.toContain('Severity');
  });

  it('asks for the whole name of the source that the address names', async () => {
    await visit('/leads?source=review&sort=source');
    const list = await answer([aLead(5)]);
    expect(list.request.params.get('source_is')).toBe('review');
    expect(list.request.params.has('source')).toBe(false);
    // No column shows this order, so the field has to
    expect(field('Source')).toContain('review');
    expect(field('Order')).toContain('Source, A to Z');
  });

  it('offers the tags with the number of leads that have each', async () => {
    await visit('/leads');
    await answer([aLead(5)]);
    const select = [...page().querySelectorAll('mat-form-field')].find(
      (f) => f.querySelector('mat-label')?.textContent === 'Tag',
    );
    (select?.querySelector('.mat-mdc-select-trigger') as HTMLElement).click();
    await settle();
    const options = [...document.querySelectorAll('mat-option')].map((o) =>
      o.textContent?.replace(/\s+/g, ' ').trim(),
    );
    expect(options).toEqual(['Any tag', 'bug (10,710 in all states)', 'perf (135 in all states)']);
  });

  it('says how many leads meet a finding, each once', async () => {
    await visit('/leads');
    await answer([aLead(5)], {
      meetings: [aMeeting(5, 153), aMeeting(5, 154), aMeeting(6, 153)],
    });
    const panel = page().querySelector('app-meetings-panel');
    expect(panel?.textContent).toContain('2 leads are about the same lines as a finding');
    expect(panel?.querySelector('[aria-expanded]')?.getAttribute('aria-expanded')).toBe('false');
    expect(rows()[0].textContent).toContain('same lines as F153');
  });

  it('opens the lead that the map links to', async () => {
    await visit('/leads?q=L-5&status=all');
    const list = await answer([aLead(5, { status: 'folded', promoted_finding_id: 153 })]);
    expect(list.request.params.get('q')).toBe('L-5');
    expect(list.request.params.get('status')).toBe('all');
    expect(opened()?.textContent).toContain('Text of lead 5');
    expect(opened()?.querySelector('a[href="/findings/153"]')).not.toBeNull();
    expect(opened()?.querySelector('a[href="/map?at=L-5"]')).not.toBeNull();
  });

  it('opens and closes a lead in place, without loading the list again', async () => {
    await visit('/leads');
    await answer([aLead(5), aLead(6)]);
    button('Lead number 6').click();
    await settle();
    expect(opened()?.textContent).toContain('Text of lead 6');
    expect(TestBed.inject(Router).url).toBe('/leads?open=L-6');
    button('Lead number 6').click();
    await settle();
    expect(opened()).toBeNull();
    http.verify();
  });

  it('dismisses the ticked leads one by one and loads the list and the counts again', async () => {
    await visit('/leads');
    await answer([aLead(5), aLead(6), aLead(7)]);
    await tick(5);
    await tick(7);
    button('Dismiss 2 leads').click();
    for (const id of [5, 7]) {
      await settle();
      const sent = http.expectOne(`/api/leads/${id}/dismiss`);
      expect(sent.request.method).toBe('POST');
      expect(sent.request.body).toEqual({ reason: 'alike by chance' });
      sent.flush(aLead(id, { status: 'dismissed' }));
    }
    await answer([aLead(6)]);
    expect(said).toEqual(['Dismissed 2 leads']);
    expect(rows()).toHaveLength(1);
    http.verify();
  });

  it('keeps a lead ticked that could not be dismissed', async () => {
    await visit('/leads');
    await answer([aLead(5), aLead(6)]);
    await tick(5);
    await tick(6);
    button('Dismiss 2 leads').click();
    await settle();
    http
      .expectOne('/api/leads/5/dismiss')
      .flush({ detail: 'no' }, { status: 500, statusText: 'Error' });
    await settle();
    http.expectOne('/api/leads/6/dismiss').flush(aLead(6));
    await answer([aLead(5)]);
    expect(failed).toEqual(['Dismissed 1 of 2 leads, not L-5']);
    expect(button('Dismiss L-5')).toBeTruthy();
  });

  it('folds into the bare number of the finding', async () => {
    await visit('/leads');
    await answer([aLead(5)], { meetings: [aMeeting(5, 153)] });
    await tick(5);
    button('Fold L-5 into a finding').click();
    await settle();
    http.expectOne('/api/leads/5/fold/153').flush({ id: 153 });
    await answer([]);
    expect(said).toEqual(['Folded L-5 into F153']);
    expect(page().querySelector('.result a[href="/findings/153"]')).not.toBeNull();
  });

  it('promotes one lead with what the form says', async () => {
    await visit('/leads?open=L-5');
    await answer([aLead(5)]);
    button('Promote to a finding').click();
    await settle();
    const sent = http.expectOne('/api/leads/5/promote');
    expect(sent.request.body).toEqual({ title: 'Better title', tags: ['bug'] });
    sent.flush({ id: 260 });
    await answer([]);
    expect(said).toEqual(['Promoted L-5 to F260']);
  });

  it('says that loading failed and loads again', async () => {
    await visit('/leads');
    await settle();
    listRequest().flush({ detail: 'The database is away' }, { status: 503, statusText: 'Busy' });
    http.expectOne('/api/leads/facets').flush({
      by_status: {},
      by_source: {},
      by_tag: {},
      total: 0,
    });
    http.expectOne('/api/collisions').flush([]);
    http.expectOne('/api/test-baselines').flush([]);
    await settle();
    const alert = page().querySelector('[role=alert]')?.textContent;
    expect(alert).toContain('The leads did not load.');
    expect(alert).toContain('The database is away');
    button('Load the leads again').click();
    await answer([aLead(5)]);
    expect(rows()).toHaveLength(1);
  });

  it('goes to the last page when the one in the address is behind it', async () => {
    await visit('/leads?page=3');
    await answer([], { total: 60 });
    expect(TestBed.inject(Router).url).toBe('/leads?page=2');
    const list = listRequest();
    expect(list.request.params.get('offset')).toBe('50');
    list.flush([aLead(5)], { headers: { 'X-Total-Count': '60' } });
  });

  it('names the filters to loosen when nothing is found', async () => {
    await visit('/leads?q=nothing');
    await answer([]);
    button('Look in all states').click();
    await settle();
    expect(listRequest().request.params.get('status')).toBe('all');
  });

  it('does not bring back typed text after the search was cleared', async () => {
    await visit('/leads?q=nothing&status=all');
    await answer([]);
    const box = page().querySelector('input[type=search]') as HTMLInputElement;
    box.value = 'nothing at all';
    box.dispatchEvent(new Event('input'));
    button('Clear the search').click();
    await settle();
    listRequest().flush([aLead(5)], { headers: { 'X-Total-Count': '1' } });
    // Longer than the field waits for the typing to end
    await new Promise((done) => setTimeout(done, 500));
    await settle();
    expect(box.value).toBe('');
    expect(TestBed.inject(Router).url).toBe('/leads?status=all');
    http.verify();
  });
});
