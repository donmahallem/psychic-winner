import { Component, ViewEncapsulation, computed, inject, input } from '@angular/core';
import { Router } from '@angular/router';
import { Marked } from 'marked';

const marked = new Marked({ gfm: true, breaks: false });

/**
 * `F119`, `L-5` and `#2407` where they stand alone: not in a path, a longer name or a number
 * (`crates/F119`, `PDF119`, `scx#2407`, `#12ab`).
 */
const NAMES = /(?<![\w#./])(?:F([1-9]\d*)|L-([1-9]\d*)|#([1-9]\d*))(?!\w)/g;

/** Where the text is code, or a link already, a name stays as it is. */
const NOT_IN = 'a, code, pre, kbd, samp, script, style, textarea';

/** The links that `linkNames` writes. They are relative, so they work wherever the app is served. */
const INSIDE = /^(?:findings\/\d+|leads\?q=L-\d+&status=all|map\?at=PR\d+)$/;

function linkNames(html: string): string {
  if (html.search(NAMES) < 0) return html;
  // A document apart from the page: nothing in it is run or loaded
  const { body } = new DOMParser().parseFromString(html, 'text/html');
  const walker = body.ownerDocument.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  while (walker.nextNode()) texts.push(walker.currentNode as Text);

  for (const node of texts) {
    if (node.parentElement?.closest(NOT_IN)) continue;
    const parts: (string | HTMLAnchorElement)[] = [];
    let end = 0;
    for (const found of node.data.matchAll(NAMES)) {
      const [name, finding, lead, pull] = found;
      const link = body.ownerDocument.createElement('a');
      link.textContent = name;
      link.setAttribute(
        'href',
        finding
          ? `findings/${finding}`
          : lead
            ? `leads?q=L-${lead}&status=all`
            : `map?at=PR${pull}`,
      );
      parts.push(node.data.slice(end, found.index), link);
      end = found.index + name.length;
    }
    if (parts.length) node.replaceWith(...parts, node.data.slice(end));
  }
  return body.innerHTML;
}

/**
 * Markdown as HTML, with the findings, leads and pull requests it names as links. What is unsafe
 * in it is removed by Angular where it is bound.
 */
export function toHtml(text: string | null | undefined): string {
  if (!text?.trim()) return '';
  const html = marked.parse(text, { async: false });
  // A link out of the tracker opens beside it and learns nothing about where it came from
  return linkNames(html).replaceAll(
    '<a href="http',
    '<a target="_blank" rel="noopener noreferrer" href="http',
  );
}

/**
 * The write-up of a finding, a note, a comment: markdown shown as text to read.
 * `<app-markdown [text]="finding.problem" />`. `F119`, `L-5` and `#2407` in it are links.
 */
@Component({
  selector: 'app-markdown',
  host: { '(click)': 'follow($event)' },
  encapsulation: ViewEncapsulation.None,
  template: `<div class="markdown" [innerHTML]="html()"></div>`,
  styles: `
    app-markdown {
      display: block;
    }
    .markdown {
      font: 400 var(--text-read) / 1.6 var(--font-read);
      max-width: 46rem;
      overflow-wrap: break-word;
    }
    .markdown > :first-child {
      margin-top: 0;
    }
    .markdown > :last-child {
      margin-bottom: 0;
    }
    .markdown h1,
    .markdown h2,
    .markdown h3,
    .markdown h4 {
      font: 600 var(--text-l) / 1.25 var(--font-ui);
      font-stretch: 87.5%;
      margin: 1.4em 0 0.4em;
    }
    .markdown h1 {
      font-size: var(--text-xl);
    }
    .markdown p,
    .markdown ul,
    .markdown ol,
    .markdown pre,
    .markdown table,
    .markdown blockquote {
      margin: 0 0 0.9em;
    }
    .markdown ul,
    .markdown ol {
      padding-inline-start: 1.4em;
    }
    .markdown li + li {
      margin-top: 0.2em;
    }
    .markdown code {
      background: var(--panel-sunk);
      border-radius: var(--radius-s);
      font: 400 0.86em / 1.4 var(--font-code);
      padding: 0.08em 0.3em;
    }
    .markdown pre {
      background: var(--panel-sunk);
      border-radius: var(--radius);
      overflow-x: auto;
      padding: 0.7rem 0.9rem;
    }
    .markdown pre code {
      background: none;
      padding: 0;
    }
    .markdown blockquote {
      border-inline-start: 3px solid var(--rule);
      color: var(--ink-soft);
      padding-inline-start: 0.9em;
    }
    .markdown table {
      border-collapse: collapse;
      font: 400 var(--text-m) / 1.4 var(--font-ui);
    }
    .markdown th,
    .markdown td {
      border: 1px solid var(--rule);
      padding: 0.25rem 0.55rem;
      text-align: start;
    }
    .markdown img {
      max-width: 100%;
    }
  `,
})
export class Markdown {
  readonly text = input<string | null | undefined>('');
  protected readonly html = computed(() => toHtml(this.text()));
  private readonly router = inject(Router);

  /**
   * A link into the tracker goes through the router, as any other link of the app: the page is
   * not loaded anew. A click that asks for a tab or a window of its own is left to the browser.
   */
  protected follow(event: MouseEvent): void {
    if (event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const href = (event.target as Element).closest('a')?.getAttribute('href') ?? '';
    if (!INSIDE.test(href)) return;
    event.preventDefault();
    void this.router.navigateByUrl(`/${href}`);
  }
}
