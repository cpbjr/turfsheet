/**
 * REI is required on new product lines (plan decision D, option 1).
 * Run: node src/lib/pesticideApplication.reiRequired.test.mjs
 *
 * Unlike the sibling pesticideApplication.test.mjs, this file imports the real
 * module instead of a copy, so a regression in the mapper fails this suite.
 */

import assert from 'node:assert/strict';
import { toProductRow, maxReiHours } from './pesticideApplication.ts';

const base = {
  key: 'k1',
  product_name: 'Heritage',
  epa_registration_number: '',
  active_ingredient: '',
  manufacturer: '',
  epa_lot_number: '',
  application_rate: '2 oz/1000sqft',
  rate_unit: 'oz/1000sqft',
  total_amount_used: '',
  amount_per_tank: '',
  rei_hours: '',
  target_pest: '',
  method: '',
};

// A line with no id is a new line: a new record, or a new line on any record.
for (const blank of ['', '   ', null, undefined]) {
  assert.throws(
    () => toProductRow({ ...base, rei_hours: blank }, 3),
    /line 3/i,
    `new line with REI ${JSON.stringify(blank)} is refused, and the message names the line`
  );
}

// A line carrying an id already exists in the database: it keeps its blank REI.
const existing = toProductRow({ ...base, id: 'line-1' }, 1);
assert.equal(existing.rei_hours, null, 'an existing blank line re-saves untouched');

// Zero is explicit and legal. A real number is unchanged.
assert.equal(toProductRow({ ...base, rei_hours: '0' }, 1).rei_hours, 0, '0 is an explicit zero');
assert.equal(toProductRow({ ...base, rei_hours: '24' }, 1).rei_hours, 24, 'a real REI parses');
assert.equal(toProductRow({ ...base, id: 'line-1', rei_hours: '0' }, 1).rei_hours, 0);

// Downstream, 0 still means the label sets no restriction, and the clock stays off.
assert.equal(maxReiHours([{ rei_hours: 0 }]), 0, 'zero stays a real REI, not the absence of one');

console.log('reiRequired tests passed');
