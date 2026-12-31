'use strict';
// What the first load is made of: reads the stats file of a build made with --stats-json.
//
//   docker compose -f docker-compose.dev.yml run --rm --no-deps web sh -c \
//     "node_modules/.bin/ng build --stats-json >/dev/null && node e2e/bundle.cjs"
//
// Prints, for the chunk that every page loads first, the packages and folders that fill it.

const fs = require('node:fs');
const path = require('node:path');

const file =
  process.argv[2] || path.join(__dirname, '..', '..', 'static', 'app', 'browser-stats.json');
const stats = JSON.parse(fs.readFileSync(file, 'utf8'));

function group(input) {
  const parts = input.split('node_modules/');
  if (parts.length > 1) {
    const inside = parts.at(-1).split('/');
    const name = inside[0].startsWith('@') ? `${inside[0]}/${inside[1]}` : inside[0];
    // Material and the CDK by component, the rest by package
    const sub = /^@angular\/(material|cdk)$/.test(name) ? inside.at(-1).replace(/\.mjs$/, '') : '';
    return sub ? `${name} ${sub}` : name;
  }
  return input
    .replace(/^src\/app\//, 'app/')
    .split('/')
    .slice(0, 3)
    .join('/');
}

const outputs = Object.entries(stats.outputs).filter(([name]) => name.endsWith('.js'));
const main = outputs.find(([name]) => /(^|\/)main-/.test(name));
if (!main) throw new Error('No main chunk in the stats file');

// Everything that main imports without waiting belongs to the first load
const first = new Set();
(function follow(name) {
  if (first.has(name)) return;
  first.add(name);
  for (const dep of stats.outputs[name].imports ?? []) {
    if (dep.kind === 'import-statement' && stats.outputs[dep.path]) follow(dep.path);
  }
})(main[0]);

const sizes = new Map();
let total = 0;
for (const name of first) {
  for (const [input, { bytesInOutput }] of Object.entries(stats.outputs[name].inputs ?? {})) {
    const key = group(input);
    sizes.set(key, (sizes.get(key) ?? 0) + bytesInOutput);
    total += bytesInOutput;
  }
}
console.log(`First load: ${(total / 1000).toFixed(0)} kB in ${first.size} file(s)`);
for (const [key, bytes] of [...sizes]
  .sort((a, b) => b[1] - a[1])
  .slice(0, Number(process.env.TOP || 40))) {
  console.log(`${(bytes / 1000).toFixed(1).padStart(8)} kB  ${key}`);
}
