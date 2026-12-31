'use strict';
// The API on the real data of the development copy (MariaDB; the unit tests use SQLite):
//
//   docker compose -f docker-compose.dev.yml run --rm browser node --test api.cjs
//
// Only reads. It checks what a different database could answer differently: numbers that
// must be whole, orders, comparisons of text, and that counts agree with the lists.

const assert = require('node:assert/strict');
const test = require('node:test');

const API = new URL(process.env.APP_URL || 'http://api:8090/app').origin;

async function get(path) {
  const answer = await fetch(API + path);
  assert.equal(answer.status, 200, `${path} answers`);
  return { body: await answer.json(), total: answer.headers.get('x-total-count') };
}

test('the number of things to do counts a pull request of several findings once', async () => {
  const [{ body: count }, { body: list }] = await Promise.all([
    get('/api/attention/count'),
    get('/api/attention'),
  ]);
  const things = new Set(list.map((row) => `${row.pr_number ?? 'F' + row.finding_id} ${row.what}`));
  assert.equal(count.count, things.size);
  assert.ok(things.size <= list.length);
  assert.ok(
    list.every((row) => typeof row.kind === 'string' && row.kind),
    'each has a kind',
  );
  const kinds = new Set(list.map((row) => row.kind));
  console.log(
    `  ${things.size} things to do in ${list.length} rows, of the kinds: ${[...kinds].sort().join(', ')}`,
  );
  const seen = (await get('/api/attention?include_seen=true')).body;
  assert.ok(seen.length >= list.length);
  assert.ok(
    seen.every((row) => 'seen_at' in row),
    'with the seen ones, each says when it was seen',
  );
});

test('every crate is named with whole numbers', async () => {
  const { body } = await get('/api/stats');
  assert.ok(body.crates_all.length > 20, 'more than the 20 of the short list');
  for (const crate of body.crates_all) {
    assert.ok(
      Number.isInteger(crate.active) && Number.isInteger(crate.total),
      JSON.stringify(crate),
    );
    assert.ok(crate.active <= crate.total);
  }
  const names = body.crates_all.map((c) => c.name);
  assert.deepEqual(names, [...names].sort(), 'sorted by name');
});

test('leads: counted by tag, matched by a whole source, found by number first', async () => {
  const facets = (await get('/api/leads/facets')).body;
  assert.ok(Object.values(facets.by_tag).every(Number.isInteger));
  const [source, count] = Object.entries(facets.by_source).sort((a, b) => a[1] - b[1])[0];
  const exact = await get(`/api/leads?status=all&limit=1&source_is=${encodeURIComponent(source)}`);
  assert.equal(Number(exact.total), count, `source_is=${source} finds what by_source counts`);
  const first = (await get('/api/leads?status=all&q=5&limit=5')).body[0];
  assert.equal(first.id, 5, 'the lead with the number asked for comes first');
});

test('pull requests: sorted, and those never synced', async () => {
  const byTitle = (await get('/api/pulls?sort=title&limit=30')).body.map((p) => p.title);
  // The tracker's rule: lower case, then letter by letter
  const low = byTitle.map((title) => title.toLowerCase());
  assert.deepEqual(low, [...low].sort(), 'by title');
  const usual = (await get('/api/pulls?limit=5')).body.map((p) => p.number);
  assert.deepEqual(
    usual,
    [...usual].sort((a, b) => b - a),
    'without sort: the newest number first, as before',
  );
  const never = await get('/api/pulls?state=unsynced&limit=200');
  assert.ok(never.body.every((p) => !p.synced_at));
  console.log(`  ${never.total} pull requests were never synced`);
});

test('a relation says when, a finding says how fresh its files are and which ranks were given', async () => {
  const relation = (await get('/api/relations')).body[0];
  assert.match(relation.created_at, /^\d{4}-\d\d-\d\dT/);
  const finding = (await get('/api/findings/119')).body;
  for (const file of finding.files) {
    assert.ok(['fresh', 'changed', 'unknown'].includes(file.freshness), file.freshness);
    assert.equal(file.changed, file.freshness === 'changed');
  }
  assert.deepEqual(Object.keys(finding.rank_given).sort(), [
    'confidence',
    'conflict_risk',
    'effort',
    'impact',
    'maintainer_signal',
  ]);
});

test('the home address and the addresses of the old pages lead into the web app', async () => {
  const plain = (path, headers) => fetch(API + path, { redirect: 'manual', headers });
  for (const [path, to] of [
    ['/', '/app/'],
    ['/finding/119', '/app/findings/119'],
    ['/old', '/app/'],
    ['/new', '/app/'],
  ]) {
    // A browser that still has the cookie of the old pages is led the same way
    for (const headers of [undefined, { cookie: 'ui=old' }]) {
      const answer = await plain(path, headers);
      assert.equal(answer.status, 307, path);
      assert.equal(answer.headers.get('location'), to, path);
      assert.equal(answer.headers.get('set-cookie'), null, `${path} sets no cookie`);
    }
  }
  assert.equal((await plain('/static/index.html')).status, 404, 'the old pages are gone');
  assert.equal((await plain('/app/')).status, 200, 'the web app answers');
  assert.equal((await plain('/docs')).status, 200, 'the API documentation is where it was');
});

test('the files of the web app are kept by the browser as long as they may be', async () => {
  const plain = (path, headers) => fetch(API + path, { redirect: 'manual', headers });
  const start = await plain('/app/');
  assert.equal(start.status, 200);
  assert.equal(
    start.headers.get('cache-control'),
    'no-cache',
    'the start page is asked for each time',
  );
  const page = await start.text();
  const main = page.match(/main-[A-Za-z0-9_-]+\.js/)?.[0];
  const styles = page.match(/styles-[A-Za-z0-9_-]+\.css/)?.[0];
  assert.ok(main && styles, 'the start page names its script and its styles');

  // The start file is named before its content is final, so it is asked for again; it names the
  // lazy chunks, which are kept for good like the styles.
  const script = await plain(`/app/${main}`);
  assert.equal(script.headers.get('cache-control'), 'no-cache', main);
  const chunks = [...new Set((await script.text()).match(/chunk-[A-Za-z0-9_-]{8}\.js/g) ?? [])];
  assert.ok(chunks.length > 5, `the start file names its chunks (${chunks.length})`);
  const kept = 'public, max-age=31536000, immutable';
  assert.equal((await plain(`/app/${styles}`)).headers.get('cache-control'), kept, styles);
  const asked = await Promise.all(chunks.map((name) => plain(`/app/${name}`)));
  const notKept = chunks.filter((_, i) => asked[i].headers.get('cache-control') !== kept);
  // A hash of small letters alone looks like a word and is asked for again: about 1 in 750
  assert.ok(notKept.length <= 1, `chunks that are not kept for good: ${notKept.join(', ')}`);
  assert.ok(
    asked.every((answer) => answer.status === 200),
    'every chunk the start file names exists',
  );

  // What the browser has is not sent again
  for (const path of ['/app/', `/app/${main}`, '/app/findings/13']) {
    const first = await plain(path);
    await first.arrayBuffer();
    const again = await plain(path, { 'if-none-match': first.headers.get('etag') });
    assert.equal(again.status, 304, path);
    assert.equal((await again.arrayBuffer()).byteLength, 0, `${path}: no body`);
    assert.equal(again.headers.get('etag'), first.headers.get('etag'), path);
    assert.equal(again.headers.get('cache-control'), 'no-cache', path);
    assert.equal((await plain(path, { 'if-none-match': '"another"' })).status, 200, path);
  }
});

test('the tracker says which code it runs', async () => {
  const { body } = await get('/api/health');
  assert.ok('revision' in body, 'the answer has the field');
  // The development copy runs mounted source and names none; an image names its commit
  const wanted = process.env.REVISION;
  if (wanted) assert.equal(body.revision, wanted);
  else
    assert.ok(
      body.revision === null || /^[0-9a-f]{7,40}$/.test(body.revision),
      String(body.revision),
    );
});

test('a way between two nodes has a cost, also through crates, and comes quickly', async () => {
  const way = (await get('/api/graph/path?from=F13&to=F52')).body;
  assert.equal(way.found, true);
  assert.equal(way.length, way.edges.length);
  assert.ok(way.cost >= way.length, 'no edge costs less than 1');
  const started = Date.now();
  const wide = (await get('/api/graph/path?from=F13&to=F52&through=finding,file,pr,lead,crate'))
    .body;
  const took = Date.now() - started;
  assert.equal(wide.found, true);
  assert.ok(wide.cost <= way.cost, 'more kinds of node allowed can only make it cheaper');
  console.log(
    `  F13 to F52: ${way.length} steps at cost ${way.cost}; through crates ${wide.length} steps at cost ${wide.cost}, in ${took} ms`,
  );
  assert.ok(took < 3000, `the way through crates took ${took} ms`);
});
