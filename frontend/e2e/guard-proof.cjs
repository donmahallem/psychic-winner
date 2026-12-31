'use strict';
// Shows that READ_ONLY=1 refuses a request that is not a read, and lets reads through.
// The address asked for does not exist, so nothing is written with or without the guard.
const { launch, open } = require('./browser.cjs');

(async () => {
  const browser = await launch();
  try {
    const { page, problems } = await open(browser, '/findings');
    const sent = await page.evaluate(async () => {
      const tried = async (method) => {
        try {
          return `${method} answered ${(await fetch('/api/no-such-address', { method })).status}`;
        } catch (error) {
          return `${method} refused in the browser (${error.message})`;
        }
      };
      return [await tried('GET'), await tried('POST'), await tried('DELETE')];
    });
    console.log(sent.join('\n'));
    console.log(problems.filter((p) => p.startsWith('refused')).join('\n'));
  } finally {
    await browser.close();
  }
})();
