/**
 * Provenance must never ride on the form's write payload.
 * Run: node src/lib/pesticideApplication.provenance.test.mjs
 *
 * updatePesticideApplication reuses toEventRow for an edit. If that mapper
 * carried entry_source and friends, editing a Tom record in the form would
 * overwrite its source with 'form' and wipe the confirmation. The six fields
 * are written once, by Tom, and are not part of the form's vocabulary.
 *
 * Imports the real module, not a copy.
 */

import assert from 'node:assert/strict';
import { toEventRow } from './pesticideApplication.ts';

const PROVENANCE_FIELDS = [
  'entry_source',
  'source_media_path',
  'source_transcript',
  'confirmed_by_staff_id',
  'confirmed_at',
  'confirmed_via',
];

const draft = {
  application_date: '2026-12-19',
  application_time: '7:30 AM',
  area_applied: 'Greens 1-18',
  area_size: '2.1',
  method: 'spray',
  operator_id: '1',
  applicator_license: 'AB-123',
  recommended_by: '',
  equipment_used: 'Toro',
  temperature: '48',
  wind_speed: '3',
  wind_direction: 'NW',
  humidity: '70',
  weather_conditions: 'Clear',
  worker_protection_exchange: false,
  worker_protection_requirements: '',
  wps_contact_name: '',
  wps_contact_date: '',
  wps_contact_time: '',
  supervisor_name: '',
  supervisor_license: '',
  notes: '',
};

const row = toEventRow(draft);

for (const field of PROVENANCE_FIELDS) {
  assert.equal(
    Object.prototype.hasOwnProperty.call(row, field),
    false,
    `toEventRow must not emit ${field}`
  );
}

// Even when a caller passes provenance in, the mapper drops it: the shape of
// the input object must not decide what an edit writes.
const leaky = { ...draft, entry_source: 'form', confirmed_by_staff_id: 1 };

for (const field of PROVENANCE_FIELDS) {
  assert.equal(
    Object.prototype.hasOwnProperty.call(toEventRow(leaky), field),
    false,
    `toEventRow must not emit ${field} from a leaky draft`
  );
}

// The fields the form does own still map, so this test cannot pass by the
// mapper returning nothing.
assert.equal(row.application_date, '2026-12-19');
assert.equal(row.operator_id, 1);
assert.equal(row.worker_protection_exchange, false);

console.log('provenance tests passed');
