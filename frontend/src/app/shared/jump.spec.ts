import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideIcons } from '../core/icons';
import { NodeKind } from '../core/models';
import { Jump } from './jump';

/** Longer than the field waits for the typing to end. */
const pause = () => new Promise((done) => setTimeout(done, 500));

describe('Jump', () => {
  async function search(types?: readonly NodeKind[]) {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideIcons()],
    });
    const fixture = TestBed.createComponent(Jump);
    fixture.componentRef.setInput('types', types);
    await fixture.whenStable();
    const box = (fixture.nativeElement as HTMLElement).querySelector('input') as HTMLInputElement;
    box.focus();
    box.value = 'sweep ';
    box.dispatchEvent(new Event('input'));
    await pause();
    TestBed.tick();
    const request = TestBed.inject(HttpTestingController).expectOne(
      (r) => r.url === '/api/graph/search',
    );
    return { fixture, request };
  }

  it('finds nodes of every kind', async () => {
    const { request } = await search();
    expect(request.request.params.toString()).toBe('q=sweep&limit=12');
    request.flush([]);
  });

  it('finds only the kinds that it is given', async () => {
    const { request } = await search(['finding', 'pr']);
    expect(request.request.params.get('types')).toBe('finding,pr');
    request.flush([]);
  });

  it('goes on working when the tracker does not answer', async () => {
    const { fixture, request } = await search();
    request.flush('', { status: 500, statusText: 'Server error' });
    await fixture.whenStable();
    expect((fixture.nativeElement as HTMLElement).querySelector('input')).not.toBeNull();
    expect(document.querySelector('mat-option')?.textContent).toContain('The search did not work');
  });
});
