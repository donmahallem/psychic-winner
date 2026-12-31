'use strict';
// Takes pictures of pages of the app, to look at them:
//
//   docker compose -f docker-compose.dev.yml run --rm browser node shoot.cjs /map "/map?at=F52"
//
// SIZE=1440x900 (default), DARK=1, WAIT=<ms after loading>, NAME=<prefix of the file names>,
// TABS=<n> presses the Tab key n times first, to see where the focus is and how it is marked.
// The pictures land in e2e/out/.

const fs = require('node:fs');
const path = require('node:path');
const { launch, open } = require('./browser.cjs');

const [width, height] = (process.env.SIZE || '1440x900').split('x').map(Number);
const dark = process.env.DARK === '1';
const settle = Number(process.env.WAIT || 1500);
const prefix = process.env.NAME || '';
const tabs = Number(process.env.TABS || 0);

function fileName(route) {
  const base =
    route
      .replace(/^\//, '')
      .replace(/[^A-Za-z0-9]+/g, '-')
      .replace(/-+$/, '') || 'start';
  return `${prefix}${base}${tabs ? `-tab${tabs}` : ''}${dark ? '-dark' : ''}-${width}.png`;
}

(async () => {
  const routes = process.argv.slice(2);
  if (!routes.length) {
    console.error('Name the pages to take, for example: node shoot.cjs /map /findings');
    process.exit(2);
  }
  const out = path.join(__dirname, 'out');
  fs.mkdirSync(out, { recursive: true });
  const browser = await launch();
  try {
    for (const route of routes) {
      const { page, problems } = await open(browser, route, { width, height, dark, settle });
      const file = path.join(out, fileName(route));
      for (let i = 0; i < tabs; i++) await page.keyboard.press('Tab');
      await page.screenshot({ path: file });
      console.log(
        `${route} -> out/${path.basename(file)}${problems.length ? '\n  ' + problems.join('\n  ') : ''}`,
      );
      await page.close();
    }
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
