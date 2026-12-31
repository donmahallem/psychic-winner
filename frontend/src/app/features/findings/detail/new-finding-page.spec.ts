import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { provideIcons } from '../../../core/icons';
import { sampleFinding } from './finding-sample';
import { NewFindingPage } from './new-finding-page';

@Component({ selector: 'app-stand-in', template: '' })
class StandIn {}

async function settle(): Promise<void> {
  for (let i = 0; i < 2; i += 1) {
    await new Promise((done) => setTimeout(done));
    TestBed.tick();
  }
}

async function open() {
  TestBed.configureTestingModule({
    imports: [NewFindingPage],
    providers: [
      provideRouter([{ path: 'findings/:id', component: StandIn }]),
      provideHttpClient(),
      provideHttpClientTesting(),
      provideIcons(),
    ],
  });
  const fixture = TestBed.createComponent(NewFindingPage);
  await settle();
  const page = fixture.nativeElement as HTMLElement;
  const type = (name: string, text: string): void => {
    const field = page.querySelector<HTMLInputElement>(`[formcontrolname="${name}"]`);
    if (!field) throw new Error(`No field ${name}`);
    field.value = text;
    field.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const submit = async (): Promise<void> => {
    page.querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
    await settle();
  };
  const unsaved = (): boolean => fixture.componentInstance.hasUnsavedText();
  return { http: TestBed.inject(HttpTestingController), page, type, submit, unsaved };
}

describe('NewFindingPage', () => {
  it('goes to the page of the finding once it is created', async () => {
    const { http, type, submit, unsaved } = await open();
    expect(unsaved()).toBe(false);
    type('title', 'A fault');
    type('files', 'crates/x/src/a.rs:4');
    expect(unsaved()).toBe(true);
    await submit();
    const sent = http.expectOne({ method: 'POST', url: '/api/findings' });
    expect(sent.request.body).toMatchObject({
      title: 'A fault',
      tags: ['bug'],
      files: [{ file_path: 'crates/x/src/a.rs', start_line: 4, end_line: 4 }],
    });
    sent.flush(sampleFinding({ id: 250 }));
    await settle();
    expect(TestBed.inject(Router).url).toBe('/findings/250');
    expect(unsaved()).toBe(false);
  });

  it('sends nothing without a title or with a place that it cannot read', async () => {
    const { http, page, type, submit } = await open();
    type('files', 'a.rs:one');
    await submit();
    http.expectNone('/api/findings');
    const errors = [...page.querySelectorAll('mat-error')].map((e) => e.textContent);
    expect(errors[0]).toContain('This is needed');
    expect(errors[1]).toContain('Line 1');
  });

  it('creates nothing when a finding it names does not exist, and keeps the text', async () => {
    const { http, page, type, submit } = await open();
    type('title', 'A fault');
    type('found_during', 'F999');
    await submit();
    http
      .expectOne('/api/findings/999')
      .flush({ detail: 'Finding #999 not found' }, { status: 404, statusText: 'Not Found' });
    await settle();
    http.expectNone({ method: 'POST', url: '/api/findings' });
    expect(page.querySelector<HTMLInputElement>('[formcontrolname="title"]')?.value).toBe(
      'A fault',
    );
  });
});
