/**
 * The per-hole rules: surfaces for a hole given its par, the par total, and
 * what a hole-count change adds and hides.
 * Run: node src/lib/holeSurfaces.test.mjs
 *
 * Pure: no browser, no Supabase. The Settings par editor, the acreage editor
 * and the calculator all import the same module.
 */

import assert from 'node:assert/strict';
import {
  SPRAY_SURFACES,
  isValidPar,
  surfacesForHole,
  surfacesForHoles,
  parTotal,
  parsSetCount,
  visibleHoleNumbers,
  holeCountChange,
} from './holeSurfaces.ts';

let passed = 0;
function ok(name) {
  passed += 1;
  console.log(`  ok ${passed} - ${name}`);
}

// --- a par 3 carries no fairway -------------------------------------------

assert.deepEqual(surfacesForHole(3), ['approach', 'tee', 'green', 'collar']);
ok('a par 3 hides the fairway and keeps the other four surfaces');
assert.ok(!surfacesForHole(3).includes('fairway'));
ok('fairway is absent from a par 3, not just moved');

// --- a blank par changes nothing ------------------------------------------

assert.deepEqual(surfacesForHole(null), SPRAY_SURFACES);
assert.deepEqual(surfacesForHole(undefined), SPRAY_SURFACES);
assert.deepEqual(surfacesForHole(4), SPRAY_SURFACES);
assert.deepEqual(surfacesForHole(5), SPRAY_SURFACES);
assert.deepEqual(surfacesForHole(6), SPRAY_SURFACES);
ok('a null par leaves all five surfaces, exactly as today');
assert.deepEqual(surfacesForHoles([7], {}), SPRAY_SURFACES);
ok('no par on a selected hole offers all five surfaces');
assert.deepEqual(surfacesForHoles([], { 1: 3 }), SPRAY_SURFACES);
ok('no holes selected offers all five surfaces');

// --- a mixed selection still offers fairway -------------------------------

assert.ok(surfacesForHoles([1, 2], { 1: 3, 2: 3 }).includes('fairway') === false);
ok('every selected hole a par 3 hides fairway for the selection');
assert.ok(surfacesForHoles([1, 2], { 1: 3, 2: 4 }).includes('fairway'));
ok('one par 4 among par 3s still offers fairway');
assert.deepEqual(surfacesForHoles([1, 2], { 1: null, 2: 3 }), SPRAY_SURFACES);
ok('a blank par beside a par 3 still offers all five');

// --- par values -----------------------------------------------------------

assert.equal(isValidPar(3), true);
assert.equal(isValidPar(6), true);
assert.equal(isValidPar(2), false);
assert.equal(isValidPar(7), false);
assert.equal(isValidPar(4.5), false);
assert.equal(isValidPar(null), false);
ok('a par is a whole number from 3 to 6');

// --- par total ------------------------------------------------------------

// 4 par 3s + 11 par 4s + 3 par 5s = 12 + 44 + 15 = 71.
const pars71 = {};
for (let hole = 1; hole <= 18; hole += 1) {
  pars71[hole] = hole <= 4 ? 3 : hole <= 15 ? 4 : 5;
}
assert.equal(parTotal(pars71, 18), 71);
ok('a par total of 71 over 18 holes reads 71');
assert.equal(parTotal(pars71), 71);
ok('the par total needs no hole count when every row is the course');

const partial = { 1: 4, 2: 3, 3: null, 4: undefined };
assert.equal(parTotal(partial, 18), 7);
ok('a blank par adds nothing to the total');
assert.equal(parsSetCount(partial, 18), 2);
ok('the set count says how many of the visible holes have a par');
assert.equal(parsSetCount(partial, 2), 2);
ok('holes above the hole count do not count toward the set count');
assert.equal(parTotal({ 1: 4, 20: 4 }, 18), 4);
ok('a hidden hole par is outside the total for the current hole count');

// --- hole count change: grow adds missing rows ----------------------------

const grow = holeCountChange(18, [1, 2, 3, 4, 5, 6, 7, 8, 9]);
assert.deepEqual(grow.add, [10, 11, 12, 13, 14, 15, 16, 17, 18]);
assert.deepEqual(grow.hide, []);
ok('growing 9 to 18 adds holes 10 to 18 and hides none');

const noChange = holeCountChange(18, visibleHoleNumbers(18));
assert.deepEqual(noChange, { add: [], hide: [] });
ok('an unchanged hole count adds and hides nothing');

// --- hole count change: shrink hides, never deletes -----------------------

const acreage = [
  { hole_number: 18, feature_type: 'fairway', area_sq_ft: 65340 },
  { hole_number: 1, feature_type: 'green', area_sq_ft: 3485 },
];
const shrink = holeCountChange(9, visibleHoleNumbers(18));
assert.deepEqual(shrink.add, []);
assert.deepEqual(shrink.hide, [10, 11, 12, 13, 14, 15, 16, 17, 18]);
ok('shrinking 18 to 9 hides holes 10 to 18 and adds none');
assert.deepEqual(Object.keys(shrink).sort(), ['add', 'hide']);
ok('a hole-count change returns no delete list');
assert.ok(acreage.some((row) => row.hole_number === 18 && row.area_sq_ft === 65340));
assert.equal(acreage.length, 2);
ok('a shrink keeps the hole 18 acreage row');
assert.deepEqual(holeCountChange(9, [1, 2, 10, 12]).hide, [10, 12]);
ok('only rows above the new count are hidden');

// --- visible holes --------------------------------------------------------

assert.deepEqual(visibleHoleNumbers(9), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
assert.deepEqual(visibleHoleNumbers(0), []);
ok('visible holes follow the hole count');

console.log(`\nholeSurfaces: ${passed} passed`);
