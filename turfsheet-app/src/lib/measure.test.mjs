/**
 * Unit stripping on stored measurements.
 * Run: node src/lib/measure.test.mjs
 *
 * The demo seed stored "62 F", "4 mph" and "58%". The record detail appended
 * its own unit and printed "62 F°F", "4 mph mph" and "58%%".
 */

import assert from 'node:assert/strict';
import { measureText, measureWithUnit } from './measure.ts';

// Seeded values that already carry a unit.
assert.equal(measureText('62 F'), '62');
assert.equal(measureText('4 mph'), '4');
assert.equal(measureText('58%'), '58');
assert.equal(measureText('62°F'), '62');
assert.equal(measureText('12 C'), '12');
assert.equal(measureText('9 km/h'), '9');

// The form's own bare numbers are untouched.
assert.equal(measureText('62'), '62');
assert.equal(measureText(62), '62');
assert.equal(measureText('0'), '0');
assert.equal(measureText('-4'), '-4');
assert.equal(measureText('0.5'), '0.5');

// Nothing to print is not a crash and not a stray unit.
assert.equal(measureText(''), '');
assert.equal(measureText('   '), '');
assert.equal(measureText(null), '');
assert.equal(measureText(undefined), '');

// A rate is not a measurement: it keeps its unit.
assert.equal(measureText('0.25 fl oz'), '0.25 fl oz');
assert.equal(measureText('1.1 acres'), '1.1 acres');

// The detail panel's own call.
assert.equal(measureWithUnit('62 F', '°F'), '62°F');
assert.equal(measureWithUnit('4 mph', ' mph'), '4 mph');
assert.equal(measureWithUnit('58%', '%'), '58%');
assert.equal(measureWithUnit('', '°F'), null, 'no reading is not a bare unit');
assert.equal(measureWithUnit(null, '%'), null);

console.log('measure tests passed');
