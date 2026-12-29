/**
 * Contract tests for the Settings form: validation and row mapping.
 * Run: node src/lib/courseSettings.test.mjs
 *
 * These are the rules the page holds before it calls save, and the mapping
 * between the database row and the form. Pure: no browser, no Supabase.
 */

import assert from 'node:assert/strict';
import {
  validateCourseSettings,
  courseSettingsToForm,
  formToCourseSettingsUpdate,
  courseSettingsErrorMessage,
  duplicateLoginEmailMessage,
} from './courseSettings.ts';

let passed = 0;
function ok(name) {
  passed += 1;
  console.log(`  ok ${passed} - ${name}`);
}

/** A form that passes every rule; tests override one field at a time. */
function form(overrides = {}) {
  return {
    course_name: 'Pinecrest Hills Golf Club',
    street_address: '4820 Pinecrest Ridge Road',
    city: 'Twin Falls',
    state: 'ID',
    postal_code: '83301',
    legal_description: 'NW 1/4 of Section 14, T10S R17E',
    latitude: '42.5832',
    longitude: '-114.4701',
    timezone: 'America/Boise',
    retention_years: '3',
    hole_count: '18',
    water_rate_gal_per_acre: '40',
    eod_nudge_time: '16:00',
    equipment_defaults: { default_sprayer: 'Toro Multi Pro 5800', default_nozzle: 'XR TeeJet' },
    ...overrides,
  };
}

const has = (messages, needle) => messages.some((m) => m.includes(needle));

// --- the good form --------------------------------------------------------

assert.deepEqual(validateCourseSettings(form()), []);
ok('a good form returns no messages');

// --- retention years ------------------------------------------------------

assert.ok(has(validateCourseSettings(form({ retention_years: '1' })), 'at least 2'));
ok('retention_years 1 is refused');
assert.deepEqual(validateCourseSettings(form({ retention_years: '2' })), []);
ok('retention_years 2 is accepted');
assert.ok(validateCourseSettings(form({ retention_years: '2.5' })).length > 0);
ok('retention_years 2.5 is refused');
assert.ok(validateCourseSettings(form({ retention_years: 'abc' })).length > 0);
ok("retention_years 'abc' is refused");
assert.ok(validateCourseSettings(form({ retention_years: '' })).length > 0);
ok('a blank retention_years is refused');

// The state minimum raises the floor above 2.
assert.ok(
  has(validateCourseSettings(form({ retention_years: '3' }), { stateMinRetention: 5 }), 'at least 5')
);
ok('the state minimum is enforced when it is higher');
assert.deepEqual(validateCourseSettings(form({ retention_years: '5' }), { stateMinRetention: 5 }), []);
ok('a value at the state minimum is accepted');

// --- coordinates ----------------------------------------------------------

assert.ok(validateCourseSettings(form({ latitude: '91' })).length > 0);
ok('latitude 91 is refused');
assert.ok(validateCourseSettings(form({ latitude: '-91' })).length > 0);
ok('latitude -91 is refused');
assert.ok(validateCourseSettings(form({ longitude: '181' })).length > 0);
ok('longitude 181 is refused');
assert.ok(validateCourseSettings(form({ latitude: '42.5', longitude: '' })).length > 0);
ok('a latitude without a longitude is refused');
assert.ok(validateCourseSettings(form({ latitude: '', longitude: '-114.4' })).length > 0);
ok('a longitude without a latitude is refused');
assert.deepEqual(validateCourseSettings(form({ latitude: '', longitude: '' })), []);
ok('both coordinates blank is allowed');
assert.ok(validateCourseSettings(form({ latitude: 'abc', longitude: '-114.4' })).length > 0);
ok('a non-numeric latitude is refused');

// --- hole count and water rate --------------------------------------------

assert.deepEqual(validateCourseSettings(form({ hole_count: '9' })), []);
assert.deepEqual(validateCourseSettings(form({ hole_count: '27' })), []);
ok('hole_count 9, 18 and 27 are accepted');
assert.ok(has(validateCourseSettings(form({ hole_count: '10' })), 'Hole count must be 9, 18 or 27'));
ok('hole_count 10 is refused');
assert.ok(has(validateCourseSettings(form({ hole_count: '' })), 'Hole count'));
ok('a blank hole_count is refused');
assert.ok(has(validateCourseSettings(form({ hole_count: '18.5' })), 'Hole count'));
ok('a fractional hole_count is refused');
assert.deepEqual(validateCourseSettings(form({ water_rate_gal_per_acre: '40' })), []);
assert.deepEqual(validateCourseSettings(form({ water_rate_gal_per_acre: '12.5' })), []);
ok('water rate 40 and 12.5 are accepted');
assert.ok(has(validateCourseSettings(form({ water_rate_gal_per_acre: '0' })), 'Water rate'));
ok('water rate 0 is refused');
assert.ok(has(validateCourseSettings(form({ water_rate_gal_per_acre: '-5' })), 'Water rate'));
ok('a negative water rate is refused');
assert.ok(has(validateCourseSettings(form({ water_rate_gal_per_acre: '' })), 'Water rate'));
ok('a blank water rate is refused');
assert.ok(has(validateCourseSettings(form({ water_rate_gal_per_acre: 'lots' })), 'Water rate'));
ok('a non-numeric water rate is refused');
assert.ok(has(validateCourseSettings(form({ water_rate_gal_per_acre: '0.001' })), 'Water rate'));
ok('a water rate below one cent is refused');
assert.ok(has(validateCourseSettings(form({ water_rate_gal_per_acre: '10000' })), 'Water rate'));
ok('a water rate above 9999.99 is refused');

// --- name, time, timezone -------------------------------------------------

assert.ok(validateCourseSettings(form({ course_name: '' })).length > 0);
ok('an empty course name is refused');
assert.ok(validateCourseSettings(form({ course_name: '   ' })).length > 0);
ok('a whitespace-only course name is refused');
assert.ok(validateCourseSettings(form({ eod_nudge_time: '4pm' })).length > 0);
ok('a nudge time that is not HH:MM is refused');
assert.deepEqual(validateCourseSettings(form({ eod_nudge_time: '06:30' })), []);
ok('a HH:MM nudge time is accepted');
assert.ok(validateCourseSettings(form({ timezone: '' })).length > 0);
ok('an empty timezone is refused');

// --- row mapping ----------------------------------------------------------

const row = {
  id: 1,
  course_name: 'Pinecrest Hills Golf Club',
  street_address: '4820 Pinecrest Ridge Road',
  city: 'Twin Falls',
  state: 'ID',
  postal_code: '83301',
  legal_description: 'NW 1/4 of Section 14',
  latitude: 42.5832,
  longitude: -114.4701,
  timezone: 'America/Boise',
  retention_years: 3,
  eod_nudge_time: '16:00:00',
  equipment_defaults: { default_sprayer: 'Toro' },
  created_at: '2026-12-19T00:00:00Z',
  updated_at: '2026-12-19T00:00:00Z',
};
const mapped = courseSettingsToForm(row);
assert.equal(mapped.course_name, 'Pinecrest Hills Golf Club');
assert.equal(mapped.latitude, '42.5832');
assert.equal(mapped.retention_years, '3');
assert.equal(mapped.hole_count, '18');
assert.equal(mapped.water_rate_gal_per_acre, '40');
assert.equal(mapped.eod_nudge_time, '16:00');
assert.deepEqual(mapped.equipment_defaults, { default_sprayer: 'Toro' });
ok('a database row maps into the form (time trimmed to HH:MM, numbers as text)');

const emptyForm = courseSettingsToForm(null);
assert.equal(emptyForm.course_name, '');
assert.equal(emptyForm.retention_years, '3');
assert.equal(emptyForm.hole_count, '18');
assert.equal(emptyForm.water_rate_gal_per_acre, '40');
assert.equal(emptyForm.timezone, 'America/Boise');
ok('a missing row maps to the defaults');

const update = formToCourseSettingsUpdate(form({ latitude: '', longitude: '', retention_years: '2' }));
assert.equal(update.latitude, null);
assert.equal(update.longitude, null);
assert.equal(update.retention_years, 2);
assert.equal(update.hole_count, 18);
assert.equal(update.water_rate_gal_per_acre, 40);
assert.equal(update.eod_nudge_time, '16:00');
assert.equal(update.course_name, 'Pinecrest Hills Golf Club');
ok('the form maps to an update: blank coordinates are null, numbers are numbers');

// --- plain messages for a failed save -------------------------------------

assert.match(courseSettingsErrorMessage({ code: '23514', message: 'violates check' }), /retention/i);
ok('a check violation maps to a plain retention message');
assert.match(
  courseSettingsErrorMessage({ code: '23514', message: 'new row for relation "course_settings" violates check constraint "course_settings_hole_count_check"' }),
  /Hole count must be 9, 18 or 27/i
);
ok('a hole_count check violation names the hole count rule');
assert.match(
  courseSettingsErrorMessage({ code: '23514', message: 'violates check constraint "course_settings_water_rate_check"' }),
  /Water rate/i
);
ok('a water rate check violation names the water rate rule');
assert.match(
  courseSettingsErrorMessage({ code: '23503', message: 'violates foreign key' }),
  /state/i
);
ok('a foreign key violation maps to a plain state message');
assert.match(courseSettingsErrorMessage({ message: 'network down' }), /network down/);
ok('an unknown error keeps its own text');
assert.match(courseSettingsErrorMessage(null), /could not be saved/i);
ok('a missing error still gives a plain sentence');

// Card 1d, D10: course settings are writable by Administrator and Superintendent
// only. The database refuses an applicator's write, and the page must say why
// rather than showing the row level security text or a PostgREST rows error.
const rlsError = courseSettingsErrorMessage({
  code: '42501',
  message: 'new row violates row-level security policy for table "course_settings"',
});
assert.match(rlsError, /Administrator or Superintendent/i);
assert.match(rlsError, /Nothing was saved/i);
ok('a row level security refusal names the two roles that may change course settings');

const rowsError = courseSettingsErrorMessage({
  code: 'PGRST116',
  message: 'JSON object requested, multiple (or no) rows returned',
});
assert.match(rowsError, /Administrator or Superintendent/i);
assert.match(rowsError, /Nothing was saved/i);
ok('an update filtered to zero rows reads as the same role refusal');

const permissionError = courseSettingsErrorMessage({ message: 'permission denied for table course_settings' });
assert.match(permissionError, /Administrator or Superintendent/i);
ok('a plain permission denial reads as the role refusal too');

assert.equal(duplicateLoginEmailMessage('Marisol Vega'), 'That login email is already used by Marisol Vega.');
ok('the duplicate login email message names the other staff member');

console.log(`\ncourseSettings: ${passed} passed`);
