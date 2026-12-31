'use strict';
// Headless Chrome for the scripts of this folder. They run in the `browser` container of
// docker-compose.dev.yml, against the built app that the development copy of the tracker serves.

const puppeteer = require('puppeteer');

const APP = (process.env.APP_URL || 'http://api:8090/app').replace(/\/$/, '');

function launch() {
  return puppeteer.launch({
    headless: true,
    // On a busy machine Chrome can take longer than the usual 30 seconds to come up
    timeout: 120000,
    // No sandbox: only the tracker's own pages are loaded. WebGL is drawn in software.
    args: [
      '--no-sandbox',
      '--enable-unsafe-swiftshader',
      '--use-angle=swiftshader',
      '--ignore-gpu-blocklist',
      '--font-render-hinting=none',
    ],
  });
}

/**
 * With READ_ONLY=1 nothing but reads leaves the page: every other request is refused in the
 * browser and named as a problem. For looking at a tracker whose data must not change.
 */
async function guard(page, problems) {
  if (!process.env.READ_ONLY) return;
  await page.setRequestInterception(true);
  page.on('request', (request) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(request.method())) {
      void request.continue();
      return;
    }
    problems?.push(`refused, not a read: ${request.method()} ${request.url()}`);
    void request.abort('blockedbyclient');
  });
}

/**
 * Opens a page of the app and waits until it has loaded what it asked for.
 * `problems` collects errors of the console and of the page while it is open.
 */
async function open(browser, path, options = {}) {
  const { width = 1440, height = 900, dark = false, motion = false, settle = 400 } = options;
  const page = await browser.newPage();
  await page.setViewport({ width, height, deviceScaleFactor: 1 });
  await page.emulateMediaFeatures([
    { name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' },
    { name: 'prefers-reduced-motion', value: motion ? 'no-preference' : 'reduce' },
  ]);
  const problems = [];
  await guard(page, problems);
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => problems.push(`page: ${error.message || error}`));
  page.on('response', (response) => {
    if (response.status() >= 400) problems.push(`${response.status()} ${response.url()}`);
  });
  await page.goto(APP + path, { waitUntil: 'networkidle0', timeout: 60000 });
  await new Promise((done) => setTimeout(done, settle));
  return { page, problems };
}

module.exports = { APP, guard, launch, open };
