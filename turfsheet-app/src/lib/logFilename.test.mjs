/**
 * Contract tests for the export filename slug and the compliance footer.
 * Run: node src/lib/logFilename.test.mjs
 *
 * These two strings are printed on a regulator document, so they are tested
 * away from jsPDF (pesticideLogExport.ts imports jsPDF and cannot load under
 * node). pesticideLogExport re-exports both from here, so there is one copy.
 */

import assert from 'node:assert/strict';
import {
  slugifyCourseName,
  buildPesticideLogFilename,
  complianceFooter,
  DEFAULT_RETENTION_YEARS,
} from './logFilename.ts';

let passed = 0;
function ok(name) {
  passed += 1;
  console.log(`  ok ${passed} - ${name}`);
}

// --- slug -----------------------------------------------------------------

assert.equal(slugifyCourseName('Pinecrest Hills Golf Club'), 'pinecrest-hills-golf-club');
ok('a course name slugs to lower-case hyphen-separated words');
assert.equal(slugifyCourseName('  Pinecrest   Hills  '), 'pinecrest-hills');
ok('runs of spaces collapse to one hyphen');
assert.equal(slugifyCourseName('St. Andrews #2 (Old)'), 'st-andrews-2-old');
ok('punctuation is dropped, not turned into hyphens');
assert.equal(slugifyCourseName(''), 'course');
assert.equal(slugifyCourseName(null), 'course');
assert.equal(slugifyCourseName(undefined), 'course');
ok('an empty name becomes course');
assert.equal(slugifyCourseName('!!!'), 'course');
ok('a name with no letters or digits becomes course');

// --- filename -------------------------------------------------------------

const named = buildPesticideLogFilename(
  'Pinecrest Hills Golf Club',
  '2026-01-01',
  '2026-01-31'
);
assert.ok(
  named.startsWith('pinecrest-hills-golf-club-pesticide-log_'),
  `got ${named}`
);
ok('a named course starts the filename with its slug');
assert.equal(named, 'pinecrest-hills-golf-club-pesticide-log_2026-01-01_to_2026-01-31.pdf');
ok('the existing date shapes are kept (range)');
assert.equal(
  buildPesticideLogFilename('Pinecrest Hills Golf Club', '2026-01-01'),
  'pinecrest-hills-golf-club-pesticide-log_from_2026-01-01.pdf'
);
ok('the from-only shape is kept');
assert.equal(
  buildPesticideLogFilename('Pinecrest Hills Golf Club', undefined, '2026-01-31', 'csv'),
  'pinecrest-hills-golf-club-pesticide-log_to_2026-01-31.csv'
);
ok('the to-only shape is kept, and the extension is honoured');
assert.match(
  buildPesticideLogFilename('Pinecrest Hills Golf Club'),
  /^pinecrest-hills-golf-club-pesticide-log_\d{4}-\d{2}-\d{2}\.pdf$/
);
ok('with no dates the filename carries today in the old shape');
assert.ok(buildPesticideLogFilename('').startsWith('course-pesticide-log_'));
ok('an empty course name gives course-pesticide-log_');
assert.ok(!buildPesticideLogFilename('Pinecrest Hills Golf Club').includes('Banbury'));
assert.ok(!named.includes('Banbury'));
ok('no filename mentions Banbury');

// --- footer ---------------------------------------------------------------

const three = complianceFooter(3);
const five = complianceFooter(5);
assert.ok(three.includes('Retain minimum 3 years'), three);
ok('complianceFooter(3) says Retain minimum 3 years');
assert.ok(five.includes('Retain minimum 5 years'), five);
ok('complianceFooter(5) says Retain minimum 5 years');
assert.ok(!three.includes('2 years'));
assert.ok(!five.includes('2 years'));
ok('neither footer mentions the old hard-coded 2 years');
assert.ok(three.includes('IDAPA 02.03.03.101'), 'keeps the citation');
assert.ok(three.includes('Idaho Code § 22-3421'), 'keeps the authority');
ok('the citation and authority stay on the footer');
assert.equal(complianceFooter(1), 'Records maintained per IDAPA 02.03.03.101 (authority: Idaho Code § 22-3421) | Retain minimum 1 year');
ok('the singular year is used for 1');
assert.equal(DEFAULT_RETENTION_YEARS, 3);
ok('the fallback when the setting is missing is 3 years');

console.log(`\nlogFilename: ${passed} passed`);
