import { TestBed } from '@angular/core/testing';
import { exactly } from './ago';
import { When } from './when';

describe('When', () => {
  async function shown(time: string | null) {
    const fixture = TestBed.createComponent(When);
    fixture.componentRef.setInput('time', time);
    await fixture.whenStable();
    return (fixture.nativeElement as HTMLElement).querySelector('time');
  }

  it('says how long ago it was, and the exact time under the pointer', async () => {
    const hours = 2 * 3600 * 1000;
    // The tracker writes UTC without saying so
    const time = new Date(Date.now() - hours).toISOString().replace('Z', '');
    const at = await shown(time);
    expect(at?.textContent).toBe('2 hours ago');
    expect(at?.getAttribute('datetime')).toBe(`${time}Z`);
    expect(at?.title).toBe(exactly(time));
    expect(at?.title).toMatch(/^\d{1,2} \w+ \d{4}, \d\d:\d\d$/);
  });

  it('shows nothing where there is no time', async () => {
    expect(await shown(null)).toBeNull();
    expect(await shown('never')).toBeNull();
  });
});
