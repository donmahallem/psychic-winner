import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideIcons } from '../core/icons';
import { SearchField } from './search-field';

describe('SearchField', () => {
  async function field(value = '') {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideIcons()],
    });
    const fixture = TestBed.createComponent(SearchField);
    const sent: string[] = [];
    fixture.componentInstance.changed.subscribe((text) => sent.push(text));
    fixture.componentRef.setInput('label', 'Search');
    fixture.componentRef.setInput('value', value);
    await fixture.whenStable();
    const box = (fixture.nativeElement as HTMLElement).querySelector('input') as HTMLInputElement;
    const type = (text: string) => {
      box.value = text;
      box.dispatchEvent(new Event('input'));
    };
    const enter = () => box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    return { fixture, sent, box, type, enter };
  }

  afterEach(() => {
    vi.useRealTimers();
  });

  it('sends the text once, when the typing ends', async () => {
    const { sent, type } = await field();
    vi.useFakeTimers();
    type('swe');
    vi.advanceTimersByTime(200);
    type('sweep ');
    vi.advanceTimersByTime(200);
    expect(sent).toEqual([]);
    vi.advanceTimersByTime(100);
    expect(sent).toEqual(['sweep']);
    vi.advanceTimersByTime(1000);
    expect(sent).toEqual(['sweep']);
  });

  it('sends at once with Enter, without the spaces around', async () => {
    const { sent, type, enter } = await field();
    type(' sweep ');
    enter();
    enter();
    expect(sent).toEqual(['sweep']);
  });

  it('says when it was emptied', async () => {
    const { sent, type, enter } = await field('sweep');
    type('');
    enter();
    expect(sent).toEqual(['']);
  });

  it('leaves alone what is being typed when its own text comes back', async () => {
    const { fixture, box, type, enter } = await field();
    type('sweep ');
    enter();
    type('sweep pa');
    fixture.componentRef.setInput('value', 'sweep');
    await fixture.whenStable();
    expect(box.value).toBe('sweep pa');
  });

  it('follows the address when something else changes it', async () => {
    const { fixture, box } = await field('L-5');
    expect(box.value).toBe('L-5');
    fixture.componentRef.setInput('value', '');
    await fixture.whenStable();
    expect(box.value).toBe('');
  });

  it('empties the box on demand even if nothing was drawn since the typing', async () => {
    const { fixture, sent, box, type } = await field();
    vi.useFakeTimers();
    // No change detection between the two: the binding of the box never saw 'sweep'
    type('sweep');
    fixture.componentInstance.reset();
    expect(box.value).toBe('');
    vi.advanceTimersByTime(1000);
    expect(sent).toEqual([]);
  });

  it('forgets on demand what was typed and not sent', async () => {
    const { fixture, sent, box, type, enter } = await field();
    type('sweep');
    await fixture.whenStable();
    fixture.componentInstance.reset();
    await fixture.whenStable();
    expect(box.value).toBe('');
    enter();
    expect(sent).toEqual([]);
  });
});
