/**
 * Weather unit conversion, against the live API's own units.
 * Run: node src/lib/weatherUnits.test.mjs
 *
 * Open-Meteo answered `wind_speed_10m: 33.5` with `wind_speed_10m: "km/h"` on
 * 2026-12-21. The header printed that figure as "34 mph" while the real wind
 * was 20.8 mph. These are the numbers from that response.
 */

import assert from 'node:assert/strict';
import { celsiusToFahrenheit, kmhToMph, whole } from './weatherUnits.ts';

// 33.5 km/h is 20.8 mph, not 34.
assert.equal(whole(kmhToMph(33.5)), 21, 'the km/h reading converts to mph');
assert.notEqual(whole(kmhToMph(33.5)), 34, 'the raw km/h reading is never printed as mph');

// 1.6 C is 34.9 F.
assert.equal(whole(celsiusToFahrenheit(1.6)), 35);

// A calm morning stays calm: 8 km/h is 5 mph, the difference that decides
// whether the label wind limit is met.
assert.equal(whole(kmhToMph(0)), 0);
assert.equal(whole(kmhToMph(8)), 5);
assert.equal(whole(kmhToMph(16.1)), 10);

// Below freezing is a real reading in a Boise winter.
assert.equal(whole(celsiusToFahrenheit(-3.5)), 26);
assert.equal(whole(celsiusToFahrenheit(0)), 32);

console.log('weatherUnits tests passed');
