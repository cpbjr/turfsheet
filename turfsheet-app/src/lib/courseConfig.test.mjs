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
import { parseCourseConfig } from './courseConfig.ts';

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

console.log(`\ncourseConfig: ${passed} passed`);
