import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { LoadState } from './load-state';

describe('LoadState', () => {
  async function state(inputs: { loading?: boolean; error?: unknown }) {
    const fixture = TestBed.createComponent(LoadState);
    fixture.componentRef.setInput('what', 'the leads');
    for (const [name, value] of Object.entries(inputs)) {
      fixture.componentRef.setInput(name, value);
    }
    await fixture.whenStable();
    return { fixture, host: fixture.nativeElement as HTMLElement };
  }

  it('names what is being loaded', async () => {
    const { host } = await state({ loading: true });
    expect(host.querySelector('mat-progress-bar')?.getAttribute('aria-label')).toBe(
      'Loading the leads',
    );
    expect(host.querySelector('[role=alert]')).toBeNull();
  });

  it('says why it did not load, and offers to load it again', async () => {
    const error = new HttpErrorResponse({ status: 422, error: { detail: 'No such status' } });
    const { fixture, host } = await state({ error });
    let asked = 0;
    fixture.componentInstance.again.subscribe(() => (asked += 1));
    expect(host.querySelector('[role=alert] p')?.textContent).toBe(
      'The leads did not load. No such status',
    );
    const button = host.querySelector('button');
    expect(button?.textContent?.trim()).toBe('Load the leads again');
    button?.click();
    expect(asked).toBe(1);
  });

  it('shows neither when all is well', async () => {
    const { host } = await state({});
    expect(host.textContent?.trim()).toBe('');
    expect(host.querySelector('mat-progress-bar')).toBeNull();
  });
});
