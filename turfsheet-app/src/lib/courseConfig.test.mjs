/**
 * Contract tests for the runtime course config parser.
 * Run: node src/lib/courseConfig.test.mjs
 *
 * The app loads course-config.json at run time (one build, one config file per
 * deploy), so a bad file must fail loudly with a message that names the file.
 * Imports the real courseConfig.ts (node 22 strips the types). The module is
 * import-free by design, so it loads without a browser or Vite.
 */

import assert from 'node:assert/strict';
import { parseCourseConfig, pageAllowed, KNOWN_PAGE_IDS } from './courseConfig.ts';

let passed = 0;
function ok(name) {
  passed += 1;
  console.log(`  ok ${passed} - ${name}`);
}

const GOOD = {
  supabaseUrl: 'https://pinecrest-hills.supabase.co',
  supabasePublishableKey: 'sb_publishable_example_key',
};

function throwsNamingFile(label, input) {
  assert.throws(
    () => parseCourseConfig(input),
    (err) => {
      assert.ok(err instanceof Error, 'throws an Error');
      assert.match(err.message, /course-config\.json/, 'message names the file');
      return true;
    },
    label
  );
  ok(`${label} throws and names course-config.json`);
}

// --- accepted input -------------------------------------------------------

const parsed = parseCourseConfig(GOOD);
assert.equal(parsed.supabaseUrl, GOOD.supabaseUrl);
assert.equal(parsed.supabasePublishableKey, GOOD.supabasePublishableKey);
ok('a valid file parses and keeps both values');

const withExtras = parseCourseConfig({ ...GOOD, somethingElse: 42 });
assert.deepEqual(Object.keys(withExtras).sort(), ['supabasePublishableKey', 'supabaseUrl']);
ok('extra fields are ignored, not copied');

// --- refused input --------------------------------------------------------

throwsNamingFile('missing file content (null)', null);
throwsNamingFile('missing file content (undefined)', undefined);
throwsNamingFile('empty object', {});
throwsNamingFile('a url without http(s)', { ...GOOD, supabaseUrl: 'pinecrest.supabase.co' });
throwsNamingFile('a url that is not a string', { ...GOOD, supabaseUrl: 7 });
throwsNamingFile('an empty key', { ...GOOD, supabasePublishableKey: '' });
throwsNamingFile('a key that is only spaces', { ...GOOD, supabasePublishableKey: '   ' });
throwsNamingFile('a non-object', 'https://pinecrest-hills.supabase.co');
throwsNamingFile('an array', [GOOD]);

// The message has to say what is wrong, not just which file.
assert.throws(
  () => parseCourseConfig({ ...GOOD, supabaseUrl: 'ftp://pinecrest' }),
  /supabaseUrl/
);
ok('a bad url names the field supabaseUrl');
assert.throws(
  () => parseCourseConfig({ supabaseUrl: GOOD.supabaseUrl }),
  /supabasePublishableKey/
);
ok('a missing key names the field supabasePublishableKey');

// --- page allowlist -------------------------------------------------------

// Absent: today's full nav, and no `pages` key in the parsed shape.
const noPages = parseCourseConfig(GOOD);
assert.equal('pages' in noPages, false);
ok('pages absent leaves no pages key (full nav)');
assert.equal(pageAllowed(undefined, 'maps'), true);
ok('pageAllowed(undefined, id) allows every page');

// Empty array means full nav too, and still no key in the result.
const emptyPages = parseCourseConfig({ ...GOOD, pages: [] });
assert.equal('pages' in emptyPages, false);
ok('an empty pages array leaves no pages key (full nav)');
assert.equal(pageAllowed([], 'maps'), true);
ok('pageAllowed([], id) allows every page');

// A good list is kept in the order given.
const listed = parseCourseConfig({ ...GOOD, pages: ['staff', 'pesticide'] });
assert.deepEqual(listed.pages, ['staff', 'pesticide']);
assert.deepEqual(Object.keys(listed).sort(), [
  'pages',
  'supabasePublishableKey',
  'supabaseUrl',
]);
ok('a good pages list parses, kept in order, with nothing extra');
assert.equal(pageAllowed(listed.pages, 'staff'), true);
assert.equal(pageAllowed(listed.pages, 'pesticide'), true);
assert.equal(pageAllowed(listed.pages, 'maps'), false);
ok('pageAllowed narrows to the listed ids');

// Every nav id the app knows is accepted.
assert.equal(KNOWN_PAGE_IDS.includes('settings'), true);
assert.equal(KNOWN_PAGE_IDS.includes('docs'), true);
ok('KNOWN_PAGE_IDS carries the nav ids the sidebar uses');

// Refused shapes name the file, and the bad id where there is one.
assert.throws(
  () => parseCourseConfig({ ...GOOD, pages: ['staff', 'foo'] }),
  (err) => {
    assert.ok(err instanceof Error, 'throws an Error');
    assert.match(err.message, /course-config\.json/, 'message names the file');
    assert.match(err.message, /foo/, 'message names the bad id');
    return true;
  }
);
ok('an unknown page id throws naming course-config.json and the bad id');

assert.throws(
  () => parseCourseConfig({ ...GOOD, pages: 'staff' }),
  (err) => {
    assert.ok(err instanceof Error, 'throws an Error');
    assert.match(err.message, /course-config\.json/, 'message names the file');
    assert.match(err.message, /pages/, 'message names pages');
    return true;
  }
);
ok('a non-array pages value throws naming course-config.json and pages');

throwsNamingFile('a pages entry that is an empty string', { ...GOOD, pages: [''] });
throwsNamingFile('a pages entry that is not a string', { ...GOOD, pages: [42] });

console.log(`\ncourseConfig: ${passed} passed`);
