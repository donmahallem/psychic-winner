import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { Markdown, toHtml } from './markdown';

/** The links of a text, as "name -> address". */
function links(text: string): string[] {
  const { body } = new DOMParser().parseFromString(toHtml(text), 'text/html');
  return [...body.querySelectorAll('a')].map(
    (a) => `${a.textContent} -> ${a.getAttribute('href')}`,
  );
}

describe('Markdown', () => {
  it('turns markdown into HTML', () => {
    expect(toHtml('The **ends** of `sweep`')).toBe(
      '<p>The <strong>ends</strong> of <code>sweep</code></p>\n',
    );
    expect(toHtml('')).toBe('');
    expect(toHtml(null)).toBe('');
  });

  it('opens a link to elsewhere beside the tracker', () => {
    expect(toHtml('[the PR](https://github.com/x/y/pull/1)')).toContain(
      '<a target="_blank" rel="noopener noreferrer" href="https://github.com/x/y/pull/1">the PR</a>',
    );
  });

  it('shows no script and no handler of a text from elsewhere', async () => {
    const fixture = TestBed.createComponent(Markdown);
    fixture.componentRef.setInput(
      'text',
      'Fine <script>alert(1)</script> <img src="x" onerror="alert(2)"> [bad](javascript:alert(3))',
    );
    await fixture.whenStable();
    const shown = (fixture.nativeElement as HTMLElement).innerHTML;
    expect(shown).toContain('Fine');
    expect(shown).not.toContain('<script');
    expect(shown).not.toContain('onerror');
    expect(shown).not.toContain('href="javascript:');
  });

  it('links the findings, leads and pull requests that a text names', () => {
    expect(links('F119 came from L-5 (see #2407), not from **F12**.')).toEqual([
      'F119 -> findings/119',
      'L-5 -> leads?q=L-5&status=all',
      '#2407 -> map?at=PR2407',
      'F12 -> findings/12',
    ]);
    expect(toHtml('As in F119, only & again')).toBe(
      '<p>As in <a href="findings/119">F119</a>, only &amp; again</p>\n',
    );
  });

  it('leaves names alone in code and in links', () => {
    expect(links('`F119` and\n\n```\nfix L-5 #2407\n```\n\n    F12 indented')).toEqual([]);
    expect(links('<code>x <b>F119</b></code>')).toEqual([]);
    expect(links('[what F119 says](https://example.org/F119)')).toEqual([
      'what F119 says -> https://example.org/F119',
    ]);
  });

  it('leaves alone what only looks like a name', () => {
    expect(links('PDF119, F0, F12a, XL-5, #12ab, scx#2407, crates/F119, L5 and f119')).toEqual([]);
  });

  it('lets nothing unsafe through beside a name', async () => {
    const fixture = TestBed.createComponent(Markdown);
    fixture.componentRef.setInput(
      'text',
      'F119 <img src="x" alt="a > F12" onerror="alert(1)"> <a href="javascript:alert(2)">L-5</a> <svg><script>alert(3)</script></svg>',
    );
    await fixture.whenStable();
    const host = fixture.nativeElement as HTMLElement;
    expect(host.querySelector('a[href="findings/119"]')?.textContent).toBe('F119');
    expect(host.querySelector('img')?.alt).toBe('a > F12');
    expect(host.querySelector('script, [onerror], a[href^="javascript:"]')).toBeNull();
  });

  it('goes to a finding without loading the page anew', async () => {
    const go = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    const fixture = TestBed.createComponent(Markdown);
    fixture.componentRef.setInput('text', 'See L-5');
    await fixture.whenStable();
    const link = (fixture.nativeElement as HTMLElement).querySelector('a') as HTMLAnchorElement;
    const click = (init: MouseEventInit = {}) =>
      new MouseEvent('click', { bubbles: true, cancelable: true, ...init });

    const plain = click();
    link.dispatchEvent(plain);
    expect(plain.defaultPrevented).toBe(true);
    expect(go).toHaveBeenCalledExactlyOnceWith('/leads?q=L-5&status=all');

    // For a tab of its own the browser follows the link itself
    let leftAlone = false;
    const last = (event: Event) => {
      leftAlone = !event.defaultPrevented;
      event.preventDefault();
    };
    document.addEventListener('click', last, { once: true });
    link.dispatchEvent(click({ ctrlKey: true }));
    expect(leftAlone).toBe(true);
    expect(go).toHaveBeenCalledOnce();
  });
});
