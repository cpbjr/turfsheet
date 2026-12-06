/**
 * Paging contract tests. Imports the real pesticidePaging.ts.
 * Run: node src/lib/pesticidePaging.test.mjs
 *
 * Node 22 strips TypeScript types on import, so the .mjs test can load the
 * real implementation instead of a copy.
 */

import assert from 'node:assert/strict';
import { fetchAllPages } from './pesticidePaging.ts';

const tests = [];
function test(name, fn) {
  tests.push({ name, fn });
}

/** Fake source of 1-based ids, sorted the way the query returns them. */
function makeRows(count) {
  return Array.from({ length: count }, (_, i) => ({ id: `row-${i + 1}` }));
}

/** Slice a source array by inclusive from/to, like a range request. */
function sourceFetcher(source, calls) {
  return async (from, to) => {
    calls.push([from, to]);
    return { data: source.slice(from, to + 1), error: null };
  };
}

test('1,001 rows with batchSize 500 returns all rows in 3 calls', async () => {
  const source = makeRows(1001);
  const calls = [];
  const { rows, fetched } = await fetchAllPages(sourceFetcher(source, calls), 500);

  assert.equal(rows.length, 1001);
  assert.equal(fetched, 1001);
  assert.deepEqual(calls, [
    [0, 499],
    [500, 999],
    [1000, 1499],
  ]);
  assert.deepEqual(
    rows.map((r) => r.id),
    source.map((r) => r.id)
  );
});

test('exactly 1,000 rows returns 1,000 and the third call returns empty', async () => {
  const source = makeRows(1000);
  const calls = [];
  const { rows, fetched } = await fetchAllPages(sourceFetcher(source, calls), 500);

  assert.equal(rows.length, 1000);
  assert.equal(fetched, 1000);
  assert.equal(calls.length, 3);
  assert.deepEqual(calls[2], [1000, 1499]);
});

test('a short last batch stops the loop', async () => {
  const source = makeRows(5);
  const calls = [];
  const { rows, fetched } = await fetchAllPages(sourceFetcher(source, calls), 3);

  assert.equal(rows.length, 5);
  assert.equal(fetched, 5);
  assert.deepEqual(calls, [
    [0, 2],
    [3, 5],
  ]);
});

test('an error on a later batch throws and returns no partial result', async () => {
  const firstBatch = makeRows(500);
  const calls = [];
  const failure = new Error('range 500-999 failed');

  const fetchRange = async (from, to) => {
    calls.push([from, to]);
    if (from === 0) return { data: firstBatch, error: null };
    return { data: null, error: failure };
  };

  await assert.rejects(
    () => fetchAllPages(fetchRange, 500),
    (err) => err === failure
  );
  assert.equal(calls.length, 2);
});

test('duplicate date and null time: every row comes back exactly once', async () => {
  // Build an unsorted set, then sort it by (application_date desc,
  // application_time desc nulls last, id asc) the way the query orders parents.
  // Many rows share a date, several have a null time, and ids break every
  // remaining tie.
  const source = [];
  for (let i = 0; i < 400; i++) {
    source.push({ id: `b-${String(i).padStart(4, '0')}`, date: '2026-12-01', time: null });
  }
  for (let i = 0; i < 400; i++) {
    source.push({
      id: `a-${String(i).padStart(4, '0')}`,
      date: '2026-12-01',
      time: '07:00:00',
    });
  }
  for (let i = 0; i < 150; i++) {
    source.push({ id: `c-${String(i).padStart(4, '0')}`, date: '2026-11-30', time: null });
  }
  source.sort((x, y) => {
    if (x.date !== y.date) return x.date < y.date ? 1 : -1;
    if (x.time !== y.time) {
      if (x.time === null) return 1;
      if (y.time === null) return -1;
      return x.time < y.time ? 1 : -1;
    }
    return x.id < y.id ? -1 : x.id > y.id ? 1 : 0;
  });

  const calls = [];
  const { rows, fetched } = await fetchAllPages(sourceFetcher(source, calls), 500);

  assert.equal(fetched, source.length);
  assert.deepEqual(
    rows.map((r) => r.id),
    source.map((r) => r.id)
  );
  assert.equal(new Set(rows.map((r) => r.id)).size, source.length);
});

test('empty table returns [] and fetched 0 in one call', async () => {
  const calls = [];
  const { rows, fetched } = await fetchAllPages(sourceFetcher([], calls), 500);

  assert.deepEqual(rows, []);
  assert.equal(fetched, 0);
  assert.deepEqual(calls, [[0, 499]]);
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
