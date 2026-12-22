// Browsers keep old copies of code files. index.html names each file with a fingerprint of its content,
// so a changed file is always fetched again and old and new code never mix.
// After changing a .js file or app.css: node tests/versions.test.mjs --write
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const root = new URL('../', import.meta.url), page = new URL('index.html', root), html = readFileSync(page, 'utf8');
const found = html.match(/<script type="importmap">(.*?)<\/script>/s), imports = { three: './vendor/three.module.js' };
const fingerprint = name => name + '?v=' + createHash('sha256').update(readFileSync(new URL(name, root))).digest('hex').slice(0, 8);
const style = html.match(/<link rel="stylesheet" href="(\.\/app\.css[^"]*)">/)[1];
for (const [, name] of html.matchAll(/^import .* from '(\.\/[\w-]+\.js)';/gm))
  imports[name] = fingerprint(name);
if (process.argv.includes('--write')) writeFileSync(page, html.replace(found[1], () => JSON.stringify({ imports })).replace(style, fingerprint('./app.css')));
else test('index.html asks for the current version of every code file', () => {
  assert.ok(Object.keys(imports).length > 8);
  assert.deepEqual(JSON.parse(found[1]).imports, imports, 'Run: node tests/versions.test.mjs --write');
  assert.equal(style, fingerprint('./app.css'), 'Run: node tests/versions.test.mjs --write');
});
