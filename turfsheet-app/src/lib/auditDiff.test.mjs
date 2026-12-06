/**
 * Contract tests for the audit-row diff used by the record history panel.
 * Run: node src/lib/auditDiff.test.mjs
 *
 * Imports the REAL auditDiff.ts (node 22 strips the TypeScript types). The
 * module is import-free by design, so no mocking of Supabase or the clock.
 *
 * The fixtures mirror the shape the trigger writes: old_data/new_data are the
 * jsonb snapshots of one row, and the app rewrites unchanged product lines on
 * every save, which is why empty UPDATE diffs are dropped.
 */

import assert from 'node:assert/strict';
import {
  diffAudit,
  buildHistory,
  labelField,
  formatAuditValue,
} from './auditDiff.ts';

let passed = 0;
function ok(name) {
  passed += 1;
  console.log(`  ok ${passed} - ${name}`);
}

/** One raw audit row; tests override only what they exercise. */
function row(overrides = {}) {
  return {
    id: 1,
    table_name: 'pesticide_applications',
    record_id: 'app-1',
    action: 'UPDATE',
    changed_by: 'ann@example.com',
    changed_at: '2026-12-01T10:00:00+00:00',
    old_data: { id: 'app-1', area_applied: 'Greens 1-9', notes: null },
    new_data: { id: 'app-1', area_applied: 'Greens 1-9', notes: 'Wind picked up' },
    ...overrides,
  };
}

/** A product-line row with a stable identity and one changed field. */
function productRow(overrides = {}) {
  return {
    id: 2,
    table_name: 'pesticide_application_products',
    record_id: 'line-1',
    action: 'UPDATE',
    changed_by: 'ann@example.com',
    changed_at: '2026-12-01T10:05:00+00:00',
    old_data: {
      id: 'line-1',
      application_id: 'app-1',
      product_name: 'Azoxystrobin 2SC',
      rei_hours: 12,
    },
    new_data: {
      id: 'line-1',
      application_id: 'app-1',
      product_name: 'Azoxystrobin 2SC',
      rei_hours: 24,
    },
    ...overrides,
  };
}

const fieldsOf = (entry) => entry.changes.map((c) => c.field);

/* ------------------------------------------ 1. a changed field shows from/to */

{
  const entry = diffAudit(row());
  assert.equal(entry.changes.length, 1);
  assert.equal(entry.changes[0].field, 'notes');
  assert.equal(entry.changes[0].from, null);
  assert.equal(entry.changes[0].to, 'Wind picked up');
  assert.equal(entry.action, 'UPDATE');
  ok('changed field appears as from/to');
}

{
  // Only updated_at moved: the app rewrites it on every save, so it is noise.
  const entry = diffAudit(
    row({
      old_data: { id: 'app-1', area_applied: 'Greens', updated_at: '2026-12-01T09:00:00Z' },
      new_data: { id: 'app-1', area_applied: 'Greens', updated_at: '2026-12-01T10:00:00Z' },
    })
  );
  assert.deepEqual(entry.changes, []);
  const history = buildHistory([
    row({
      old_data: { id: 'app-1', area_applied: 'Greens', updated_at: '2026-12-01T09:00:00Z' },
      new_data: { id: 'app-1', area_applied: 'Greens', updated_at: '2026-12-01T10:00:00Z' },
    }),
  ]);
  assert.equal(history.length, 0);
  ok('updated_at-only change gives empty changes and buildHistory drops it');
}

/* ------------------- 2. an UPDATE where every field is equal is dropped */

{
  const unchanged = productRow({
    old_data: { id: 'line-1', application_id: 'app-1', product_name: 'Wet Agent', rei_hours: 4 },
    new_data: { id: 'line-1', application_id: 'app-1', product_name: 'Wet Agent', rei_hours: 4 },
  });
  assert.deepEqual(diffAudit(unchanged).changes, []);
  assert.equal(buildHistory([unchanged]).length, 0);
  ok('unchanged product line is dropped');
}

/* --------------------------- 3. multiple changed fields, blank transitions */

{
  const entry = diffAudit(
    row({
      old_data: {
        id: 'app-1',
        area_applied: 'Greens 1-9',
        notes: 'old note',
        temperature: null,
        wind_speed: '5',
      },
      new_data: {
        id: 'app-1',
        area_applied: 'Greens 10-18',
        notes: 'new note',
        temperature: '68',
        wind_speed: null,
      },
    })
  );
  assert.deepEqual(fieldsOf(entry).sort(), [
    'area_applied',
    'notes',
    'temperature',
    'wind_speed',
  ]);
  const byField = Object.fromEntries(entry.changes.map((c) => [c.field, c]));

  // null -> value and value -> null, through formatAuditValue.
  assert.equal(formatAuditValue(byField.temperature.from), '(blank)');
  assert.equal(formatAuditValue(byField.temperature.to), '68');
  assert.equal(formatAuditValue(byField.wind_speed.from), '5');
  assert.equal(formatAuditValue(byField.wind_speed.to), '(blank)');
  ok('multiple changed fields appear, blank transitions format correctly');
}

{
  // An object value compares deeply, so equal objects are not a change.
  const entry = diffAudit(
    row({
      old_data: { id: 'app-1', weather: { wind: 5, dir: 'N' } },
      new_data: { id: 'app-1', weather: { dir: 'N', wind: 5 } },
    })
  );
  assert.deepEqual(entry.changes, []);
  ok('deep equality ignores key order');
}

/* ------------------------------ 4. ordering: newest first, larger id first */

{
  const history = buildHistory([
    row({ id: 10, changed_at: '2026-12-01T10:00:00+00:00' }),
    row({ id: 12, changed_at: '2026-12-03T10:00:00+00:00' }),
    row({ id: 11, changed_at: '2026-12-02T10:00:00+00:00' }),
    row({ id: 21, changed_at: '2026-12-03T10:00:00+00:00' }),
  ]);
  assert.deepEqual(
    history.map((e) => e.id),
    [21, 12, 11, 10]
  );
  ok('newest first, larger id first on equal timestamps');
}

/* ------------------------------- 5. DELETE rows are kept, no changes */

{
  const deleted = row({
    id: 30,
    table_name: 'pesticide_application_products',
    action: 'DELETE',
    changed_at: '2026-12-04T10:00:00+00:00',
    old_data: {
      id: 'line-9',
      application_id: 'app-1',
      record_id: 'line-9',
      product_name: 'Chlorothalonil 720',
      area_applied: 'Greens 1-9',
    },
    new_data: null,
  });
  const entry = diffAudit(deleted);
  assert.equal(entry.action, 'DELETE');
  assert.deepEqual(entry.changes, []);
  assert.match(entry.lineLabel, /Chlorothalonil 720/);

  const history = buildHistory([deleted]);
  assert.equal(history.length, 1);
  assert.equal(history[0].action, 'DELETE');
  assert.deepEqual(history[0].changes, []);
  ok('DELETE rows are kept with identifying fields and empty changes');
}

{
  // A deleted application row identifies itself by area when it has no product.
  const entry = diffAudit(
    row({
      action: 'DELETE',
      old_data: { id: 'app-1', record_id: 'app-1', area_applied: 'Driving range' },
      new_data: null,
    })
  );
  assert.equal(entry.lineLabel, 'Record');
  assert.deepEqual(entry.changes, []);
  ok('deleted application row keeps "Record" label and identifying area');
}

/* ----------------------------------------- 6. line labels per table */

{
  const product = diffAudit(productRow());
  assert.equal(product.lineLabel, 'Product line: Azoxystrobin 2SC');

  const app = diffAudit(row());
  assert.equal(app.lineLabel, 'Record');
  ok('product-line label uses product_name, application label is "Record"');
}

{
  // DELETE of a product line falls back to old_data for the name.
  const entry = diffAudit(
    productRow({
      action: 'DELETE',
      new_data: null,
      old_data: { id: 'line-1', application_id: 'app-1', product_name: 'Wet Agent' },
    })
  );
  assert.equal(entry.lineLabel, 'Product line: Wet Agent');
  ok('product-line label falls back to old_data on delete');
}

/* --------------------------------------------- 7. field labels */

{
  assert.equal(labelField('rei_hours'), 'REI hours');
  assert.equal(labelField('epa_registration_number'), 'EPA reg. #');
  assert.equal(labelField('product_name'), 'Product name');
  assert.equal(labelField('area_applied'), 'Area applied');
  assert.equal(labelField('notes'), 'Notes');
  ok('labelField maps snake_case to human labels');
}

/* ------------------------------------------------- 8. empty input */

{
  assert.deepEqual(buildHistory([]), []);
  ok('empty input returns []');
}

/* ---------------------------- 9. malformed rows do not throw */

{
  let entry;
  assert.doesNotThrow(() => {
    entry = diffAudit(
      row({ old_data: null, new_data: { id: 'app-1', area_applied: 'Greens' } })
    );
  });
  assert.deepEqual(entry.changes, []);
  assert.equal(buildHistory([row({ old_data: null, new_data: { id: 'app-1' } })]).length, 0);
  ok('malformed UPDATE (old_data null) does not throw and is dropped');
}

{
  // Bad timestamps sort to the end instead of throwing.
  const history = buildHistory([
    row({ id: 40, changed_at: 'not-a-date' }),
    row({ id: 41, changed_at: '2026-12-01T10:00:00+00:00' }),
  ]);
  assert.deepEqual(
    history.map((e) => e.id),
    [41, 40]
  );
  ok('unparseable changed_at does not throw');
}

console.log(`\n${passed} checks passed`);
