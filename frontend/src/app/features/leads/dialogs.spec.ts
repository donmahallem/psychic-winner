import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Type } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { By } from '@angular/platform-browser';
import { provideIcons } from '../../core/icons';
import { Jump } from '../../shared/jump';
import { FoldDialog } from './fold-dialog';
import { PromoteDialog } from './promote-dialog';
import { SlowDialog } from './slow-dialog';
import { aLead } from './testing';

describe('the questions about leads', () => {
  async function show<T>(part: Type<T>, data: unknown) {
    const answers: unknown[] = [];
    TestBed.configureTestingModule({
      imports: [part],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideIcons(),
        { provide: MAT_DIALOG_DATA, useValue: data },
        { provide: MatDialogRef, useValue: { close: (answer: unknown) => answers.push(answer) } },
      ],
    });
    const fixture = TestBed.createComponent(part);
    await fixture.whenStable();
    const page = fixture.nativeElement as HTMLElement;
    const write = async (field: Element | null, text: string) => {
      (field as HTMLInputElement).value = text;
      field?.dispatchEvent(new Event('input'));
      await fixture.whenStable();
    };
    const yes = () =>
      page.querySelector('mat-dialog-actions button:last-child') as HTMLButtonElement;
    return { fixture, page, answers, write, yes };
  }

  it('promotes with what the lead says, changed or not', async () => {
    const lead = aLead(5, { suggested_tags: ['bug', 'perf'], severity: 'high' });
    const { page, answers, write, yes } = await show(PromoteDialog, lead);
    const title = page.querySelector('input');
    await write(title, '  ');
    expect(yes().disabled).toBe(true);
    await write(title, 'Better title');
    expect(yes().disabled).toBe(false);
    page.querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(answers).toEqual([
      {
        title: 'Better title',
        severity: 'high',
        tags: ['bug', 'perf'],
        problem: 'Text of lead 5',
        cause: '',
        plan: '',
        verification: '',
        scope_notes: '',
      },
    ]);
  });

  it('marks a test as slow on purpose, with a limit or without', async () => {
    const { page, answers, write, yes } = await show(SlowDialog, aLead(5));
    const [reason, limit] = page.querySelectorAll('input');
    expect(yes().disabled).toBe(true);
    await write(reason, 'heavy matrix');
    await write(limit, 'soon');
    expect(yes().disabled).toBe(true);
    await write(limit, '');
    page.querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
    await write(limit, '120');
    page.querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(answers).toEqual([
      { reason: 'heavy matrix' },
      { reason: 'heavy matrix', max_seconds: 120 },
    ]);
  });

  it('offers the findings that are near, and asks only for findings', async () => {
    const near = [{ id: 153, title: 'Finding 153', status: 'in_review' }];
    const { fixture, page, write, yes } = await show(FoldDialog, { leads: [aLead(5)], near });
    expect(yes().disabled).toBe(true);
    (page.querySelector('li button') as HTMLButtonElement).click();
    await fixture.whenStable();
    expect(yes().disabled).toBe(false);
    expect(yes().textContent).toContain('Fold L-5 into F153');

    await write(page.querySelector('input'), 'sweep');
    // Longer than the field waits for the typing to end
    await new Promise((done) => setTimeout(done, 500));
    TestBed.tick();
    const http = TestBed.inject(HttpTestingController);
    const sent = http.expectOne((r) => r.url === '/api/graph/search');
    expect(sent.request.params.get('types')).toBe('finding');
    expect(sent.request.params.get('q')).toBe('sweep');
    sent.flush([]);
  });

  it('folds into the finding that was found by searching', async () => {
    const { fixture, page, yes } = await show(FoldDialog, { leads: [aLead(5)], near: [] });
    const found = { id: 'F119', type: 'finding', number: 119, title: 'Sweep', status: 'open' };
    fixture.debugElement.query(By.directive(Jump)).triggerEventHandler('picked', found);
    await fixture.whenStable();
    expect(page.querySelector('.chosen')?.textContent).toContain('F119');
    expect(yes().disabled).toBe(false);
    expect(yes().textContent).toContain('Fold L-5 into F119');
  });
});
