'use strict';
// The writing actions of the app, tried in a browser against the development copy:
//
//   docker compose -f docker-compose.dev.yml run --rm browser node --test write.cjs
//
// It works on records it makes itself (two findings, one lead) and removes the findings at
// the end. The lead stays, dismissed: the tracker has no way to remove a lead. After each
// action the tracker itself is asked whether it took it. Never point this at the live
// tracker: it refuses any address but the development copy inside the compose network.

const assert = require('node:assert/strict');
const test = require('node:test');
const { launch, open } = require('./browser.cjs');

const APP = process.env.APP_URL || 'http://api:8090/app';
const API = new URL(APP).origin;
if (new URL(APP).hostname !== 'api') {
  throw new Error(`The writing trials only run against the development copy, not ${API}`);
}

const stamp = new Date().toISOString().slice(0, 19).replace('T', ' ');
const TITLE = `Trial of the browser check, ${stamp}`;
const BLOCK = 'Set to blocked';

async function api(method, path, body) {
  const answer = await fetch(API + path, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  assert.ok(answer.ok, `${method} ${path} answers ${answer.status}`);
  return answer.status === 204 ? null : answer.json();
}

/** Says what was looked for when a wait runs out, and what the page showed then. */
async function orSay(page, what, wait) {
  try {
    return await wait;
  } catch (error) {
    const shown = await page
      .evaluate(() =>
        (
          document.querySelector(
            'mat-dialog-container, .mat-mdc-menu-panel, .mat-mdc-snack-bar-container',
          ) ?? document.body
        ).innerText.slice(0, 600),
      )
      .catch(() => '');
    throw new Error(`${what}: ${error.message}\nThe page showed: ${shown}`);
  }
}

/** Clicks the visible button, link or menu item with exactly this text, within `scope`. */
async function press(page, text, scope = 'body') {
  await orSay(
    page,
    `No button "${text}" in ${scope}`,
    page.waitForFunction(
      (text, scope) => {
        const root = document.querySelector(scope);
        if (!root) return false;
        const hit = [...root.querySelectorAll('button, a, [role="menuitem"], [role="radio"]')].find(
          (el) => el.innerText.trim() === text && el.getClientRects().length && !el.disabled,
        );
        if (!hit) return false;
        hit.click();
        return true;
      },
      { timeout: 8000 },
      text,
      scope,
    ),
  );
}

/** Types into the field that has this label, within `scope`. */
async function fill(page, label, value, scope = 'body') {
  const field = await orSay(
    page,
    `No field "${label}" in ${scope}`,
    page.waitForFunction(
      (label, scope) => {
        const root = document.querySelector(scope);
        if (!root) return null;
        for (const box of root.querySelectorAll('mat-form-field')) {
          const name = box.querySelector('mat-label')?.textContent.trim();
          const input = box.querySelector('input, textarea');
          if (name === label && input?.getClientRects().length) return input;
        }
        return null;
      },
      { timeout: 8000 },
      label,
      scope,
    ),
  );
  await field.asElement().click({ clickCount: 3 });
  await field.asElement().type(value);
}

async function says(page, text) {
  await orSay(
    page,
    `The page does not say "${text}"`,
    page.waitForFunction((text) => document.body.innerText.includes(text), { timeout: 8000 }, text),
  );
}

let browser;
let first;
let second;
const made = [];

test.before(async () => {
  browser = await launch();
});
test.after(async () => {
  await browser?.close();
  for (const id of made) await api('DELETE', `/api/findings/${id}`).catch(() => null);
});

test('a finding is created with the form', async () => {
  const { page, problems } = await open(browser, '/findings/new');
  try {
    await fill(page, 'Title', TITLE);
    await fill(page, 'Problem', 'Written by the browser check. It can be deleted.');
    await press(page, 'Create the finding');
    await page.waitForFunction(() => /\/findings\/\d+$/.test(location.pathname), { timeout: 8000 });
    first = Number(page.url().split('/').at(-1));
    made.push(first);
    const stored = await api('GET', `/api/findings/${first}`);
    assert.equal(stored.title, TITLE);
    assert.equal(stored.problem, 'Written by the browser check. It can be deleted.');
    assert.equal(stored.status, 'open');
    await says(page, TITLE);
    assert.deepEqual(problems, []);
  } finally {
    await page.close();
  }
});

test('a note is added, a part is edited, and the state is changed with a reason', async () => {
  assert.ok(first, 'the finding of the first test exists');
  const { page, problems } = await open(browser, `/findings/${first}`);
  try {
    await fill(page, 'New note', 'Tried X, measured Y.');
    await press(page, 'Add the note');
    await says(page, 'Tried X, measured Y.');

    // The button reads "Write" and is named "Write Cause" for a screen reader
    await page
      .locator('section[aria-labelledby="text-cause"] button[data-edit]')
      .setTimeout(8000)
      .click();
    await fill(page, 'Cause', 'The check wrote a cause.', 'section[aria-labelledby="text-cause"]');
    await press(page, 'Save changes', 'section[aria-labelledby="text-cause"]');
    await says(page, 'The check wrote a cause.');

    await press(page, 'Change the state');
    await press(page, BLOCK, '.mat-mdc-menu-panel');
    await fill(page, 'Why it is blocked', 'Waits for the check to end.', 'mat-dialog-container');
    await press(page, BLOCK, 'mat-dialog-container');
    await page.waitForFunction(() => !document.querySelector('mat-dialog-container'), {
      timeout: 8000,
    });

    await page.waitForFunction(
      async (url) => (await (await fetch(url)).json()).status === 'blocked',
      { timeout: 8000 },
      `/api/findings/${first}`,
    );
    const stored = await api('GET', `/api/findings/${first}`);
    assert.equal(stored.cause, 'The check wrote a cause.');
    assert.equal(stored.status_reason, 'Waits for the check to end.');
    assert.match(JSON.stringify(stored), /Tried X, measured Y\./);
    assert.deepEqual(problems, []);
  } finally {
    await page.close();
  }
});

test('a relation is added and removed', async () => {
  assert.ok(first, 'the finding of the first test exists');
  second = (await api('POST', '/api/findings', { title: `${TITLE}, the second` })).id;
  made.push(second);
  const { page, problems } = await open(browser, '/relations');
  try {
    await press(page, 'Add a relation');
    const fields = await page.$$(
      'app-relation-form app-jump input, form app-jump input, app-jump input',
    );
    // The search field of the shell comes first in the document; the form has the last two
    const [from, to] = fields.slice(-2);
    for (const [input, id] of [
      [from, first],
      [to, second],
    ]) {
      await input.click();
      await input.type(`F${id}`);
      await page.waitForFunction(
        (id) =>
          [...document.querySelectorAll('mat-option')].some((o) => o.innerText.includes(`F${id}`)),
        { timeout: 8000 },
        id,
      );
      await page.keyboard.press('Enter');
    }
    await fill(page, 'Why', 'The check relates its two findings.');
    await press(page, 'Add the relation');
    await page.waitForFunction(
      async (first, second) =>
        (await (await fetch('/api/relations')).json()).some(
          (r) => [r.from_id, r.to_id].includes(first) && [r.from_id, r.to_id].includes(second),
        ),
      { timeout: 8000 },
      first,
      second,
    );
    const mine = (await api('GET', '/api/relations')).filter(
      (r) => [r.from_id, r.to_id].includes(first) && [r.from_id, r.to_id].includes(second),
    );
    assert.equal(mine.length, 1, 'the tracker has the relation');
    assert.equal(mine[0].reason ?? mine[0].note, 'The check relates its two findings.');

    await says(page, `F${second}`);
    await page.evaluate((id) => {
      const row = [...document.querySelectorAll('tr.mat-mdc-row')].find((r) =>
        r.innerText.includes(`F${id}`),
      );
      [...row.querySelectorAll('button')].find((b) => b.innerText.trim() === 'Remove').click();
    }, second);
    await press(page, 'Remove the relation', 'mat-dialog-container');
    await page.waitForFunction(
      async (id) => !(await (await fetch('/api/relations')).json()).some((r) => r.id === id),
      { timeout: 8000 },
      mine[0].id,
    );
    assert.deepEqual(problems, []);
  } finally {
    await page.close();
  }
});

test('a lead is dismissed with a reason', async () => {
  const lead = await api('POST', '/api/leads', {
    title: `${TITLE}, a lead`,
    summary: 'Written by the browser check.',
    source: 'browser check',
  });
  const { page, problems } = await open(browser, `/leads?q=L-${lead.id}&status=all`);
  try {
    await says(page, `${TITLE}, a lead`);
    await press(page, `Dismiss L-${lead.id}`);
    const box = await page.waitForSelector(
      'mat-dialog-container textarea, mat-dialog-container input',
    );
    await box.type('Only a trial of the browser check.');
    await press(page, `Dismiss L-${lead.id}`, 'mat-dialog-container');
    await page.waitForFunction(
      async (url) => (await (await fetch(url)).json()).some((l) => l.status === 'dismissed'),
      { timeout: 8000 },
      `/api/leads?status=all&q=L-${lead.id}`,
    );
    const stored = (await api('GET', `/api/leads?status=all&q=L-${lead.id}`)).find(
      (l) => l.id === lead.id,
    );
    assert.equal(stored.status, 'dismissed');
    assert.match(JSON.stringify(stored), /Only a trial of the browser check\./);
    assert.deepEqual(problems, []);
  } finally {
    await page.close();
  }
});

test('reading in the markdown files asks first and says plainly when it cannot', async () => {
  // The development copy has no folder of markdown files on purpose, so nothing is read in:
  // this shows the way through the menu, the question and the answer. What a real folder
  // gives is covered by the tests of the importer and of the menu's wording.
  const { page } = await open(browser, '/findings');
  try {
    await page.waitForSelector('header.bar .menu button');
    await page.click('header.bar .menu button');
    await press(page, 'Read in the markdown files', '.mat-mdc-menu-panel');
    await says(page, 'Read in the markdown files?');
    await press(page, 'Read in the files', 'mat-dialog-container');
    await says(page, 'The markdown files were not read in');
    await says(page, 'Directory not found');
    const after = await api('GET', '/api/health');
    assert.equal(typeof after.findings, 'number', 'the tracker still answers');
  } finally {
    await page.close();
  }
});
