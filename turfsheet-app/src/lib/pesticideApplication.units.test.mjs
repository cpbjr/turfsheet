/**
 * The event row strips units at the write boundary.
 * Run: node src/lib/pesticideApplication.units.test.mjs
 *
 * Imports the real module, not a copy. The detail panel and the printed log
 * append "°F", " mph" and "%" themselves, so a value that arrives carrying a
 * unit prints twice on a legal record.
 */

import assert from 'node:assert/strict';
import { toEventRow } from './pesticideApplication.ts';

const base = {
  application_date: '2026-12-21',
  application_time: '06:45',
  area_applied: 'Greens 3',
  area_size: '1.0 acres',
  method: 'Foliar spray',
  operator_id: '4',
  weather_conditions: 'Clear',
};

// A person typing units into the free-text fields.
const typed = toEventRow({ ...base, temperature: '62 F', wind_speed: '4 mph', humidity: '58%' });
assert.equal(typed.temperature, '62', 'the temperature stores as a number');
assert.equal(typed.wind_speed, '4', 'the wind speed stores as a number');
assert.equal(typed.humidity, '58', 'the humidity stores as a number');

// The weather autofill already sends bare numbers and must pass through.
const filled = toEventRow({ ...base, temperature: '35', wind_speed: '21', humidity: '34' });
assert.equal(filled.temperature, '35');
assert.equal(filled.wind_speed, '21');
assert.equal(filled.humidity, '34');

// Nothing recorded stays NULL, not an empty string and not a bare unit.
const blank = toEventRow({ ...base, temperature: '', wind_speed: undefined, humidity: '   ' });
assert.equal(blank.temperature, null);
assert.equal(blank.wind_speed, null);
assert.equal(blank.humidity, null);

// The wind direction is a compass point, not a measurement.
const direction = toEventRow({ ...base, wind_direction: 'NW' });
assert.equal(direction.wind_direction, 'NW', 'a compass point keeps its text');

console.log('pesticideApplication units tests passed');
