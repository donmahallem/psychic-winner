'use strict';
// Browser checks of the built app, against the development copy of the tracker:
//
//   docker compose -f docker-compose.dev.yml run --rm browser
//
// Every page must load without an error in the console or a failed request, must pass the
// accessibility rules of axe (WCAG 2.2 A and AA) by day and by night, and the map must be
// walkable. ONLY=<part of a test name> runs a part of them. With READ_ONLY=1 and APP_URL set to
// another tracker, the same checks look at that one and can change nothing there.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const { guard, launch, open } = require('./browser.cjs');

const AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const RULES = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/** The pages, with something that must stand on each once it has loaded. */
const PAGES = [
  { path: '/map', has: 'app-map-page .plate canvas' },
  { path: '/map?at=F52', has: 'app-node-panel h2' },
  { path: '/map?around=F52&depth=1&at=F52&flat=1', has: 'app-node-panel h2' },
  // The browser: the crates, one crate with its files, the outline of a file
  { path: '/code', has: 'app-crate-list a[data-crate="scx-num"]' },
  {
    path: '/code?crate=scx-num',
    has: 'app-crate-view a[data-file="crates/scx-num/src/vector3d.rs"]',
  },
  {
    path: '/code?file=crates/scx-num/src/vector3d.rs',
    has: 'app-file-outline li.row a[data-symbol]',
  },
  // Similar symbols beside the tree; another commit than the newest; what changed since a commit
  {
    path: '/code?at=scx-surfacing::exit::exit_since&view=picture',
    has: 'app-tree-picture [data-key^="similar:"]',
  },
  {
    path: '/code?at=scx-surfacing::exit::exit_since&view=list',
    has: 'app-tree-list section[data-part="similar"]',
  },
  { path: '/code?commit=d10ffe9285', has: 'select[data-commit-choice]' },
  { path: '/code?since=d10ffe9285', has: 'select[data-since-choice]' },
  {
    path: '/code?crate=scx-blend&since=d10ffe9285&show=changes',
    has: 'app-code-changes li[data-change]',
  },
  {
    path: '/code?file=crates/scx-nurbs/src/curve.rs&since=d10ffe9285',
    has: 'app-file-outline li.row [data-similar]',
  },
  {
    path: '/code?at=scx-mass::breaks::closed_ends&view=picture',
    has: 'app-tree-picture [data-key^="up:"]',
  },
  { path: '/code?at=scx-mass::breaks::closed_ends&view=list', has: 'app-tree-list li li' },
  // A hub: one side is cut, wide groups share a trunk, and long names are drawn shortened
  {
    path: '/code?at=scx-num::vector3d::Point3&up=2&down=1&kinds=calls,uses,implements&view=picture',
    has: 'app-tree-picture g[role="treeitem"][data-key^="up:"]',
  },
  { path: '/findings', has: 'app-findings-page' },
  { path: '/findings/119', has: 'app-finding-page' },
  { path: '/findings/new', has: 'app-new-finding-page' },
  { path: '/leads', has: 'mat-tab-nav-panel > *:not(router-outlet)' },
  { path: '/attention', has: 'mat-tab-nav-panel > *:not(router-outlet)' },
  { path: '/pulls', has: 'mat-tab-nav-panel > *:not(router-outlet)' },
  { path: '/overlaps', has: 'mat-tab-nav-panel > *:not(router-outlet)' },
  { path: '/bundles', has: 'mat-tab-nav-panel > *:not(router-outlet)' },
  { path: '/relations', has: 'mat-tab-nav-panel > *:not(router-outlet)' },
  { path: '/no/such/page', has: 'app-not-found' },
];

let browser;
test.before(async () => {
  browser = await launch();
});
test.after(async () => {
  await browser?.close();
});

const only = process.env.ONLY || '';
const wanted = (name) => !only || name.includes(only);

/** What axe finds wrong on the page, one line for each rule with the places it fails at. */
async function axe(page) {
  await page.addScriptTag({ content: AXE });
  const found = await page.evaluate(
    (rules) => window.axe.run(document, { runOnly: { type: 'tag', values: rules } }),
    RULES,
  );
  return found.violations.map((v) => {
    const places = v.nodes.slice(0, 6).map((n) => {
      const why = (n.failureSummary || '').split('\n').slice(1).join(' ').trim();
      return `    ${n.target.join(' ')}${why ? `: ${why}` : ''}`;
    });
    return `${v.id} (${v.impact}): ${v.help}\n${places.join('\n')}`;
  });
}

/**
 * Each page by day and by night, in a wide, a middle and a narrow window: below their
 * breakpoints the pages show other things (one cell for a row, a choice for the order, a top
 * bar of two rows), and the rules of axe must hold there too.
 */
const WIDTHS = [1440, 1030, 420];

for (const { path, has } of PAGES) {
  for (const width of WIDTHS) {
    for (const dark of [false, true]) {
      const name = `${path} ${dark ? 'by night' : 'by day'}${width === 1440 ? '' : `, ${width} px wide`}`;
      if (!wanted(name)) continue;
      test(name, async () => {
        const { page, problems } = await open(browser, path, { dark, width });
        try {
          assert.ok(await page.$(has), `the page shows ${has}`);
          assert.deepEqual(problems, [], 'no error in the console and no failed request');
          assert.deepEqual(await axe(page), [], 'no accessibility rule is broken');
          const title = await page.title();
          assert.match(title, /scx findings$/, 'the tab is named after the page and the tracker');
        } finally {
          await page.close();
        }
      });
    }
  }
}

/**
 * Lists against the tracker itself. For each address the page is opened, the number it says
 * it shows is read from its text, and the same question is put to the API with the
 * parameters spelled as the API names them. A filter that the page spells wrongly is
 * ignored by the tracker without a word: only this comparison notices.
 */
const API = new URL(process.env.APP_URL || 'http://api:8090/app').origin;

async function ask(path) {
  const answer = await fetch(API + path);
  assert.equal(answer.status, 200, `${path} answers`);
  const body = await answer.json();
  const total = answer.headers.get('x-total-count');
  return total === null ? body.length : Number(total);
}

const UNFINISHED = 'open,in_review,partial,blocked';
const LISTS = [
  // [the address, what the page says, the same asked of the API]
  ['/findings', /of ([\d,]+) findings/, `/api/findings?status=${UNFINISHED}&limit=1`],
  ['/findings?status=all', /of ([\d,]+) findings/, '/api/findings?limit=1'],
  [
    '/findings?severity=high',
    /of ([\d,]+) findings?/,
    `/api/findings?status=${UNFINISHED}&severity=high&limit=1`,
  ],
  [
    '/findings?tag=bug',
    /of ([\d,]+) findings?/,
    `/api/findings?status=${UNFINISHED}&tag=bug&limit=1`,
  ],
  [
    '/findings?crate=scx-blend',
    /of ([\d,]+) findings?/,
    `/api/findings?status=${UNFINISHED}&crate=scx-blend&limit=1`,
  ],
  [
    '/findings?q=sweep',
    /of ([\d,]+) findings?/,
    `/api/findings?status=${UNFINISHED}&q=sweep&limit=1`,
  ],
  [
    '/findings?unblocked=1',
    /of ([\d,]+) findings?/,
    `/api/findings?status=${UNFINISHED}&unblocked=true&limit=1`,
  ],
  ['/leads', /^([\d,]+) leads?$/m, '/api/leads?status=new&limit=1'],
  [
    '/leads?status=dismissed',
    /of ([\d,]+)|^([\d,]+) leads?$/m,
    '/api/leads?status=dismissed&limit=1',
  ],
  [
    '/leads?status=all&q=budget',
    /of ([\d,]+)|^([\d,]+) leads?$/m,
    '/api/leads?status=all&q=budget&limit=1',
  ],
  [
    // The page asks for the whole name of a source, where `source` matches a part of it
    '/leads?source=review',
    /of ([\d,]+)|^([\d,]+) leads?$/m,
    '/api/leads?status=new&source_is=review&limit=1',
  ],
  ['/pulls', /^([\d,]+) pull requests?$/m, '/api/pulls?state=open&limit=1'],
  ['/pulls?state=all', /^([\d,]+) pull requests?$/m, '/api/pulls?limit=1'],
  ['/pulls?q=blend', /^([\d,]+) pull requests?$/m, '/api/pulls?state=open&q=blend&limit=1'],
  ['/pulls?linked=1', /^([\d,]+) pull requests?$/m, '/api/pulls?state=open&linked=true&limit=1'],
  ['/relations', /^([\d,]+) relations?$/m, '/api/relations'],
  [
    '/relations?kind=depends_on',
    /^([\d,]+) (?:of [\d,]+ )?relations?/m,
    '/api/relations?kind=depends_on',
  ],
  ['/overlaps', /^([\d,]+) files?/m, '/api/overlaps?active_only=true'],
  ['/overlaps?status=all', /^([\d,]+) files?/m, '/api/overlaps?active_only=false'],
];

for (const [address, says, question] of LISTS) {
  const name = `${address} shows what the tracker has`;
  if (!wanted(name)) continue;
  test(name, async () => {
    const [expected, { page, problems }] = await Promise.all([
      ask(question),
      open(browser, address),
    ]);
    try {
      const text = await page.evaluate(() => document.body.innerText);
      const found = says.exec(text);
      assert.ok(found, `the page says how many it shows (looked for ${says})`);
      const shown = Number((found[1] ?? found[2]).replaceAll(',', ''));
      assert.equal(
        shown,
        expected,
        `the page shows ${shown}, the tracker has ${expected} for ${question}`,
      );
      const rows = await page.$$eval(
        'tr.mat-mdc-row:not(.detail-row), li.group',
        (found) => found.length,
      );
      if (expected > 0) assert.ok(rows > 0, 'and it draws rows');
      assert.deepEqual(problems, []);
    } finally {
      await page.close();
    }
  });
}

if (wanted('the map can be walked')) {
  test('the map can be walked from the search field, the panel and the back button', async () => {
    const { page, problems } = await open(browser, '/map');
    try {
      const count = await page.$eval('.counts', (el) => el.textContent.trim());
      assert.match(count, /^[1-9]\d* nodes, [1-9]\d* connections/, 'the map has nodes');

      // Find a finding by its number and choose it
      await page.type('app-root > header app-jump input', 'F52');
      await page.waitForSelector('mat-option .name');
      await page.keyboard.press('Enter');
      await page.waitForSelector('app-node-panel h2');
      assert.equal(await page.$eval('app-node-panel h2', (el) => el.textContent.trim()), 'F52');
      assert.equal(new URL(page.url()).searchParams.get('at'), 'F52');

      // Walk on over its first connection that is a finding or a pull request
      const next = await page.$$eval('app-node-panel .links .name', (names) =>
        names.map((n) => n.textContent.trim()).find((t) => /^(F|PR)\d+$/.test(t)),
      );
      assert.ok(next, 'F52 is connected to a finding or a pull request');
      await page.evaluate((id) => {
        const names = [...document.querySelectorAll('app-node-panel .links .name')];
        names
          .find((n) => n.textContent.trim() === id)
          .closest('button')
          .click();
      }, next);
      await page.waitForFunction(
        (id) => document.querySelector('app-node-panel h2')?.textContent.trim() === id,
        {},
        next,
      );
      assert.equal(new URL(page.url()).searchParams.get('at'), next);
      const trail = await page.$$eval('.trail .stop', (stops) =>
        stops.map((s) => s.textContent.trim()),
      );
      assert.deepEqual(trail, ['F52', next], 'the walk is written down');

      // The back button of the browser goes one step back
      await page.goBack();
      await page.waitForFunction(
        () => document.querySelector('app-node-panel h2')?.textContent.trim() === 'F52',
      );

      // Only what is around the node
      await page.evaluate(() => {
        const buttons = [...document.querySelectorAll('app-node-panel .actions button')];
        buttons.find((b) => b.textContent.includes('Show only what is around it')).click();
      });
      await page.waitForFunction(() => new URL(location.href).searchParams.get('around') === 'F52');
      await page.waitForFunction(() =>
        /Around F52/.test(document.querySelector('.tools')?.textContent),
      );

      // Closing the panel chooses nothing
      await page.click('app-node-panel .close');
      await page.waitForFunction(() => !new URL(location.href).searchParams.has('at'));
      assert.deepEqual(problems, []);
    } finally {
      await page.close();
    }
  });
}

if (wanted('the tree of a symbol can be walked')) {
  test('the tree of a symbol can be walked from the search field, the picture and the keys', async () => {
    const { page, problems } = await open(browser, '/code?view=picture');
    const at = () => new URL(page.url()).searchParams.get('at');
    const middle = () =>
      page.$eval('app-tree-picture g[data-key="middle"] .name', (el) => el.textContent.trim());
    const counts = async () => {
      const said = await page.$eval('app-code-page .about [role="status"]', (el) =>
        el.textContent.trim(),
      );
      const found = /^([\d,]+) callers?, ([\d,]+) callees?/.exec(said);
      assert.ok(found, `the page says how many callers and callees it shows, not "${said}"`);
      return found.slice(1).map((n) => Number(n.replaceAll(',', '')));
    };
    try {
      // Find a function by two words of its name and take the one of scx-mass
      await page.type('app-code-page app-symbol-search input', 'closed ends');
      await page.waitForSelector('mat-option:not([aria-disabled="true"])');
      await page.evaluate(() => {
        const options = [...document.querySelectorAll('mat-option')];
        options.find((o) => o.textContent.includes('scx-mass')).click();
      });
      await page.waitForSelector('app-tree-picture g[data-key="middle"]');
      assert.equal(at(), 'scx-mass::breaks::closed_ends');
      assert.equal(await middle(), 'closed_ends');
      const [callers, callees] = await counts();
      assert.ok(callers >= 4 && callees >= 6, 'its four callers and its callees are drawn');

      // Choose a callee in the picture: the panel is about it, the middle stays
      const key = await page.$$eval('app-tree-picture g[role="treeitem"]', (nodes) =>
        nodes
          .find((g) => g.querySelector('.name').textContent.trim() === 'copies')
          ?.getAttribute('data-key'),
      );
      assert.match(key ?? '', /^down:/, 'the callee `copies` is on the side of the callees');
      await page.click(`app-tree-picture g[data-key="${key}"] .name`);
      await page.waitForFunction(
        () => document.querySelector('app-symbol-facts h2')?.textContent.trim() === 'copies',
      );
      assert.equal(await middle(), 'closed_ends');

      // Put it in the middle, and go back with the browser
      await page.evaluate(() => {
        const buttons = [...document.querySelectorAll('app-symbol-facts button')];
        buttons.find((b) => b.textContent.includes('Put in the middle')).click();
      });
      await page.waitForFunction(
        () => new URL(location.href).searchParams.get('at') === 'scx-mass::patch::copies',
      );
      await page.waitForFunction(
        () =>
          document
            .querySelector('app-tree-picture g[data-key="middle"] .name')
            ?.textContent.trim() === 'copies',
      );
      await page.goBack();
      await page.waitForFunction(
        () =>
          document
            .querySelector('app-tree-picture g[data-key="middle"] .name')
            ?.textContent.trim() === 'closed_ends',
      );

      // One step more of callers shows more of them
      await page.click('app-code-page button[aria-label="One step more of callers"]');
      await page.waitForFunction(() => new URL(location.href).searchParams.get('up') === '3');
      await page.waitForFunction(
        (before) => {
          const said = document.querySelector('app-code-page .about [role="status"]');
          const found = /^([\d,]+) callers?/.exec(said?.textContent.trim() ?? '');
          return found && Number(found[1].replaceAll(',', '')) > before;
        },
        {},
        callers,
      );

      // The keys: from the middle to a callee and back, Enter chooses
      // (Puppeteer's own focus() takes HTML elements only, and these are SVG)
      await page.evaluate(() =>
        document.querySelector('app-tree-picture g[data-key="middle"]').focus(),
      );
      await page.keyboard.press('ArrowRight');
      const reached = await page.evaluate(() => document.activeElement?.getAttribute('data-key'));
      assert.match(reached ?? '', /^down:/, 'the right arrow goes to a callee');
      await page.keyboard.press('Enter');
      await page.waitForFunction(
        (k) =>
          document
            .querySelector(`app-tree-picture g[data-key="${k}"]`)
            ?.getAttribute('aria-selected') === 'true',
        {},
        reached,
      );
      await page.keyboard.press('ArrowLeft');
      assert.equal(
        await page.evaluate(() => document.activeElement?.getAttribute('data-key')),
        'middle',
        'the left arrow goes back to the middle',
      );

      // The same as a list
      await page.evaluate(() => {
        const toggles = [...document.querySelectorAll('app-code-page mat-button-toggle button')];
        toggles.find((b) => b.textContent.trim() === 'List').click();
      });
      await page.waitForSelector('app-tree-list li li');
      assert.equal(new URL(page.url()).searchParams.get('view'), 'list');
      assert.deepEqual(problems, []);
    } finally {
      await page.close();
    }
  });
}

if (wanted('the code can be browsed')) {
  test('the code can be browsed from a crate to a file, a symbol and back', async () => {
    const { page, problems } = await open(browser, '/code');
    const param = (name) => new URL(page.url()).searchParams.get(name);
    const said = (inside) =>
      page.$eval(`${inside} [role="status"]`, (el) => el.textContent.trim().replace(/\s+/g, ' '));
    try {
      // The crates, narrowed by a part of a name
      await page.waitForSelector('app-crate-list a[data-crate="scx-base"]');
      assert.match(await said('app-crate-list'), /^[1-9]\d* crates$/);
      await page.type('app-crate-list app-search-field input', 'scx-nu');
      await page.waitForFunction(
        () => !document.querySelector('app-crate-list a[data-crate="scx-base"]'),
      );
      assert.match(await said('app-crate-list'), /^\d+ of \d+ crates$/);

      // The search field of the page knows crates too: what the user typed and did not find
      await page.type('app-code-page app-symbol-search input', 'scx-num');
      await page.waitForSelector('mat-option [data-crate="scx-num"]');
      await page.evaluate(() =>
        document.querySelector('mat-option [data-crate="scx-num"]').closest('mat-option').click(),
      );
      await page.waitForSelector('app-crate-view a[data-file="crates/scx-num/src/vector3d.rs"]');
      assert.equal(param('crate'), 'scx-num');
      assert.match(await said('app-crate-view'), /^[1-9]\d* files$/);
      assert.ok(await page.$('app-crate-view a[data-symbol]'), 'its most referred to symbols');

      // A file of it, and its outline
      await page.click('app-crate-view a[data-file="crates/scx-num/src/vector3d.rs"]');
      await page.waitForSelector('app-file-outline li.row a[data-symbol]');
      assert.equal(param('file'), 'crates/scx-num/src/vector3d.rs');
      assert.match(await said('app-file-outline'), /^[1-9]\d* symbols in [\d,]+ lines$/);
      const trail = await page.$$eval(
        'app-code-trail a, app-code-trail [aria-current="page"]',
        (els) => els.map((el) => el.textContent.trim()),
      );
      assert.deepEqual(trail.slice(0, 2), ['Code', 'scx-num'], 'the trail leads back');

      // A symbol of the outline goes into the middle of a tree
      await page.evaluate(() => {
        const links = [...document.querySelectorAll('app-file-outline li.row a[data-symbol]')];
        links.find((a) => a.getAttribute('data-symbol') === 'scx-num::vector3d::Point3').click();
      });
      await page.waitForFunction(
        () => new URL(location.href).searchParams.get('at') === 'scx-num::vector3d::Point3',
      );
      await page.waitForSelector('app-symbol-facts a[data-file]');

      // From the tree's facts back to the file, and with the browser's button back to the tree
      await page.click('app-symbol-facts a[data-file]');
      await page.waitForSelector('app-file-outline li.row a[data-symbol]');
      assert.equal(param('file'), 'crates/scx-num/src/vector3d.rs');
      assert.equal(param('at'), null);
      await page.goBack();
      await page.waitForFunction(
        () => new URL(location.href).searchParams.get('at') === 'scx-num::vector3d::Point3',
      );
      assert.deepEqual(problems, []);
    } finally {
      await page.close();
    }
  });

  test('the outline of the largest file opens and narrows without a long wait', async () => {
    const { page, problems } = await open(browser, '/code?file=crates/scx-blend/src/insert.rs');
    try {
      await page.waitForSelector('app-file-outline li.row a[data-symbol]');
      const rows = await page.$$eval('app-file-outline li.row', (r) => r.length);
      assert.ok(rows > 1000, `all ${rows} symbols of the file are listed`);
      // Narrowing 1,248 rows: from the last key to the settled list
      const field = 'app-file-outline app-search-field input';
      await page.type(field, 'wall');
      const started = Date.now();
      await page.waitForFunction(
        (before) => {
          const now = document.querySelectorAll('app-file-outline li.row').length;
          return now > 0 && now < before;
        },
        {},
        rows,
      );
      const took = Date.now() - started;
      assert.ok(took < 1500, `the list follows the field within 1.5 s, it took ${took} ms`);
      assert.deepEqual(problems, []);
    } finally {
      await page.close();
    }
  });
}

if (wanted('a way between two nodes')) {
  test('a way between two nodes is found and listed', async () => {
    const { page, problems } = await open(browser, '/map?at=F52');
    try {
      await page.waitForSelector('app-node-panel app-jump input');
      await page.type('app-node-panel app-jump input', 'F43');
      await page.waitForSelector('mat-option .name');
      await page.keyboard.press('Enter');
      await page.waitForSelector('app-node-panel .way li');
      const steps = await page.$$eval('app-node-panel .way .name', (names) =>
        names.map((n) => n.textContent.trim()),
      );
      assert.equal(steps[0], 'F52');
      assert.equal(steps.at(-1), 'F43');
      assert.deepEqual(problems, []);
    } finally {
      await page.close();
    }
  });
}

/**
 * Addresses from the time before the web app, as bookmarks and notes still have them. The
 * tracker leads `/` into the app, and the browser carries the fragment over.
 */
const OLD = [
  ['/#13', '/app/findings/13', 'app-finding-page h1'],
  ['/#F13', '/app/findings/13', 'app-finding-page h1'],
  // A name from the time of the markdown files: the page takes it as the tracker does
  ['/#bugs-0013', '/app/findings/bugs-0013', 'app-finding-page h1'],
  ['/#attention', '/app/attention', 'mat-tab-nav-panel p[role="status"]'],
  ['/finding/119', '/app/findings/119', 'app-finding-page h1'],
  ['/', '/app/map', 'app-map-page .plate canvas'],
];

for (const [old, now, has] of OLD) {
  const name = `the old address ${old} leads to ${now}`;
  if (!wanted(name)) continue;
  test(name, async () => {
    const page = await browser.newPage();
    const direct = await browser.newPage();
    try {
      const problems = [];
      await guard(page, problems);
      await guard(direct, problems);
      page.on('console', (m) => m.type() === 'error' && problems.push(`console: ${m.text()}`));
      page.on('pageerror', (error) => problems.push(`page: ${error.message || error}`));
      page.on('response', (r) => r.status() >= 400 && problems.push(`${r.status()} ${r.url()}`));
      await page.goto(API + old, { waitUntil: 'networkidle0', timeout: 60000 });
      await page.waitForFunction((path) => location.pathname === path, {}, now);
      await page.waitForSelector(has);
      assert.deepEqual(problems, [], 'the page it leads to has loaded without an error');
      assert.equal(new URL(page.url()).hash, '', 'the fragment is used up');
      // No step of its own in the history: one Back leaves the tracker
      await direct.goto(API + now, { waitUntil: 'networkidle0', timeout: 60000 });
      const steps = (p) => p.evaluate(() => history.length);
      assert.equal(await steps(page), await steps(direct), 'as many steps back as a direct visit');
    } finally {
      await page.close();
      await direct.close();
    }
  });
}

/**
 * Narrow windows. Nothing may make the page wider than the window: what is wide (a table, a
 * line of code) scrolls inside its own box.
 */
const NARROW = [360, 420, 768, 1030];
const PATHS = [...new Set(PAGES.map((p) => p.path))];

for (const width of NARROW) {
  const name = `no page is wider than a window of ${width} px`;
  if (!wanted(name)) continue;
  test(name, async () => {
    const wide = [];
    for (const path of PATHS) {
      const { page } = await open(browser, path, { width, height: 800, settle: 200 });
      try {
        const over = await page.evaluate(() => {
          const limit = document.documentElement.clientWidth;
          if (document.documentElement.scrollWidth <= limit) return null;
          // The innermost things that reach past the right edge and are not inside a scroller
          const scrolls = (el) => {
            for (let up = el.parentElement; up; up = up.parentElement) {
              const flow = getComputedStyle(up).overflowX;
              if (flow === 'auto' || flow === 'scroll' || flow === 'hidden') return true;
            }
            return false;
          };
          const culprits = [...document.body.querySelectorAll('*')]
            .filter((el) => el.getBoundingClientRect().right > limit + 1 && !scrolls(el))
            .filter((el, _, all) => !all.some((other) => other !== el && el.contains(other)))
            .slice(0, 3)
            .map((el) => {
              const cls =
                typeof el.className === 'string'
                  ? el.className.trim().split(/\s+/).slice(0, 2).join('.')
                  : '';
              return `${el.tagName.toLowerCase()}${cls ? '.' + cls : ''} (to ${Math.round(el.getBoundingClientRect().right)})`;
            });
          return `${document.documentElement.scrollWidth} px: ${culprits.join(', ')}`;
        });
        if (over) wide.push(`${path} is ${over}`);
      } finally {
        await page.close();
      }
    }
    assert.deepEqual(wide, []);
  });
}

/**
 * The search and the menu of the top bar are loaded after the first picture, and something
 * stands in for them until then. Whatever is done in that time must not be lost: typed fast or
 * slowly, on a quick or a slowed machine, with the files in the cache or not.
 */
const HASTE = [
  { delay: 0, slow: 1 },
  { delay: 15, slow: 1 },
  { delay: 40, slow: 1 },
  { delay: 90, slow: 1 },
  { delay: 15, slow: 4 },
  { delay: 40, slow: 4 },
  { delay: 40, slow: 6 },
];

/** A page that has only just arrived, with or without what an earlier visit left in the cache. */
async function early(fresh, slow) {
  const context = fresh ? await browser.createBrowserContext() : browser.defaultBrowserContext();
  const page = await context.newPage();
  await guard(page);
  await page.setViewport({ width: 1440, height: 900 });
  await page.emulateCPUThrottling(slow);
  await page.goto(API + '/app/findings', { waitUntil: 'domcontentloaded', timeout: 60000 });
  const close = async () => {
    await page.close();
    if (fresh) await context.close();
  };
  return { page, close };
}

/** The middle of what the selector finds, to click it as a person does: by position. */
async function middle(page, selector) {
  await page.waitForSelector(selector);
  return page.evaluate((selector) => {
    const box = document.querySelector(selector).getBoundingClientRect();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  }, selector);
}

if (wanted('the search of the top bar takes what is typed at once')) {
  test('the search of the top bar takes what is typed at once', async () => {
    const lost = [];
    for (const { delay, slow } of HASTE) {
      for (const fresh of [true, false]) {
        const { page, close } = await early(fresh, slow);
        try {
          const at = await middle(page, 'header.bar input');
          await page.mouse.click(at.x, at.y);
          // One letter too many and Backspace: taking away must cross the handover too
          await page.keyboard.type('F52x', { delay });
          await page.keyboard.press('Backspace', { delay });
          await page.waitForSelector('mat-option .name', { timeout: 30000 });
          const typed = await page.evaluate(() => document.activeElement?.value);
          if (typed !== 'F52') {
            lost.push(
              `${delay} ms between keys, ${slow}x slower, ${fresh ? 'no' : 'a'} cache: "${typed}"`,
            );
            continue;
          }
          await page.keyboard.press('Enter');
          await page.waitForFunction(() => new URL(location.href).searchParams.get('at') === 'F52');
        } finally {
          await close();
        }
      }
    }
    assert.deepEqual(lost, [], 'the field holds "F52" whenever it was typed');
  });
}

if (wanted('the menu of the top bar opens when it is pressed at once')) {
  test('the menu of the top bar opens when it is pressed at once', async () => {
    const closed = [];
    for (const slow of [1, 4]) {
      for (const fresh of [true, false]) {
        // A short click, a held one, and the keyboard
        for (const how of ['click', 'held click', 'Enter', 'held Space']) {
          const { page, close } = await early(fresh, slow);
          try {
            const at = await middle(page, 'header.bar .menu button');
            if (how === 'click') await page.mouse.click(at.x, at.y);
            if (how === 'held click') await page.mouse.click(at.x, at.y, { delay: 700 });
            if (how === 'Enter' || how === 'held Space') {
              await page.evaluate(() => document.querySelector('header.bar .menu button').focus());
              await page.keyboard.press(how === 'Enter' ? 'Enter' : 'Space', {
                delay: how === 'Enter' ? 0 : 700,
              });
            }
            const opened = await page
              .waitForSelector('.mat-mdc-menu-panel [role="menuitem"]', { timeout: 15000 })
              .catch(() => null);
            if (!opened) closed.push(`${how}, ${slow}x slower, ${fresh ? 'no' : 'a'} cache`);
          } finally {
            await close();
          }
        }
      }
    }
    assert.deepEqual(closed, [], 'the menu is open after each way of pressing its button');
  });
}

if (wanted('the number beside the Attention tab')) {
  test('the number beside the Attention tab is the number of things the page lists', async () => {
    const { page, problems } = await open(browser, '/attention');
    try {
      const tab = await page.$eval('nav a[href$="/attention"]', (a) => a.textContent);
      const beside = Number(/\d+/.exec(tab)?.[0]);
      const says = await page.$eval('mat-tab-nav-panel p[role="status"]', (p) => p.textContent);
      const listed = Number(/^\s*(\d+) things? to do/.exec(says)?.[1]);
      assert.ok(Number.isInteger(listed), 'the page says how many things there are to do');
      assert.equal(beside, listed);
      assert.deepEqual(problems, []);
    } finally {
      await page.close();
    }
  });
}

if (wanted('a pull request that the tracker does not have')) {
  test('a pull request that the tracker does not have is said to be unknown, with the way to GitHub', async () => {
    // Write-ups link every #N to the map, and the tracker knows only the pull requests it read
    const { page, problems } = await open(browser, '/map?at=PR1');
    try {
      await page.waitForSelector('mat-sidenav h2');
      const says = await page.$eval('mat-sidenav', (side) => side.textContent);
      assert.match(says, /#1 is not on the map/);
      const link = await page.$eval('mat-sidenav a[href]', (a) => a.href);
      assert.equal(link, 'https://github.com/tangency-labs/scx/pull/1');
      assert.ok(await page.$('app-map-page .plate canvas'), 'the map itself is drawn');
      // The one failed request is the question for the node; nothing else, and no error thrown
      assert.deepEqual(
        problems.filter(
          (p) => !/404 .*\/api\/graph\/node\?id=PR1|Failed to load resource.*404/.test(p),
        ),
        [],
      );
      assert.deepEqual(await axe(page), []);
      // Closing leaves the map as it was
      await page.evaluate(() => {
        const buttons = [...document.querySelectorAll('mat-sidenav button')];
        buttons.find((b) => b.textContent.trim() === 'Close').click();
      });
      await page.waitForFunction(() => !new URL(location.href).searchParams.has('at'));
    } finally {
      await page.close();
    }
  });
}

/**
 * Clicks the visible button, link or menu item with exactly this text, within `scope`.
 * A text that ends in `…` stands for whatever begins like it.
 */
async function pressText(page, text, scope = 'body') {
  await page.waitForFunction(
    (text, scope) => {
      const root = document.querySelector(scope);
      if (!root) return false;
      const fits = (said) =>
        text.endsWith('…') ? said.startsWith(text.slice(0, -1)) : said === text;
      const hit = [...root.querySelectorAll('button, a, [role="menuitem"], [role="radio"]')].find(
        (el) => fits(el.innerText.trim()) && el.getClientRects().length && !el.disabled,
      );
      if (!hit) return false;
      hit.click();
      return true;
    },
    { timeout: 8000 },
    text,
    scope,
  );
}

/**
 * What a page shows only after somebody did something: a menu, a dialog, a part in edit, an
 * opened row, a form that names what is missing. Nothing here is saved.
 */
const OPENED = [
  {
    name: 'the menu of the top bar',
    path: '/findings',
    act: async (page) => {
      await page.waitForSelector('header.bar .mat-mdc-menu-trigger');
      await page.click('header.bar .mat-mdc-menu-trigger');
      await page.waitForSelector('.mat-mdc-menu-panel [role="menuitem"]');
    },
  },
  {
    name: 'a choice of the findings list',
    path: '/findings',
    act: async (page) => {
      await page.click('app-findings-page mat-select');
      await page.waitForSelector('.mat-mdc-select-panel mat-option');
    },
  },
  {
    name: 'the states a finding can change to',
    path: '/findings/119',
    act: async (page) => {
      await pressText(page, 'Change the state');
      await page.waitForSelector('.mat-mdc-menu-panel [role="menuitem"]');
    },
  },
  {
    name: 'a text of a finding in edit',
    path: '/findings/119',
    act: async (page) => {
      await page.click('section[aria-labelledby="text-cause"] button[data-edit]');
      await page.waitForSelector('section[aria-labelledby="text-cause"] textarea');
    },
  },
  {
    name: 'the form that lands a finding',
    path: '/findings/119',
    act: async (page) => {
      await pressText(page, 'Land with a commit');
      await page.waitForSelector('form[aria-label="Land with a commit"] input');
    },
  },
  {
    name: 'the dialog that dismisses a lead',
    path: '/leads',
    act: async (page) => {
      // The button stands in the opened lead
      await page.waitForSelector('mat-tab-nav-panel table button[aria-expanded="false"]');
      await page.click('mat-tab-nav-panel table button[aria-expanded="false"]');
      await pressText(page, 'Dismiss L-…');
      await page.waitForSelector('mat-dialog-container textarea, mat-dialog-container input');
    },
  },
  {
    name: 'the new-finding form that names what is missing',
    path: '/findings/new',
    act: async (page) => {
      await pressText(page, 'Create the finding');
      await page.waitForSelector('mat-error');
    },
  },
  {
    name: 'an opened lead',
    path: '/leads',
    act: async (page) => {
      await page.waitForSelector('mat-tab-nav-panel table button[aria-expanded="false"]');
      await page.click('mat-tab-nav-panel table button[aria-expanded="false"]');
      await page.waitForSelector('mat-tab-nav-panel table button[aria-expanded="true"]');
      await page.waitForNetworkIdle({ idleTime: 300 });
    },
  },
  {
    name: 'the form for a new relation',
    path: '/relations',
    act: async (page) => {
      await pressText(page, 'Add a relation');
      await page.waitForFunction(() =>
        [...document.querySelectorAll('mat-label')].some((l) => l.textContent.trim() === 'Why'),
      );
    },
  },
];

for (const { name, path, act } of OPENED) {
  for (const dark of [false, true]) {
    const title = `opened: ${name}, ${dark ? 'by night' : 'by day'}`;
    if (!wanted(title)) continue;
    test(title, async () => {
      const { page, problems } = await open(browser, path, { dark });
      try {
        await act(page);
        await new Promise((done) => setTimeout(done, 400));
        assert.deepEqual(await axe(page), [], 'no accessibility rule is broken');
        assert.deepEqual(problems, [], 'no error in the console and no failed request');
      } finally {
        await page.close();
      }
    });
  }
}
