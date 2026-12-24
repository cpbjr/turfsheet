/**
 * Pure contract tests for the event/product-line helpers.
 * Run: node src/lib/pesticideApplication.test.mjs
 *
 * The helpers below predate the node test runner in this project, so their
 * implementations are duplicated here. The leftover-destination helpers added
 * 2026-12-23 import the real module instead: node 22 strips the types and
 * src/lib/pesticideApplication.ts loads as written, so the form and the test
 * share one rule rather than two copies of it.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  toEventRow,
  isKeepDestination,
  isExplicitKeepDestination,
  leftoverGallons,
  appendLeftoverNote,
  buildLeftoverDraft,
  defaultLeftoverDestination,
} from './pesticideApplication.ts';

function trimOrNull(value) {
  const trimmed = String(value ?? '').trim();
  return trimmed === '' ? null : trimmed;
}

function intOrNull(value) {
  const trimmed = String(value ?? '').trim();
  if (trimmed === '') return null;
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isFinite(parsed) ? parsed : null;
}

function toProductRow(line, lineNumber, applicationId) {
  const reiHours = intOrNull(line.rei_hours);
  if (!line.id && reiHours === null) {
    throw new Error(
      `Product line ${lineNumber} is missing the REI. Enter 0 when the label sets no restriction.`
    );
  }
  const row = {
    line_number: lineNumber,
    product_name: String(line.product_name ?? '').trim(),
    epa_registration_number: trimOrNull(line.epa_registration_number),
    active_ingredient: trimOrNull(line.active_ingredient),
    manufacturer: trimOrNull(line.manufacturer),
    epa_lot_number: trimOrNull(line.epa_lot_number),
    application_rate: String(line.application_rate ?? '').trim(),
    rate_unit: trimOrNull(line.rate_unit),
    total_amount_used: trimOrNull(line.total_amount_used),
    amount_per_tank: trimOrNull(line.amount_per_tank),
    rei_hours: reiHours,
    target_pest: trimOrNull(line.target_pest),
    method: trimOrNull(line.method),
  };
  if (applicationId) row.application_id = applicationId;
  return row;
}

function productSummary(products) {
  if (!products || products.length === 0) return '—';
  const [first, ...rest] = products;
  const name = String(first?.product_name ?? '').trim() || 'Unnamed product';
  return rest.length === 0 ? name : `${name} +${rest.length} more`;
}

function resolveMethod(event, product) {
  const override = String(product?.method ?? '').trim();
  if (override !== '') return override;
  const eventMethod = String(event?.method ?? '').trim();
  return eventMethod === '' ? undefined : eventMethod;
}

function maxReiHours(products) {
  const hours = (products ?? [])
    .map((p) => p?.rei_hours)
    .filter((h) => typeof h === 'number' && Number.isFinite(h));
  return hours.length === 0 ? undefined : Math.max(...hours);
}

function flattenEventsToLogLines(events) {
  const lines = [];
  for (const event of events ?? []) {
    const products = [...(event.products ?? [])].sort(
      (a, b) => (a.line_number ?? 0) - (b.line_number ?? 0)
    );
    if (products.length === 0) {
      lines.push({ event });
      continue;
    }
    for (const product of products) lines.push({ event, product });
  }
  return lines;
}

function reconcileMethods(lines, currentEventMethod = '') {
  const distinct = [
    ...new Set((lines ?? []).map((l) => String(l.method ?? '').trim()).filter((m) => m !== '')),
  ];

  if (distinct.length <= 1) {
    const eventMethod = distinct[0] ?? String(currentEventMethod ?? '').trim();
    return {
      eventMethod,
      lines: (lines ?? []).map((l) => (l.method === '' ? l : { ...l, method: '' })),
    };
  }

  const eventMethod = String(currentEventMethod ?? '').trim() || distinct[0];
  return {
    eventMethod,
    lines: (lines ?? []).map((l) => {
      const method = String(l.method ?? '').trim();
      const next = method === eventMethod ? '' : method;
      return next === l.method ? l : { ...l, method: next };
    }),
  };
}

// ---------------------------------------------------------------- toProductRow

const row = toProductRow(
  {
    key: 'k1',
    product_name: '  Glyphosate ',
    epa_registration_number: '',
    active_ingredient: 'Glyphosate 41%',
    manufacturer: '',
    epa_lot_number: '',
    application_rate: ' 1.5 ',
    rate_unit: 'gal/acre',
    total_amount_used: '',
    amount_per_tank: '',
    rei_hours: '12',
    target_pest: 'Vegetation / aquatic edge weeds',
    method: '',
  },
  2,
  'app-1'
);
assert.equal(row.product_name, 'Glyphosate', 'product_name is trimmed');
assert.equal(row.application_rate, '1.5', 'application_rate is trimmed');
assert.equal(row.rei_hours, 12, 'rei_hours parses to an integer');
assert.equal(row.epa_registration_number, null, 'blank text becomes NULL, not ""');
assert.equal(row.method, null, 'blank method inherits the event (stored NULL)');
assert.equal(row.line_number, 2);
assert.equal(row.application_id, 'app-1');

assert.equal(
  'application_id' in toProductRow({ product_name: 'X', application_rate: '1', rei_hours: '0' }, 1),
  false,
  'application_id omitted when not yet known'
);
// A new line (no id) cannot carry a blank or unparseable REI.
assert.throws(
  () => toProductRow({ product_name: 'X', application_rate: '1' }, 1),
  /line 1/i,
  'a new line with no REI is refused'
);
assert.throws(
  () => toProductRow({ product_name: 'X', application_rate: '1', rei_hours: 'n/a' }, 1),
  /line 1/i,
  'a new line with an unparseable REI is refused'
);
// A line that already exists keeps its silence and re-saves untouched.
assert.equal(
  toProductRow({ product_name: 'X', application_rate: '1', id: 'p1', rei_hours: 'n/a' }, 1)
    .rei_hours,
  null,
  'an existing line maps an empty or unparseable REI to NULL rather than throwing'
);

// -------------------------------------------------------------- productSummary

assert.equal(productSummary([]), '—');
assert.equal(productSummary([{ product_name: 'Heritage' }]), 'Heritage');
assert.equal(
  productSummary([
    { product_name: 'Heritage' },
    { product_name: 'Rely III' },
    { product_name: 'Multi-K GG' },
    { product_name: 'Rapture' },
    { product_name: '46-0-0' },
  ]),
  'Heritage +4 more'
);

// --------------------------------------------------------------- resolveMethod

assert.equal(resolveMethod({ method: 'spray' }, { method: 'granular' }), 'granular', 'override wins');
assert.equal(resolveMethod({ method: 'spray' }, { method: '' }), 'spray', 'blank inherits');
assert.equal(resolveMethod({ method: 'spray' }, undefined), 'spray', 'no product inherits');
assert.equal(resolveMethod({ method: '' }, { method: '' }), undefined, 'neither set');

// ---------------------------------------------------------------- maxReiHours

assert.equal(
  maxReiHours([{ rei_hours: 12 }, { rei_hours: 48 }, { rei_hours: 4 }]),
  48,
  'REI for the site is the longest in the mix'
);
assert.equal(maxReiHours([{ rei_hours: undefined }, { rei_hours: 0 }]), 0, 'zero is a real REI');
assert.equal(maxReiHours([]), undefined);
assert.equal(maxReiHours([{ rei_hours: undefined }]), undefined);

// ------------------------------------------------------- flattenEventsToLogLines

const mix = {
  id: 'e1',
  area_applied: 'Creeks + Pond 18',
  products: [
    { id: 'p2', line_number: 2, product_name: '2,4-D Amine' },
    { id: 'p1', line_number: 1, product_name: 'Glyphosate' },
  ],
};
const childless = { id: 'e2', area_applied: 'Greens', products: [] };

const flat = flattenEventsToLogLines([mix, childless]);
assert.equal(flat.length, 3, 'one row per product line, plus one for the childless event');
assert.deepEqual(
  flat.slice(0, 2).map((l) => l.product.product_name),
  ['Glyphosate', '2,4-D Amine'],
  'lines are ordered by line_number, not array order'
);
assert.equal(flat[2].event.id, 'e2');
assert.equal(flat[2].product, undefined, 'a childless event still emits a row');
assert.deepEqual(flattenEventsToLogLines([]), []);

// ------------------------------------------------------------ reconcileMethods

const agree = reconcileMethods(
  [
    { key: 'a', method: 'spray' },
    { key: 'b', method: 'spray' },
  ],
  ''
);
assert.equal(agree.eventMethod, 'spray', 'agreeing lines lift their method to the event');
assert.deepEqual(agree.lines.map((l) => l.method), ['', ''], 'and clear their overrides');

const disagree = reconcileMethods(
  [
    { key: 'a', method: 'spray' },
    { key: 'b', method: 'granular' },
  ],
  'spray'
);
assert.equal(disagree.eventMethod, 'spray');
assert.deepEqual(
  disagree.lines.map((l) => l.method),
  ['', 'granular'],
  'only the line that differs from the event keeps an override'
);

const noneSet = reconcileMethods([{ key: 'a', method: '' }], 'spot_treatment');
assert.equal(noneSet.eventMethod, 'spot_treatment', 'existing event method survives blank lines');

const disagreeNoEvent = reconcileMethods(
  [
    { key: 'a', method: 'granular' },
    { key: 'b', method: 'spray' },
  ],
  ''
);
assert.equal(disagreeNoEvent.eventMethod, 'granular', 'first distinct method seeds an empty event');
assert.deepEqual(disagreeNoEvent.lines.map((l) => l.method), ['', 'spray']);

// ---------------------------------------------------------------------------
// IDAPA 02.03.03.101 compliance helpers
// Duplicated from pesticideApplication.ts / pesticideLogExport.ts per the
// convention noted at the top of this file.
// ---------------------------------------------------------------------------

function isWithinRetention(applicationDate, now = new Date()) {
  if (!applicationDate) return true;
  const applied = new Date(`${applicationDate}T00:00:00`);
  if (Number.isNaN(applied.getTime())) return true;
  const cutoff = new Date(now);
  cutoff.setFullYear(cutoff.getFullYear() - 2);
  return applied > cutoff;
}

const NOW = new Date('2026-08-12T12:00:00');

assert.equal(isWithinRetention('2026-08-01', NOW), true, 'recent record is protected');
assert.equal(isWithinRetention('2025-01-15', NOW), true, 'record 19 months old is protected');
assert.equal(
  isWithinRetention('2024-08-13', NOW),
  true,
  'one day inside the 2-year boundary is protected'
);
assert.equal(
  isWithinRetention('2024-08-11', NOW),
  false,
  'past the 2-year window, deletion is permitted'
);
assert.equal(isWithinRetention('2020-03-01', NOW), false, 'clearly expired record is deletable');
// Fail safe: an unparseable or missing date must not open a deletion path.
assert.equal(isWithinRetention(undefined, NOW), true, 'undated record is treated as protected');
assert.equal(isWithinRetention('not-a-date', NOW), true, 'garbage date is treated as protected');

function formatWpsContact(event) {
  const { wps_contact_name, wps_contact_date, wps_contact_time } = event;
  if (wps_contact_name || wps_contact_date || wps_contact_time) {
    const when = [wps_contact_date, wps_contact_time].filter(Boolean).join(' ');
    return [wps_contact_name, when].filter(Boolean).join(' — ');
  }
  return event.worker_protection_exchange ? '✓ (no contact recorded)' : '✗';
}

assert.equal(
  formatWpsContact({
    worker_protection_exchange: true,
    wps_contact_name: 'Darryl',
    wps_contact_date: '2026-08-12',
    wps_contact_time: '06:30',
  }),
  'Darryl — 2026-08-12 06:30',
  '101.01(o) prints contact name plus date and time'
);
// Records predating the new columns must not read as "no exchange occurred".
assert.equal(
  formatWpsContact({ worker_protection_exchange: true }),
  '✓ (no contact recorded)',
  'legacy row keeps its affirmative boolean and is marked incomplete'
);
assert.equal(
  formatWpsContact({ worker_protection_exchange: false }),
  '✗',
  'no exchange still prints as absent'
);
assert.equal(
  formatWpsContact({ worker_protection_exchange: false, wps_contact_name: 'Darryl' }),
  'Darryl',
  'partial contact data still prints what was recorded'
);

function formatCourseLocation(course) {
  if (!course) return '';
  const street = [course.street_address, course.city, course.state, course.postal_code]
    .map((p) => (p ?? '').trim())
    .filter(Boolean)
    .join(', ');
  if (street) return street;
  if (course.legal_description?.trim()) return course.legal_description.trim();
  if (course.latitude != null && course.longitude != null) {
    return `${course.latitude}, ${course.longitude}`;
  }
  return '';
}

assert.equal(
  formatCourseLocation({ street_address: '1 Fairway Dr', city: 'Eagle', state: 'ID', postal_code: '83616' }),
  '1 Fairway Dr, Eagle, ID, 83616',
  '101.01(c) street address form'
);
assert.equal(
  formatCourseLocation({ legal_description: 'T4N R1E Sec 12' }),
  'T4N R1E Sec 12',
  'falls back to the general legal description'
);
assert.equal(
  formatCourseLocation({ latitude: 43.6951, longitude: -116.3539 }),
  '43.6951, -116.3539',
  'falls back to latitude/longitude'
);
// Must be empty, not a stray comma — the header omits the line entirely when unset.
assert.equal(formatCourseLocation({}), '', 'unset location yields no header line');
assert.equal(formatCourseLocation(null), '', 'null course yields no header line');

// ---------------------------------------------------------------------------
// Leftover destination (2026-12-23). Leftover mix that is sprayed on the rough
// or the range gets its own record, and that record must not subtract stock a
// second time. These cases run against the real module.
// ---------------------------------------------------------------------------

const PARENT_EVENT = {
  application_date: '2026-12-23',
  application_time: '06:30',
  area_applied: 'Fairways 1-3',
  area_size: '3 acres, 300 gal mixed, 250 gal sprayed',
  method: 'Foliar Spray',
  operator_id: '7',
  applicator_license: 'ID-12345',
  recommended_by: '2',
  equipment_used: 'Toro 1',
  temperature: '62',
  wind_speed: '4',
  wind_direction: 'N',
  humidity: '55',
  weather_conditions: 'Clear',
  worker_protection_exchange: false,
  worker_protection_requirements: '',
  wps_contact_name: '',
  wps_contact_date: '2026-12-23',
  wps_contact_time: '06:30',
  supervisor_name: 'Supervisor',
  supervisor_license: 'ID-999',
  notes: 'Morning spray',
  holes: [1, 2, 3],
  surfaces: ['fairway'],
  acres: '3',
  gallons_mixed: '300',
  gallons_sprayed: '250',
  tank_count: '1',
};

function parentDraft() {
  return {
    event: { ...PARENT_EVENT, holes: [1, 2, 3], surfaces: ['fairway'] },
    lines: [
      {
        key: 'parent-line-1',
        product_name: 'Multi-K GG',
        epa_registration_number: '12345-6',
        active_ingredient: 'Potassium nitrate',
        manufacturer: 'Simplot',
        epa_lot_number: 'LOT-1',
        application_rate: '100',
        rate_unit: 'lbs',
        total_amount_used: '100.00 lbs',
        amount_per_tank: '100 lbs',
        rei_hours: '12',
        target_pest: 'Poa annua',
        method: '',
        product_id: 5,
        total_used: '100',
        total_used_unit: 'lbs',
      },
    ],
  };
}

// 1. Payload flag. This is the app-side half of the database rule: a record
//    with stock_excluded = true makes no stock move when it is saved.
assert.equal(
  toEventRow({ ...PARENT_EVENT }).stock_excluded,
  false,
  'a draft with no stock_excluded writes false, never undefined'
);
assert.equal(
  toEventRow({ ...PARENT_EVENT, stock_excluded: true }).stock_excluded,
  true,
  'a stock-excluded draft writes true'
);

// 4 (prelude). One rule for the leftover figure: the form and the test agree.
assert.equal(leftoverGallons({ gallons_mixed: '300', gallons_sprayed: '250' }), 50);
assert.equal(leftoverGallons({ gallons_mixed: '300.5', gallons_sprayed: '250.1' }), 50.4);
assert.equal(leftoverGallons({ gallons_mixed: '300', gallons_sprayed: '300' }), 0, 'nothing left over');
assert.equal(leftoverGallons({ gallons_mixed: '250', gallons_sprayed: '300' }), -50, 'sprayed above mixed');
assert.equal(leftoverGallons({ gallons_mixed: '300', gallons_sprayed: '' }), null, 'one box blank');
assert.equal(leftoverGallons({ gallons_mixed: '', gallons_sprayed: '100' }), null, 'one box blank');
assert.equal(leftoverGallons({ gallons_mixed: 'abc', gallons_sprayed: '100' }), null, 'unreadable box');
assert.equal(leftoverGallons({}), null, 'no boxes filled');

// 2. The second record: its own row, its own note, lines scaled to the leftover.
{
  const parent = parentDraft();
  const before = structuredClone(parent);
  const draft = buildLeftoverDraft(parent, 'rough', 50);

  assert.ok(draft, 'leftover to the rough makes a second draft');
  assert.equal(draft.event.stock_excluded, true, 'the leftover row makes no stock move');
  assert.deepEqual(draft.event.holes, [], 'the leftover row names an area, not holes');
  assert.deepEqual(draft.event.surfaces, [], 'no surfaces on the leftover row');
  assert.equal(draft.event.area_applied, 'rough');
  assert.equal(draft.event.acres, '');
  assert.equal(draft.event.area_size, '');
  assert.equal(draft.event.tank_count, '');
  assert.equal(draft.event.gallons_mixed, '50');
  assert.equal(draft.event.gallons_sprayed, '50');
  assert.match(draft.event.notes, /50/, 'the note names the gallons');
  assert.match(draft.event.notes, /rough/, 'the note names the destination');
  assert.notEqual(draft.event.notes, parent.event.notes, 'its own note, not the parent note');

  // The record's identity facts stay the parent's.
  for (const field of [
    'application_date',
    'application_time',
    'operator_id',
    'applicator_license',
    'method',
    'equipment_used',
    'temperature',
    'wind_speed',
    'wind_direction',
    'humidity',
    'weather_conditions',
    'worker_protection_exchange',
    'worker_protection_requirements',
    'wps_contact_name',
    'wps_contact_date',
    'wps_contact_time',
    'recommended_by',
    'supervisor_name',
    'supervisor_license',
  ]) {
    assert.deepEqual(draft.event[field], parent.event[field], `${field} stays the parent's`);
  }

  assert.equal(draft.lines.length, 1, 'one line per parent line');
  const line = draft.lines[0];
  assert.equal(line.id, undefined, 'a new line, never an edit of the parent line');
  assert.notEqual(line.key, parent.lines[0].key, 'the line carries a fresh key');
  assert.ok(typeof line.key === 'string' && line.key.length > 0, 'the key is a real string');
  assert.equal(line.total_used, '16.67', '100 lbs scaled by 50/300');
  assert.equal(line.total_used_unit, 'lbs', 'the unit is unchanged');
  assert.equal(line.total_amount_used, '16.67 lbs', 'written the way recomputeTotals writes it');
  assert.equal(line.application_rate, '100');
  assert.equal(line.rate_unit, 'lbs');
  assert.equal(line.rei_hours, '12');
  assert.equal(line.target_pest, 'Poa annua');
  assert.equal(line.product_id, 5);
  assert.equal(line.amount_per_tank, '100 lbs');

  assert.deepEqual(parent, before, 'the parent draft is never mutated');
}

// 2b. The write payload the page actually sends: the leftover draft through
//     toEventRow, which is what goes to the database.
{
  const second = buildLeftoverDraft(parentDraft(), 'rough', 50);
  const row = toEventRow(second.event);
  assert.equal(row.stock_excluded, true, 'the row that reaches the database skips stock');
  assert.equal(row.area_applied, 'rough');
  assert.equal(row.gallons_mixed, 50);
  assert.equal(row.gallons_sprayed, 50);
  assert.equal(row.holes, null, 'no holes on the leftover row');
  assert.equal(row.tank_count, null, 'no tank count on the leftover row');
  assert.match(String(row.notes), /rough/, 'the row carries the destination in its note');
}

// 2c. A hand-typed line keeps its amount in the free-text box. Number('') is 0,
//     so a blank total_used has to read as "no figure" and the amount has to come
//     from total_amount_used. Otherwise the leftover record prints 0 for a line
//     the recorder typed as 50. (The numeric case is the block above, 2.)
{
  const parent = parentDraft();
  parent.event.gallons_mixed = '100';
  parent.lines[0].total_used = '';
  parent.lines[0].total_used_unit = '';
  parent.lines[0].total_amount_used = '50 lbs';
  const draft = buildLeftoverDraft(parent, 'rough', 20);
  const line = draft.lines[0];
  assert.equal(line.total_used, '10', '50 lbs scaled by 20/100 reads as 10');
  assert.equal(line.total_amount_used, '10.00 lbs', 'the amount box names the unit from the typed text');
}
{
  const parent = parentDraft();
  parent.event.gallons_mixed = '100';
  parent.lines[0].total_used = '';
  parent.lines[0].total_used_unit = '';
  parent.lines[0].total_amount_used = '32 oz';
  const draft = buildLeftoverDraft(parent, 'rough', 20);
  const line = draft.lines[0];
  assert.equal(line.total_used, '6.4', '32 oz scaled by 20/100 reads as 6.4');
  assert.ok(
    line.total_amount_used.endsWith('oz'),
    `the unit falls back to the last word typed: ${line.total_amount_used}`
  );
  assert.equal(line.total_amount_used, '6.40 oz');
}
{
  const parent = parentDraft();
  parent.event.gallons_mixed = '100';
  parent.lines[0].total_used = '';
  parent.lines[0].total_used_unit = '';
  parent.lines[0].total_amount_used = 'about fifty';
  const draft = buildLeftoverDraft(parent, 'rough', 20);
  const line = draft.lines[0];
  assert.equal(line.total_used, '', 'no number to scale, so the field stays blank');
  assert.equal(line.total_amount_used, 'about fifty', 'the typed text is copied, never zeroed');
}
{
  const parent = parentDraft();
  parent.event.gallons_mixed = '100';
  parent.lines[0].total_used = '';
  parent.lines[0].total_amount_used = '';
  const draft = buildLeftoverDraft(parent, 'rough', 20);
  const line = draft.lines[0];
  assert.equal(line.total_used, '', 'both boxes blank stays blank');
  assert.equal(line.total_amount_used, '', 'both boxes blank stays blank');
}
{
  const parent = parentDraft();
  parent.event.gallons_mixed = '100';
  parent.lines[0].total_used = '0';
  parent.lines[0].total_used_unit = 'lbs';
  parent.lines[0].total_amount_used = '0 lbs';
  const draft = buildLeftoverDraft(parent, 'rough', 20);
  const line = draft.lines[0];
  assert.equal(line.total_used, '0', 'a genuine 0 stays 0');
  assert.equal(line.total_amount_used, '0.00 lbs', 'a genuine 0 stays 0');
}

// 3. A keep answer writes no second record.
for (const keep of ['keep for the next spray', 'Keep For The Next Spray ', '', null]) {
  assert.equal(isKeepDestination(keep), true, `keep answer: ${JSON.stringify(keep)}`);
  assert.equal(
    buildLeftoverDraft(parentDraft(), keep, 50),
    null,
    `no second record for a keep answer: ${JSON.stringify(keep)}`
  );
}
assert.equal(isKeepDestination('rough'), false, 'the rough is not a keep answer');
assert.equal(isKeepDestination('other'), false, 'other is not a keep answer');

// 3b. The explicit keep answer, which is the only one that writes a kept row.
// A blank answer is a keep for the note path but never for the kept-mix row.
for (const keep of ['keep for the next spray', 'Keep For The Next Spray', '  Keep For The Next Spray  ']) {
  assert.equal(isExplicitKeepDestination(keep), true, `explicit keep: ${JSON.stringify(keep)}`);
}
for (const notKeep of ['', '   ', null, undefined, 'rough', 'other']) {
  assert.equal(
    isExplicitKeepDestination(notKeep),
    false,
    `not an explicit keep: ${JSON.stringify(notKeep)}`
  );
}
assert.ok(
  buildLeftoverDraft(parentDraft(), 'other', 50),
  'any destination the course lists gets a second record, including other'
);
assert.equal(buildLeftoverDraft(parentDraft(), 'rough', 0), null, 'nothing left over, no record');
assert.equal(buildLeftoverDraft(parentDraft(), 'rough', -5), null, 'sprayed above mixed, no record');
assert.equal(buildLeftoverDraft(parentDraft(), '  ', 50), null, 'a blank destination writes nothing');
{
  const noMix = parentDraft();
  noMix.event.gallons_mixed = '';
  assert.equal(buildLeftoverDraft(noMix, 'rough', 50), null, 'no mixed gallons to scale from');
  noMix.event.gallons_mixed = '0';
  assert.equal(buildLeftoverDraft(noMix, 'rough', 50), null, 'zero mixed gallons to scale from');
}

// 4. The keep note is appended once, and never shortens what was there.
const KEEP_LINE = 'Leftover: 50 gal kept for the next spray.';
assert.equal(appendLeftoverNote('', KEEP_LINE), KEEP_LINE, 'a blank note becomes just the line');
assert.equal(
  appendLeftoverNote('Morning spray', KEEP_LINE),
  `Morning spray\n${KEEP_LINE}`,
  'an existing note keeps its text and gains a line'
);
assert.equal(
  appendLeftoverNote(appendLeftoverNote('Morning spray', KEEP_LINE), KEEP_LINE),
  `Morning spray\n${KEEP_LINE}`,
  'calling it twice leaves one copy'
);
assert.equal(
  appendLeftoverNote('A long note about the morning and everything after it', KEEP_LINE).includes(
    'A long note about the morning and everything after it'
  ),
  true,
  'an existing note is never shortened'
);
assert.equal(appendLeftoverNote(null, KEEP_LINE), KEEP_LINE, 'a null note becomes just the line');

// 5. The list is course data; the default only picks from what the course gave.
assert.equal(
  defaultLeftoverDestination(['keep for the next spray', 'rough', 'driving range', 'other']),
  'keep for the next spray',
  'the keep phrase wins when the course lists it'
);
assert.equal(defaultLeftoverDestination(['rough', 'pond']), 'rough', 'else the first item');
assert.deepEqual(defaultLeftoverDestination([]), '', 'an empty list gives no default');
assert.equal(defaultLeftoverDestination(undefined), '', 'a missing list gives no default');
assert.equal(
  defaultLeftoverDestination(['  Keep For The Next Spray  ']),
  '  Keep For The Next Spray  ',
  'trimmed and case-insensitive match, returned in the course spelling'
);

// 6. Source guard: the choice list is course data, never a constant in the form.
{
  const here = fileURLToPath(new URL('.', import.meta.url));
  const formSource = readFileSync(
    join(here, '../components/pesticide/PesticideForm.tsx'),
    'utf8'
  );
  const pageSource = readFileSync(join(here, '../pages/PesticidePage.tsx'), 'utf8');

  assert.ok(
    formSource.includes('leftoverDestinations.map('),
    'the form builds its options from the prop'
  );
  assert.equal(
    formSource.includes('driving range'),
    false,
    'the form carries no hardcoded destination phrase'
  );
  assert.equal(
    /\brough\b/i.test(formSource),
    false,
    'the form carries no hardcoded destination word'
  );
  assert.ok(
    formSource.includes('!initialData') && formSource.includes('id="leftover-destination"'),
    'the choice renders on a new record only'
  );
  assert.ok(
    pageSource.includes('inventorySettings(courseSettings)'),
    'the page reads the destinations off the course row'
  );
  assert.ok(
    pageSource.includes('leftoverDestinations={leftoverDestinations}'),
    'the page hands the list to the form'
  );
  assert.ok(
    pageSource.includes('Leftover record not saved'),
    'a failed second insert says so without losing the main record'
  );

  // The read-back twin. pesticideData.ts loads the supabase client through an
  // extensionless import, so node cannot import it here; the source guard is
  // the check that an edit of a leftover record keeps its flag and does not
  // write the stock move the record was written to avoid.
  const dataSource = readFileSync(join(here, 'pesticideData.ts'), 'utf8');
  assert.ok(
    dataSource.includes('tank_count, stock_excluded'),
    'the select reads stock_excluded back'
  );
  assert.ok(
    dataSource.includes('stock_excluded: Boolean(event.stock_excluded)'),
    'the draft carries the flag so an edit does not reset it'
  );
}

console.log('pesticideApplication tests passed');
