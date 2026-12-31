import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideIcons } from '../core/icons';
import { PullFacts } from '../core/look';
import { FindingLine } from './finding-line';
import { PullLink } from './pull-link';

@Component({
  selector: 'app-lines-host',
  imports: [FindingLine, PullLink],
  template: `
    <app-finding-line [number]="119" status="in_review" title="Ends are swapped"
      >bugs-0013</app-finding-line
    >
    <app-finding-line [number]="7" status="open" title="A long title" [lines]="2" below />
    <app-pull-link [number]="2407" [pull]="pull" title="The search ends" map />
    <app-pull-link [number]="7" />
  `,
})
class LinesHost {
  readonly pull: PullFacts = { state: 'OPEN', ci: 'pending', landed: false, unresolved: 2 };
}

describe('FindingLine and PullLink', () => {
  async function page() {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideIcons(),
      ],
    });
    const fixture = TestBed.createComponent(LinesHost);
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  }
  const words = (el: Element | null | undefined) => el?.textContent?.trim();

  it('shows a finding with its state, its page and its place on the map', async () => {
    const line = (await page()).querySelector('app-finding-line');
    expect(line?.querySelector('app-ref a')?.getAttribute('href')).toBe('/findings/119');
    expect(words(line?.querySelector('app-state-tag'))).toBe('in review');
    expect(words(line?.querySelector('.text'))).toBe('Ends are swapped bugs-0013');
    const map = line?.querySelector('app-map-link a');
    expect(map?.getAttribute('href')).toBe('/map?at=F119');
    expect(map?.getAttribute('aria-label')).toBe('Show F119 on the map');
  });

  it('cuts the title only where it is asked to, and has it in full under the pointer', async () => {
    const [whole, cut] = (await page()).querySelectorAll<HTMLElement>('app-finding-line .text');
    expect(whole.className).toBe('text');
    expect(whole.hasAttribute('title')).toBe(false);
    expect(whole.style.getPropertyValue('--lines')).toBe('');

    expect(cut.classList).toContain('cut');
    expect(cut.classList).toContain('below');
    expect(cut.title).toBe('A long title');
    expect(cut.style.getPropertyValue('--lines')).toBe('2');
  });

  it('shows a pull request with its state in words', async () => {
    const [first, second] = (await page()).querySelectorAll('app-pull-link');
    const github = first.querySelector<HTMLAnchorElement>('a.github');
    expect(github?.href).toBe('https://github.com/tangency-labs/scx/pull/2407');
    expect(github?.rel).toBe('noopener noreferrer');
    expect(github?.title).toBe('The search ends');
    expect(words(first.querySelector('app-state-tag'))).toBe('open, CI pending');
    expect(words(first.querySelector('.threads'))).toBe('2 open review threads');
    expect(first.querySelector('app-map-link a')?.getAttribute('aria-label')).toBe(
      'Show #2407 on the map',
    );

    // Where only the number is known
    expect(second.querySelector('app-state-tag')).toBeNull();
    expect(second.querySelector('app-map-link')).toBeNull();
    expect(second.querySelector('a.github')?.hasAttribute('title')).toBe(false);
  });
});
