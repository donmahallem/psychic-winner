import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Title } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { provideIcons } from '../../../core/icons';
import { Ask } from '../../../shared/ask';
import { FindingPage } from './finding-page';
import { sampleDeps, sampleFinding } from './finding-sample';
import { Deps, FindingDetail } from './finding-types';

const URL = '/api/findings/119';

/** Answers the dialogs, in place of somebody. */
class Answers {
  answer: string | null = null;
  sure = true;
  readonly asked: { title: string; value?: string; danger?: boolean }[] = [];

  text(question: { title: string; value?: string }): Promise<string | null> {
    this.asked.push(question);
    return Promise.resolve(this.answer);
  }
  confirm(question: { title: string; danger?: boolean }): Promise<boolean> {
    this.asked.push(question);
    return Promise.resolve(this.sure);
  }
}

/** Lets promises through and draws what came of them. */
async function settle(): Promise<void> {
  for (let i = 0; i < 2; i += 1) {
    await new Promise((done) => setTimeout(done));
    TestBed.tick();
  }
}

function setUp(id = '119') {
  const answers = new Answers();
  TestBed.configureTestingModule({
    imports: [FindingPage],
    providers: [
      provideRouter([]),
      provideHttpClient(),
      provideHttpClientTesting(),
      provideIcons(),
      { provide: Ask, useValue: answers },
    ],
  });
  const http = TestBed.inject(HttpTestingController);
  const fixture = TestBed.createComponent(FindingPage);
  fixture.componentRef.setInput('id', id);
  return { answers, http, fixture, page: fixture.nativeElement as HTMLElement };
}

async function open(finding: FindingDetail = sampleFinding(), deps: Deps = sampleDeps()) {
  const all = setUp();
  await settle();
  all.http.expectOne(URL).flush(finding);
  await settle();
  all.http.expectOne(`${URL}/deps`).flush(deps);
  await settle();
  return all;
}

/** Whether the browser would ask before it closes the tab. */
function warnsOnClosing(): boolean {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

function button(within: ParentNode, words: string): HTMLButtonElement {
  const found = [...within.querySelectorAll('button')].find((b) =>
    b.textContent?.replace(/\s+/g, ' ').trim().startsWith(words),
  );
  if (!found) throw new Error(`No button "${words}"`);
  return found;
}

const part = (page: HTMLElement, heading: string): HTMLElement =>
  page.querySelector(heading)?.closest('section') as HTMLElement;

function type(within: ParentNode, selector: string, text: string): void {
  const field = within.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector);
  if (!field) throw new Error(`No field ${selector}`);
  field.value = text;
  field.dispatchEvent(new Event('input', { bubbles: true }));
}

const submit = (within: ParentNode): boolean =>
  within.querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true })) ?? false;

/** Opens the plan for editing and types a new one. */
async function editPlan(page: HTMLElement): Promise<HTMLElement> {
  const plan = part(page, '#text-plan');
  button(plan, 'Edit').click();
  await settle();
  type(plan, 'textarea', 'My plan');
  submit(plan);
  await settle();
  return plan;
}

describe('FindingPage', () => {
  it('shows a finding to read, and its number in the tab', async () => {
    const { page } = await open();
    expect(page.querySelector('h1')?.textContent).toContain('trace_drop can loop forever');
    expect(page.querySelector('app-head-part app-state-tag')?.textContent).toBe('open');
    expect(part(page, '#text-problem').querySelector('strong')?.textContent).toBe('never');
    expect(part(page, '#files').textContent).toContain('drop_trace.rs:134-150');
    expect(part(page, '#files').textContent).toContain('as it was');
    expect(page.textContent).toContain('python cli.py show 119 --full');
    expect(TestBed.inject(Title).getTitle()).toBe(
      'F119 trace_drop can loop forever | scx findings',
    );
  });

  it('says that a number is unknown', async () => {
    const { http, page } = setUp('F999');
    await settle();
    http
      .expectOne('/api/findings/999')
      .flush({ detail: 'Finding #999 not found' }, { status: 404, statusText: 'Not Found' });
    await settle();
    expect(page.textContent).toContain('There is no finding F999');
    expect(page.querySelector('a[href="/findings"]')).not.toBeNull();
  });

  it('loads again after a failure', async () => {
    const { http, page } = setUp();
    await settle();
    http.expectOne(URL).flush(null, { status: 500, statusText: 'Server Error' });
    await settle();
    expect(page.textContent).toContain('The finding did not load.');
    button(page, 'Load the finding again').click();
    await settle();
    http.expectOne(URL).flush(sampleFinding());
    await settle();
    http.expectOne(`${URL}/deps`).flush(sampleDeps());
    await settle();
    expect(page.querySelector('app-head-part')).not.toBeNull();
  });

  it('tells the history in sentences, without the names of the database', async () => {
    const event = { author: '', detail: '', created_at: '2026-12-29T01:19:02' };
    const { page } = await open(
      sampleFinding({
        events: [
          { ...event, id: 2, event_type: 'updated', summary: 'status: open -> in_review' },
          { ...event, id: 1, event_type: 'claim', summary: 'Claimed', author: 'fable-ui' },
        ],
      }),
    );
    const lines = [...part(page, '#history').querySelectorAll('li')].map((li) =>
      li.querySelector('app-when + span')?.textContent?.trim(),
    );
    expect(lines).toEqual(['State changed from open to in review', 'fable-ui claimed it']);
    expect(part(page, '#history').querySelector('time')).not.toBeNull();
  });

  it('says that nobody rated it, and sends a value that is as the usual one', async () => {
    const { http, page } = await open();
    expect(part(page, '#facts').textContent).toContain('Nobody rated it');
    expect(part(page, '#facts').textContent).toContain('from the severity alone');
    const ranking = part(page, '#ranking');
    expect(ranking.textContent).toContain('Nobody rated it: this rests on the severity alone.');

    button(ranking, 'Rank').click();
    await settle();
    // Impact, confidence, effort
    const effort = ranking.querySelectorAll('select')[2];
    const words = [...effort.options].map((option) => option.textContent);
    expect(words[effort.selectedIndex]).toBe('not rated');
    effort.selectedIndex = words.indexOf('3');
    effort.dispatchEvent(new Event('change', { bubbles: true }));
    submit(ranking);
    await settle();
    expect(http.expectOne(`${URL}/rank`).request.body).toEqual({ effort: 3, reason: '' });
  });

  it('names a pull request and how it stands apart from each other', async () => {
    const { page } = await open(
      sampleFinding({
        prs: [
          {
            number: 2407,
            role: 'fixes',
            note: '',
            title: 'Stop the search',
            state: 'CLOSED',
            ci: 'pass',
            unresolved: 0,
            landed_commit: 'ea04dffbf4',
            landed: true,
            url: '',
          },
        ],
      }),
    );
    const pulls = part(page, '#pulls');
    expect(pulls.querySelector('app-pull-link a')?.getAttribute('href')).toContain('/pull/2407');
    expect(pulls.querySelector('app-pull-link app-state-tag')?.textContent).toBe('on main');
  });

  it('sends only the part that was edited, and the keyboard goes back to its button', async () => {
    const { http, page } = await open();
    const plan = await editPlan(page);
    const sent = http.expectOne({ method: 'PATCH', url: URL });
    expect(sent.request.body).toEqual({ plan: 'My plan', expected_revision: 4 });
    sent.flush(sampleFinding({ plan: 'My plan', revision: 5 }));
    await settle();
    http.expectOne(`${URL}/deps`).flush(sampleDeps());
    await settle();
    expect(plan.querySelector('textarea')).toBeNull();
    expect(plan.textContent).toContain('My plan');
    expect(document.activeElement).toBe(button(plan, 'Edit'));
  });

  it('keeps the text when saving fails', async () => {
    const { http, page } = await open();
    const plan = await editPlan(page);
    http
      .expectOne({ method: 'PATCH', url: URL })
      .flush(null, { status: 500, statusText: 'Server Error' });
    await settle();
    expect(plan.querySelector('textarea')?.value).toBe('My plan');
    expect(button(plan, 'Save changes').disabled).toBe(false);
  });

  it('shows what somebody else wrote meanwhile, and asks before replacing it', async () => {
    const { answers, http, page } = await open();
    const plan = await editPlan(page);
    http
      .expectOne({ method: 'PATCH', url: URL })
      .flush({ detail: 'changed in the meantime' }, { status: 409, statusText: 'Conflict' });
    await settle();
    http.expectOne(URL).flush(sampleFinding({ plan: 'Their plan', revision: 5 }));
    await settle();
    expect(plan.textContent).toContain('Their plan');
    expect(plan.querySelector('textarea')?.value).toBe('My plan');

    submit(plan);
    await settle();
    expect(answers.asked.map((q) => q.title)).toEqual(['Replace what was changed meanwhile?']);
    const again = http.expectOne({ method: 'PATCH', url: URL });
    expect(again.request.body).toEqual({ plan: 'My plan', expected_revision: 5 });
  });

  it('keeps an open form while another part is saved', async () => {
    const { http, page } = await open();
    const plan = part(page, '#text-plan');
    button(plan, 'Edit').click();
    await settle();
    type(plan, 'textarea', 'Half a plan');

    const notes = part(page, '#notes');
    type(notes, 'textarea', 'Tried X');
    submit(notes);
    await settle();
    const sent = http.expectOne(`${URL}/notes`);
    expect(sent.request.body).toEqual({ text: 'Tried X', author: 'web' });
    sent.flush(sampleFinding());
    await settle();
    expect(plan.querySelector('textarea')?.value).toBe('Half a plan');
    expect(notes.querySelector('textarea')?.value).toBe('');
    expect(notes.querySelector('mat-error')).toBeNull();
  });

  it('knows whether something typed is not saved', async () => {
    const { fixture, page } = await open();
    const unsaved = (): boolean[] => [fixture.componentInstance.hasUnsavedText(), warnsOnClosing()];
    const plan = part(page, '#text-plan');
    button(plan, 'Edit').click();
    await settle();
    expect(unsaved()).toEqual([false, false]);
    type(plan, 'textarea', 'Half a plan');
    expect(unsaved()).toEqual([true, true]);

    button(plan, 'Cancel').click();
    await settle();
    button(plan, 'Edit').click();
    await settle();
    expect(unsaved()).toEqual([false, false]);

    type(part(page, '#notes'), 'textarea', 'Tried X');
    expect(unsaved()).toEqual([true, true]);
  });

  it('has nothing unsaved once the part is saved', async () => {
    const { fixture, http, page } = await open();
    await editPlan(page);
    expect(fixture.componentInstance.hasUnsavedText()).toBe(true);
    http
      .expectOne({ method: 'PATCH', url: URL })
      .flush(sampleFinding({ plan: 'My plan', revision: 5 }));
    await settle();
    expect(fixture.componentInstance.hasUnsavedText()).toBe(false);
  });

  it('draws the dependency tree in its levels', async () => {
    const { root } = sampleDeps();
    const below = { ...root, id: 13, title: 'Below', already_shown: false, children: [] };
    const above = { ...below, id: 12, title: 'Above', children: [below] };
    const { page } = await open(sampleFinding(), sampleDeps({ prerequisites: [above] }));
    const inner = page.querySelector('app-deps-tree li app-deps-tree');
    expect(inner?.textContent).toContain('Below');
    expect(inner?.textContent).not.toContain('Above');
  });

  it('shows the command that lands it, with the commit that is typed', async () => {
    const { page } = await open();
    button(page, 'Land with a commit').click();
    await settle();
    const head = page.querySelector('app-head-part') as HTMLElement;
    type(head, 'input[formcontrolname="commit"]', 'cafe8b1dce');
    await settle();
    expect(head.querySelector('app-command-line code')?.textContent).toBe(
      'python cli.py land 119 cafe8b1dce',
    );
  });

  it("asks why when it is closed as won't fix, and has the answer again after a failure", async () => {
    const { answers, http, page } = await open();
    const choose = async () => {
      page.querySelector<HTMLButtonElement>('[data-state-menu]')?.click();
      await settle();
      button(document.querySelector('.mat-mdc-menu-panel') as HTMLElement, 'Close as won').click();
      await settle();
    };
    answers.answer = '14 cases, no wrong result';
    await choose();
    const sent = http.expectOne({ method: 'PATCH', url: URL });
    expect(sent.request.body).toEqual({
      status: 'wontfix',
      status_reason: '14 cases, no wrong result',
      expected_revision: 4,
    });
    sent.flush(null, { status: 500, statusText: 'Server Error' });
    await settle();
    await choose();
    expect(answers.asked.at(-1)?.value).toBe('14 cases, no wrong result');
  });

  it('does not release the claim of somebody else without asking', async () => {
    const { answers, http, page } = await open(sampleFinding({ claimed_by: 'main' }));
    answers.sure = false;
    button(page, 'Release').click();
    await settle();
    http.expectNone(`${URL}/release?force=true`);
    answers.sure = true;
    button(page, 'Release').click();
    await settle();
    expect(http.expectOne(`${URL}/release?force=true`).request.body).toEqual({ by: 'web' });
  });

  it('reads the finding again after a relation, which answers without it', async () => {
    const { http, page } = await open();
    const relations = part(page, '#relations');
    button(relations, 'Add a relation').click();
    await settle();
    type(relations, 'input[formcontrolname="other"]', 'F13');
    submit(relations);
    await settle();
    const sent = http.expectOne('/api/relations');
    expect(sent.request.body).toEqual({ from_id: 119, to_id: 13, kind: 'depends_on', reason: '' });
    sent.flush({ id: 7, created: true });
    await settle();
    http.expectOne(URL);
    http.expectOne(`${URL}/deps`);
  });

  it('asks before it removes a relation, as for something that is gone then', async () => {
    const { answers, http, page } = await open(
      sampleFinding({
        relations: [
          {
            id: 7,
            from_id: 119,
            to_id: 13,
            kind: 'depends_on',
            reason: '',
            other_id: 13,
            other_title: 'Another',
            other_status: 'open',
            direction: 'outgoing',
          },
        ],
      }),
    );
    part(page, '#relations')
      .querySelector<HTMLButtonElement>('button[aria-label^="Remove the relation"]')
      ?.click();
    await settle();
    expect(answers.asked.at(-1)).toMatchObject({
      title: 'Remove the relation to F13?',
      danger: true,
    });
    http.expectOne({ method: 'DELETE', url: '/api/relations/7' });
  });
});
