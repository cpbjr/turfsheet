/**
 * CSV and archive export contract tests.
 * Imports the real pesticideExportData.ts and pesticideApplication.ts.
 * Run: node src/lib/pesticideExportData.test.mjs
 *
 * Node 22 strips TypeScript types on import, so the .mjs test can load the
 * real implementation instead of a copy. pesticideLogExport.ts cannot be
 * imported here (it pulls in jsPDF), so this file declares its own copy of the
 * 26 headers, byte-identical to PESTICIDE_LOG_COLUMNS.
 */

import assert from 'node:assert/strict';
import {
  archiveToJson,
  buildArchive,
  buildLogCsv,
  buildRawLogRow,
  csvField,
} from './pesticideExportData.ts';
import { flattenEventsToLogLines, resolveMethod } from './pesticideApplication.ts';
import { licenseOnRecordCell } from './licenseOnRecord.ts';

// Copied from pesticideLogExport.ts (PESTICIDE_LOG_COLUMNS, lines 40-66).
const COLUMNS = [
  'Date',
  'Time',
  'Product',
  'EPA Reg #',
  'Active Ingr.',
  'Manufacturer',
  'EPA Lot #',
  'Rate',
  'Total Used',
  'Amt/Tank',
  'Area',
  'Size',
  'Target',
  'Method',
  'Equipment',
  'Applicator',
  'License #',
  'License on Record',
  'Supervisor',
  'Rec. By',
  'WPS Contact',
  'REI',
  'Temp',
  'Wind',
  'Wind Dir',
  'Conditions',
];

const tests = [];
function test(name, fn) {
  tests.push({ name, fn });
}

const STAFF = [
  { id: 1, name: 'Ann Operator' },
  { id: 2, name: 'Rob Recommender' },
];

/** Mirrors formatWpsContact in pesticideLogExport.ts (not importable here). */
function fakeFormatWpsContact(event) {
  const { wps_contact_name, wps_contact_date, wps_contact_time } = event;
  if (wps_contact_name || wps_contact_date || wps_contact_time) {
    const when = [wps_contact_date, wps_contact_time].filter(Boolean).join(' ');
    return [wps_contact_name, when].filter(Boolean).join(' — ');
  }
  return event.worker_protection_exchange ? '✓ (no contact recorded)' : '✗';
}

const ctx = {
  staffName: (id) => STAFF.find((s) => String(s.id) === String(id))?.name ?? '',
  resolveMethod,
  formatWpsContact: fakeFormatWpsContact,
  licenseOnRecordCell,
};

/** Exact product-line field list from APPLICATION_SELECT in pesticideData.ts. */
function makeProduct(overrides = {}) {
  return {
    id: 'p1',
    application_id: 'e1',
    line_number: 1,
    product_name: 'Heritage',
    epa_registration_number: '100-1093',
    active_ingredient: 'Azoxystrobin',
    manufacturer: 'Syngenta',
    epa_lot_number: 'LOT-9',
    application_rate: '8 oz/1000',
    rate_unit: 'oz/1000sqft',
    total_amount_used: '64 oz',
    amount_per_tank: '8 oz',
    rei_hours: 48,
    target_pest: 'Dollar spot',
    method: 'spray',
    created_at: '2026-01-05T10:00:00.000Z',
    updated_at: '2026-01-05T10:05:00.000Z',
    ...overrides,
  };
}

/** Exact event field list from APPLICATION_SELECT in pesticideData.ts. */
function makeEvent(overrides = {}) {
  const products = overrides.products ?? [
    makeProduct({ id: 'p1', application_id: 'e1', line_number: 1 }),
  ];
  return {
    id: 'e1',
    application_date: '2026-01-05',
    application_time: '07:30:00',
    area_applied: 'Greens',
    area_size: '1.2 acres',
    method: 'spray',
    operator_id: 1,
    applicator_license: 'ID-123',
    recommended_by: 2,
    equipment_used: 'Sprayhawk',
    temperature: '54',
    wind_speed: '4',
    wind_direction: 'N',
    humidity: '70',
    weather_conditions: 'Clear',
    worker_protection_exchange: true,
    worker_protection_requirements: 'none',
    wps_contact_name: 'Pat Grower',
    wps_contact_date: '2026-01-04',
    wps_contact_time: '16:00',
    supervisor_name: 'Sam Super',
    supervisor_license: 'ID-999',
    notes: 'note',
    // Card 1d. Null by default, which is what a record written before the
    // card looks like; tests that care override them.
    license_number_on_record: null,
    license_status_on_record: null,
    created_at: '2026-01-05T10:00:00.000Z',
    updated_at: '2026-01-05T10:05:00.000Z',
    products,
    ...overrides,
  };
}

/**
 * Small RFC4180-ish parser used to prove quoting round-trips. Handles quoted
 * fields, doubled quotes, CRLF record separators and newlines inside a field.
 */
function parseCsv(text) {
  const input = text.startsWith('\uFEFF') ? text.slice(1) : text;
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r' && input[i + 1] === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      i++;
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function csvFor(events) {
  return buildLogCsv(COLUMNS, flattenEventsToLogLines(events), ctx);
}

test('csvField always quotes and doubles inner quotes, null is empty', () => {
  assert.equal(csvField('plain'), '"plain"');
  assert.equal(csvField('a,b'), '"a,b"');
  assert.equal(csvField('say "hi"'), '"say ""hi"""');
  assert.equal(csvField('line1\nline2'), '"line1\nline2"');
  assert.equal(csvField(null), '""');
  assert.equal(csvField(undefined), '""');
  assert.equal(csvField(0), '"0"');
});

test('CSV starts with the BOM and the header row equals the columns passed in', () => {
  const csv = csvFor([makeEvent()]);
  assert.ok(csv.startsWith('\uFEFF'), 'expected a UTF-8 BOM at the start');
  const rows = parseCsv(csv);
  assert.deepEqual(rows[0], COLUMNS);
  assert.equal(rows[0].length, 26);
});

test('every field of every plain row is wrapped in double quotes', () => {
  const csv = csvFor([makeEvent()]);
  const body = csv.slice(1);
  const physical = body.split('\r\n').filter((line) => line !== '');
  assert.ok(physical.length >= 2);
  const encoded = /^"(?:[^"]|"")*"(?:,"(?:[^"]|"")*")*$/;
  for (const line of physical) {
    assert.ok(encoded.test(line), `row is not fully quoted: ${line}`);
  }
});

test('comma, quote and newline survive a parse round-trip', () => {
  const nasty = 'A, B "C"\nD';
  const event = makeEvent({
    products: [makeProduct({ product_name: nasty, target_pest: 'x,y' })],
  });
  const rows = parseCsv(csvFor([event]));
  const data = rows[1];
  assert.equal(data[2], nasty);
  assert.equal(data[12], 'x,y');
});

test('row count = product lines + events with zero products (4 rows for 2+1+0)', () => {
  const events = [
    makeEvent({
      id: 'e1',
      products: [
        makeProduct({ id: 'p1', application_id: 'e1', line_number: 1 }),
        makeProduct({ id: 'p2', application_id: 'e1', line_number: 2, product_name: 'Daconil' }),
      ],
    }),
    makeEvent({
      id: 'e2',
      products: [makeProduct({ id: 'p3', application_id: 'e2' })],
    }),
    makeEvent({ id: 'e3', products: [] }),
  ];
  const rows = parseCsv(csvFor(events));
  assert.equal(rows.length, 1 + 4);
  assert.equal(rows.length - 1, 4);
});

test('raw row has 26 cells in logLineToRow order with raw values', () => {
  const event = makeEvent();
  const row = buildRawLogRow(flattenEventsToLogLines([event])[0], ctx);
  assert.equal(row.length, COLUMNS.length);
  assert.deepEqual(row, [
    '2026-01-05',
    '07:30:00',
    'Heritage',
    '100-1093',
    'Azoxystrobin',
    'Syngenta',
    'LOT-9',
    '8 oz/1000',
    '64 oz',
    '8 oz',
    'Greens',
    '1.2 acres',
    'Dollar spot',
    'spray',
    'Sprayhawk',
    'Ann Operator',
    'ID-123',
    '',
    'Sam Super (ID-999)',
    'Rob Recommender',
    'Pat Grower — 2026-01-04 16:00',
    '48',
    '54',
    '4',
    'N',
    'Clear',
  ]);
});

test('the license kept on the record prints as its number and status', () => {
  const event = makeEvent({
    license_number_on_record: 'ID-123',
    license_status_on_record: 'expired',
  });
  const row = buildRawLogRow(flattenEventsToLogLines([event])[0], ctx);
  assert.equal(row.length, COLUMNS.length);
  assert.equal(row[16], 'ID-123', 'the license typed on the form stays in its column');
  assert.equal(row[17], 'ID-123 (expired)', 'the copied license carries its status');

  const noLicense = makeEvent({ license_status_on_record: 'unlicensed' });
  const unlicensedRow = buildRawLogRow(flattenEventsToLogLines([noLicense])[0], ctx);
  assert.equal(unlicensedRow[17], 'unlicensed');
});

test('blanks are empty strings, date is ISO, REI is a bare number', () => {
  const event = makeEvent({
    area_size: undefined,
    equipment_used: undefined,
    temperature: undefined,
    wind_speed: undefined,
    wind_direction: undefined,
    weather_conditions: undefined,
    applicator_license: undefined,
    supervisor_name: undefined,
    supervisor_license: undefined,
    recommended_by: undefined,
    wps_contact_name: undefined,
    wps_contact_date: undefined,
    wps_contact_time: undefined,
    worker_protection_exchange: false,
    products: [
      makeProduct({
        epa_registration_number: undefined,
        active_ingredient: undefined,
        manufacturer: undefined,
        epa_lot_number: undefined,
        total_amount_used: undefined,
        amount_per_tank: undefined,
        target_pest: undefined,
        method: undefined,
      }),
    ],
  });
  const row = buildRawLogRow(flattenEventsToLogLines([event])[0], ctx);
  assert.equal(row.length, 26);
  assert.equal(row[0], '2026-01-05', 'ISO date, not a formatted one');
  assert.notEqual(row[0], 'Jan 5, 2026');
  assert.equal(row[3], '');
  assert.equal(row[4], '');
  assert.equal(row[5], '');
  assert.equal(row[6], '');
  assert.equal(row[8], '');
  assert.equal(row[9], '');
  assert.equal(row[11], '');
  assert.equal(row[12], '');
  assert.equal(row[14], '');
  assert.equal(row[16], '');
  assert.equal(row[17], '');
  assert.equal(row[18], '');
  assert.equal(row[19], '');
  assert.equal(row[20], '✗', 'WPS fallback still recorded');
  assert.equal(row[21], '48');
  assert.notEqual(row[21], '48h');
  assert.equal(row[22], '');
  assert.equal(row[23], '');
  assert.equal(row[24], '');
  assert.equal(row[25], '');
});

test('an event with zero products still emits one row with event values', () => {
  const event = makeEvent({
    products: [],
    method: 'granular',
    supervisor_name: undefined,
    supervisor_license: undefined,
  });
  const lines = flattenEventsToLogLines([event]);
  assert.equal(lines.length, 1);
  const row = buildRawLogRow(lines[0], ctx);
  assert.equal(row.length, 26);
  assert.equal(row[2], '');
  assert.equal(row[13], 'granular', "the event's own method fills the method cell");
  assert.equal(row[18], '');
});

test('empty events array: header only, archive counts zero', () => {
  const rows = parseCsv(csvFor([]));
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0], COLUMNS);

  const archive = buildArchive({
    events: [],
    course: null,
    staff: STAFF,
    exportedAt: '2026-12-05T12:00:00.000Z',
    filter: { date_from: null, date_to: null },
  });
  assert.equal(archive.event_count, 0);
  assert.equal(archive.product_line_count, 0);
});

test('archive JSON round-trips events, ids, timestamps and nested products', () => {
  const events = [
    makeEvent(),
    makeEvent({
      id: 'e2',
      application_date: '2026-01-06',
      products: [
        makeProduct({ id: 'p9', application_id: 'e2', epa_registration_number: '62719-324' }),
      ],
    }),
  ];
  const archive = buildArchive({
    events,
    course: { id: 1, course_name: 'Banbury', created_at: 'x', updated_at: 'y' },
    staff: STAFF,
    exportedAt: '2026-12-05T12:00:00.000Z',
    filter: { date_from: '2026-01-01', date_to: '2026-12-31' },
  });
  const parsed = JSON.parse(archiveToJson(archive));
  assert.deepEqual(parsed.events, events);
  assert.equal(parsed.event_count, events.length);
  assert.equal(parsed.events[0].created_at, '2026-01-05T10:00:00.000Z');
  assert.equal(parsed.events[0].updated_at, '2026-01-05T10:05:00.000Z');
  assert.equal(parsed.events[1].products[0].epa_registration_number, '62719-324');
  assert.equal(parsed.events[0].products[0].line_number, 1);
  assert.equal(parsed.product_line_count, 2);
});

test('archive carries exported_at, course_settings, schema_note and the filter', () => {
  const course = {
    id: 1,
    course_name: 'Banbury Golf Club',
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
  };
  const filter = { date_from: '2026-01-01', date_to: '2026-01-31', search: 'greens' };
  const archive = buildArchive({
    events: [makeEvent()],
    course,
    staff: STAFF,
    exportedAt: '2026-12-05T12:00:00.000Z',
    filter,
  });
  assert.equal(archive.exported_at, '2026-12-05T12:00:00.000Z');
  assert.deepEqual(archive.course_settings, course);
  assert.deepEqual(archive.filter, filter);
  assert.equal(typeof archive.schema_note, 'string');
  assert.match(archive.schema_note, /turfsheet\.pesticide_applications/);
  assert.match(archive.schema_note, /turfsheet\.pesticide_application_products/);
  assert.match(archive.schema_note, /lossless/i);
});

test('null course settings survive the archive unchanged', () => {
  const archive = buildArchive({
    events: [makeEvent()],
    course: null,
    staff: STAFF,
    exportedAt: '2026-12-05T12:00:00.000Z',
    filter: {},
  });
  assert.equal(archive.course_settings, null);
});

test('1,001 one-product events: 1,001 data rows and event_count 1001', () => {
  const events = Array.from({ length: 1001 }, (_, i) =>
    makeEvent({
      id: `e-${i + 1}`,
      application_date: '2026-03-01',
      products: [makeProduct({ id: `p-${i + 1}`, application_id: `e-${i + 1}` })],
    })
  );
  const rows = parseCsv(csvFor(events));
  assert.equal(rows.length, 1002);
  assert.equal(rows.length - 1, 1001);

  const archive = buildArchive({
    events,
    course: null,
    staff: STAFF,
    exportedAt: '2026-12-05T12:00:00.000Z',
    filter: {},
  });
  assert.equal(archive.event_count, 1001);
  assert.equal(archive.product_line_count, 1001);
});

test('a row whose length differs from the header length throws', () => {
  assert.throws(
    () => buildLogCsv(['Only', 'Two'], flattenEventsToLogLines([makeEvent()]), ctx),
    /length|column|header/i
  );
  assert.throws(
    () => buildLogCsv([], flattenEventsToLogLines([makeEvent()]), ctx),
    /length|column|header/i
  );
});

let failures = 0;
for (const { name, fn } of tests) {
  try {
    await fn();
    console.log(`ok - ${name}`);
  } catch (err) {
    failures += 1;
    console.error(`not ok - ${name}`);
    console.error(err);
  }
}

console.log(`\n${tests.length - failures}/${tests.length} passed`);
if (failures > 0) process.exitCode = 1;
