/**
 * Provenance wording (plan: Old Tom visible in TurfSheet, app change table).
 * Run: node src/lib/entrySource.test.mjs
 *
 * Imports the real module, not a copy. A copy can stay green while describing
 * behaviour the app does not have, which is the trap pesticideApplication.test.mjs
 * already fell into.
 */

import assert from 'node:assert/strict';
import { entrySourceLabel, confirmationLine } from './entrySource.ts';

// ---------------------------------------------------------------- labels
assert.equal(entrySourceLabel('form'), 'Typed');
assert.equal(entrySourceLabel('tom_photo'), 'Old Tom, from a photo');
assert.equal(entrySourceLabel('tom_voice'), 'Old Tom, from a voice note');
assert.equal(entrySourceLabel('tom_text'), 'Old Tom, from a text');
assert.equal(entrySourceLabel('email'), 'Emailed');

// A record from before source tracking says so, and so does a missing value.
assert.equal(entrySourceLabel(null), 'Before source tracking.');
assert.equal(entrySourceLabel(undefined), 'Before source tracking.');

// A value the app does not know is not silently called legacy.
assert.equal(entrySourceLabel('tom_web'), 'Unknown source');
assert.equal(entrySourceLabel(''), 'Unknown source');

// ---------------------------------------------------------------- confirmation
const staffById = new Map([[1, { name: 'Casey' }]]);

const confirmedAt = '2026-12-19T07:42:00-07:00';
// The app shows audit instants on the course's own clock, so this is a literal.
const expectedTime = 'Dec 19, 7:42 AM';

const tomRecord = {
  entry_source: 'tom_photo',
  confirmed_by_staff_id: 1,
  confirmed_at: confirmedAt,
  confirmed_via: 'telegram',
};

assert.equal(
  confirmationLine(tomRecord, staffById),
  `Confirmed by Casey in Telegram, ${expectedTime}`,
  'a full confirmation names the person, the channel and the time'
);

// Staff id no longer on the list: keep the fact, drop the name. Never invent one.
assert.equal(
  confirmationLine({ ...tomRecord, confirmed_by_staff_id: 99 }, staffById),
  `Confirmed in Telegram, ${expectedTime}`,
  'a confirmation whose staff row is gone still shows the time'
);

assert.equal(
  confirmationLine({ ...tomRecord, confirmed_by_staff_id: null }, staffById),
  `Confirmed in Telegram, ${expectedTime}`,
  'no staff id at all is not a crash'
);

// The list may hand back an id as a string, as Staff.id does today.
assert.equal(
  confirmationLine({ ...tomRecord, confirmed_by_staff_id: 1 }, new Map([['1', { name: 'Casey' }]])),
  `Confirmed by Casey in Telegram, ${expectedTime}`,
  'a string-keyed staff map still finds the name'
);

// A blank name is no name.
assert.equal(
  confirmationLine(tomRecord, new Map([[1, { name: '   ' }]])),
  `Confirmed in Telegram, ${expectedTime}`,
  'a blank staff name is not printed'
);

// No channel recorded: do not claim Telegram.
assert.equal(
  confirmationLine({ ...tomRecord, confirmed_via: null }, staffById),
  `Confirmed by Casey, ${expectedTime}`,
  'a missing channel is not called Telegram'
);

// No confirmation time: there is no line to show.
assert.equal(confirmationLine({ ...tomRecord, confirmed_at: null }, staffById), null);
assert.equal(confirmationLine({ ...tomRecord, confirmed_at: undefined }, staffById), null);

// An unparseable timestamp must not print "Invalid Date".
assert.equal(confirmationLine({ ...tomRecord, confirmed_at: 'not a date' }, staffById), null);

// A typed record has nothing to confirm.
assert.equal(confirmationLine({ entry_source: 'form' }, staffById), null);
assert.equal(confirmationLine(null, staffById), null, 'no record is not a crash');
assert.equal(confirmationLine(undefined, undefined), null, 'no staff list is not a crash');

console.log('entrySource tests passed');
