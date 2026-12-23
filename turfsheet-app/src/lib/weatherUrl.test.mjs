/**
 * Contract tests for the Open-Meteo URL builder.
 * Run: node src/lib/weatherUrl.test.mjs
 *
 * The coordinates and the timezone come from the course settings now, not from
 * a constant in weather.ts. A course with no coordinates must produce no URL,
 * so the widget can say so instead of guessing a location.
 */

import assert from 'node:assert/strict';
import { buildWeatherUrl, weatherUrlForCourse } from './weatherUrl.ts';

let passed = 0;
function ok(name) {
  passed += 1;
  console.log(`  ok ${passed} - ${name}`);
}

const url = buildWeatherUrl(42.5832, -114.4701, 'America/Boise');

assert.ok(url.startsWith('https://api.open-meteo.com/v1/forecast?'));
ok('the URL points at the Open-Meteo forecast endpoint');
assert.ok(url.includes('latitude=42.5832'), 'carries the latitude');
ok('the URL carries the latitude given');
assert.ok(url.includes('longitude=-114.4701'), 'carries the longitude');
ok('the URL carries the longitude given');
assert.ok(url.includes('timezone=America%2FBoise'), 'encodes the timezone');
ok('the URL URL-encodes the timezone');

// The field lists are the ones the app has always asked for; a field silently
// dropped here would quietly blank a column on the spray form.
assert.ok(
  url.includes(
    'current=temperature_2m,relative_humidity_2m,wind_speed_10m,wind_direction_10m,weather_code,precipitation_probability'
  ),
  'keeps the current= field list'
);
ok('the URL keeps the same current= field list as before');
assert.ok(
  url.includes('daily=sunrise,sunset,precipitation_probability_max'),
  'keeps the daily= field list'
);
ok('the URL keeps the same daily= field list as before');

// A different course must get different coordinates, not a baked-in pair.
const other = buildWeatherUrl(43.1, -115.2, 'America/Denver');
assert.ok(other.includes('latitude=43.1') && other.includes('longitude=-115.2'));
assert.ok(other.includes('timezone=America%2FDenver'));
ok('a second course produces its own coordinates and timezone');

// --- no coordinates means no request -------------------------------------

assert.equal(buildWeatherUrl(null, null, 'America/Boise'), null);
ok('an empty latitude and longitude return null');
assert.equal(buildWeatherUrl(undefined, undefined, undefined), null);
ok('missing values return null');
assert.equal(buildWeatherUrl(42.5, null, 'America/Boise'), null);
ok('a latitude without a longitude returns null');
assert.equal(buildWeatherUrl(Number.NaN, -114.4, 'America/Boise'), null);
ok('a non-numeric latitude returns null');
assert.equal(weatherUrlForCourse({ latitude: null, longitude: null, timezone: 'America/Boise' }), null);
ok('weatherUrlForCourse returns null for a course with no coordinates');
assert.ok(
  weatherUrlForCourse({ latitude: 42.5832, longitude: -114.4701, timezone: 'America/Boise' }).includes(
    'latitude=42.5832'
  )
);
ok('weatherUrlForCourse builds the URL from a course row');
assert.equal(weatherUrlForCourse(null), null);
ok('weatherUrlForCourse returns null with no course settings at all');

// A course with coordinates but no timezone falls back to a real zone rather
// than emitting "timezone=undefined".
const noZone = buildWeatherUrl(42.5832, -114.4701, '');
assert.ok(noZone.includes('timezone=America%2FBoise'));
ok('an empty timezone falls back to America/Boise');

console.log(`\nweatherUrl: ${passed} passed`);
