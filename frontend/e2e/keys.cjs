'use strict';
// Walks a page with the Tab key and prints each stop: what it is, its name, and whether the
// focus can be seen. For looking at the order by eye, and for finding stops without a name.
//
//   docker compose -f docker-compose.dev.yml run --rm browser node keys.cjs /findings 40

const { launch, open } = require('./browser.cjs');

(async () => {
  const [route = '/findings', count = '40'] = process.argv.slice(2);
  const browser = await launch();
  try {
    const { page } = await open(browser, route);
    let nameless = 0;
    let unseen = 0;
    for (let i = 1; i <= Number(count); i++) {
      await page.keyboard.press('Tab');
      const stop = await page.evaluate(() => {
        const el = document.activeElement;
        if (!el || el === document.body) return null;
        const labelled = (el.getAttribute('aria-labelledby') || '')
          .split(/\s+/)
          .map((id) => document.getElementById(id)?.textContent ?? '')
          .join(' ');
        const label = el.labels?.[0]?.textContent ?? '';
        const name = (
          el.getAttribute('aria-label') ||
          labelled ||
          label ||
          el.innerText ||
          el.getAttribute('title') ||
          el.getAttribute('placeholder') ||
          ''
        )
          .replace(/\s+/g, ' ')
          .trim();
        const style = getComputedStyle(el);
        const ring = style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0;
        // Material draws the focus of some controls on a child or a pseudo-element
        const inner = [
          ...el.querySelectorAll(
            '.mat-focus-indicator, .mat-mdc-focus-indicator, .mdc-evolution-chip__action',
          ),
        ]
          .concat(
            el.classList.contains('mat-focus-indicator') ||
              el.classList.contains('mat-mdc-focus-indicator')
              ? [el]
              : [],
          )
          .some(
            (part) =>
              getComputedStyle(part, '::before').borderStyle !== 'none' &&
              parseFloat(getComputedStyle(part, '::before').borderWidth) > 0,
          );
        const box = el.getBoundingClientRect();
        return {
          what:
            el.getAttribute('role') || el.tagName.toLowerCase() + (el.type ? `[${el.type}]` : ''),
          name: name.slice(0, 60),
          seen: ring || inner || style.boxShadow !== 'none',
          at: `${Math.round(box.x)},${Math.round(box.y)}`,
        };
      });
      if (!stop) {
        console.log(`${String(i).padStart(3)}  (the focus left the page)`);
        continue;
      }
      if (!stop.name) nameless++;
      if (!stop.seen) unseen++;
      console.log(
        `${String(i).padStart(3)}  ${stop.what.padEnd(16)} ${stop.at.padEnd(10)} ${stop.seen ? ' ' : 'NO FOCUS MARK'} ${stop.name || 'NO NAME'}`,
      );
    }
    console.log(
      `${nameless} stops without a name, ${unseen} without a focus mark that this script can see`,
    );
  } finally {
    await browser.close();
  }
})();
