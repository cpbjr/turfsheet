/**
 * The printed pin sheet must name the course it belongs to, not a hardcoded one.
 * Run: node src/lib/pinSheetPrintHtml.courseName.test.mjs
 *
 * pinSheetPrintHtml.ts imports through the `@/…` alias, which plain node cannot
 * resolve, so the module is bundled in memory with esbuild (the app's own
 * bundler dependency) and imported from a data: URL. That runs the real
 * buildPinSheetPrintHtml, not a copy of it.
 */

import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';

let passed = 0;
function ok(name) {
  passed += 1;
  console.log(`  ok ${passed} - ${name}`);
}

const here = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.resolve(here, '../..');

const bundled = buildSync({
  entryPoints: [path.join(here, 'pinSheetPrintHtml.ts')],
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  write: false,
  alias: { '@': path.join(appRoot, 'src') },
  logLevel: 'silent',
});

const code = bundled.outputFiles[0].text;
const mod = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
assert.equal(typeof mod.buildPinSheetPrintHtml, 'function', 'the real builder loaded');
ok('buildPinSheetPrintHtml loads from the bundled module');

const baseInput = {
  label: 'Daily pins',
  playDate: '2026-12-23',
  status: 'draft',
  startHole: 1,
  pins: {},
  avoid: { course: [], holes: {} },
  greenIndex: {},
};

const named = mod.buildPinSheetPrintHtml({ ...baseInput, courseName: 'Pinecrest Hills' });
assert.ok(
  named.includes('<title>Daily pins · Pinecrest Hills pin sheet</title>'),
  'the title names the course'
);
ok('the title carries the course name');
assert.ok(named.includes('<h1>Pinecrest Hills</h1>'), 'the h1 names the course');
ok('the h1 carries the course name');
assert.equal(named.includes('BanBury'), false, 'no hardcoded course name in the output');
assert.equal(named.toLowerCase().includes('banbury'), false);
ok('a named sheet contains no BanBury');

// Absent or blank name: a neutral header, never another course's name.
const unnamed = mod.buildPinSheetPrintHtml(baseInput);
assert.ok(unnamed.includes('<h1>Golf Course</h1>'), 'the neutral header');
ok('a sheet with no course name falls back to "Golf Course"');
assert.ok(unnamed.includes('<title>Daily pins · Golf Course pin sheet</title>'));
ok('the neutral title falls back too');
assert.equal(unnamed.includes('BanBury'), false);
ok('an unnamed sheet contains no BanBury');

const blank = mod.buildPinSheetPrintHtml({ ...baseInput, courseName: '   ' });
assert.ok(blank.includes('<h1>Golf Course</h1>'), 'a blank name is not printed');
ok('a whitespace-only course name falls back to "Golf Course"');

// Real names can hold characters that must be escaped, not injected.
const escaped = mod.buildPinSheetPrintHtml({
  ...baseInput,
  courseName: 'Pinecrest <Hills> & Co',
});
assert.ok(escaped.includes('<h1>Pinecrest &lt;Hills&gt; &amp; Co</h1>'), 'escaped h1');
ok('a course name is HTML-escaped in the header');

console.log(`\npinSheetPrintHtml.courseName: ${passed} passed`);
