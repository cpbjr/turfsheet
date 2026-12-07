/**
 * Contract tests for the REI clock.
 * Run: node src/lib/reiClock.test.mjs
 *
 * Imports the REAL modules (node 22 strips the TypeScript types), so a change
 * to maxReiHours or to the clock math fails here rather than silently drifting.
 * `now` is always an explicit epoch-ms argument: these tests never read the
 * wall clock themselves.
 */

import assert from 'node:assert/strict';
import { maxReiHours } from './pesticideApplication.ts';
import {
  formatTimeLeft,
  reiClearAt,
  reiStatus,
  restrictedAreas,
} from './reiClock.ts';

const HOUR = 3_600_000;
const MINUTE = 60_000;

let passed = 0;
function ok(name) {
  passed += 1;
  console.log(`  ok ${passed} - ${name}`);
}

/* ---------------------------------------------------------------- fixtures */

/** A product line shaped like PesticideApplicationProduct. */
function product(rei_hours, extra = {}) {
  return {
    id: `p-${Math.random().toString(36).slice(2)}`,
    application_id: 'app-1',
    line_number: 1,
    product_name: 'Product',
    application_rate: '1 oz/1000sqft',
    rei_hours,
    created_at: '2026-12-05T00:00:00Z',
    updated_at: '2026-12-05T00:00:00Z',
    ...extra,
  };
}

/** An event shaped like PesticideApplicationWithProducts. */
function event(extra = {}) {
  return {
    id: 'app-1',
    application_date: '2026-12-05',
    application_time: '08:00',
    area_applied: 'Greens',
    worker_protection_exchange: false,
    created_at: '2026-12-05T00:00:00Z',
    updated_at: '2026-12-05T00:00:00Z',
    products: [product(24)],
    ...extra,
  };
}

/** Boise wall-clock text for an instant, used to verify the real DST dates. */
const boiseLong = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Boise',
  dateStyle: 'medium',
  timeStyle: 'long',
});
const boiseText = (ms) => boiseLong.format(new Date(ms));

/* ------------------------------------------------- 1. one product, 24 hours */

{
  const clock = reiClearAt(event());
  assert.ok(clock, 'a 24 h product must produce a clock');

  // 08:00 MST on 2026-12-05 is 15:00Z.
  assert.equal(clock.startMs, Date.UTC(2026, 11, 5, 15, 0, 0), 'startMs resolves 08:00 MST');
  assert.equal(clock.hours, 24, 'hours is the longest REI');
  assert.equal(clock.clearMs - clock.startMs, 24 * HOUR, 'clearMs is exactly 24 h after startMs');
  assert.equal(clock.clearLabel, 'Sun Dec 6, 8:00 AM MST', 'clearLabel is Boise wall clock');
  assert.equal(clock.timeEstimated, false, 'a recorded time is not estimated');
  ok('24 h product clears exactly 24 h later, labelled Sun Dec 6, 8:00 AM MST');
}

/* --------------------------------------------- 2. tank mix uses the longest */

{
  const clock = reiClearAt(
    event({ products: [product(4), product(24), product(12)] })
  );
  assert.ok(clock);
  assert.equal(maxReiHours([product(4), product(24), product(12)]), 24);
  assert.equal(clock.hours, 24, 'the tank mix is governed by its longest REI');
  ok('a 4 h / 24 h / 12 h tank mix uses 24 h');
}

/* --------------------------------------------- 3. missing REI contributes 0 */

{
  assert.equal(reiClearAt(event({ products: [] })), null, 'no products means no clock');
  assert.equal(
    reiClearAt(event({ products: [product(null), product(undefined)] })),
    null,
    'products with no rei_hours mean no clock'
  );
  assert.equal(
    reiClearAt(event({ products: undefined })),
    null,
    'a missing products array means no clock'
  );

  const mixed = reiClearAt(event({ products: [product(10), product(null)] }));
  assert.ok(mixed, 'one numeric REI is enough');
  assert.equal(mixed.hours, 10, 'null REI lines are ignored, not treated as zero');
  ok('no rei_hours gives null, and a null line does not drag down a real number');
}

/* --------------------------------------------------------- 4. zero REI hours */

{
  assert.equal(reiClearAt(event({ products: [product(0)] })), null, 'a 0 h REI has no clock');
  assert.equal(reiClearAt(event({ products: [product(0), product(0)] })), null);
  assert.equal(reiClearAt(event({ products: [product(0), product(null)] })), null);
  assert.deepEqual(
    restrictedAreas([event({ products: [product(0)] })], Date.UTC(2026, 11, 5, 16, 0)),
    [],
    'a 0 h REI is never restricted'
  );
  ok('0 rei_hours is never a clear time and never restricted');
}

/* ----------------------------------------------------- 5. crossing midnight */

{
  const clock = reiClearAt(event({ application_date: '2026-12-05', application_time: '22:00', products: [product(8)] }));
  assert.ok(clock);
  assert.equal(clock.clearLabel, 'Sun Dec 6, 6:00 AM MST', 'clears next morning');
  assert.equal(clock.clearMs - clock.startMs, 8 * HOUR);
  ok('22:00 with 8 h clears at Dec 6 6:00 AM');
}

/* --------------------------------------------- 6. DST spring forward (2026) */

{
  // Verify the real transition first: 08:00Z is 1:00 AM MST and 09:00Z is
  // 3:00 AM MDT, so Boise skips 02:00-02:59 on 2026-03-08.
  assert.match(boiseText(Date.UTC(2026, 2, 8, 8, 0)), /Mar 8, 2026, 1:00:00 AM MST/);
  assert.match(boiseText(Date.UTC(2026, 2, 8, 9, 0)), /Mar 8, 2026, 3:00:00 AM MDT/);

  const clock = reiClearAt(
    event({ application_date: '2026-03-07', application_time: '22:00', products: [product(8)] })
  );
  assert.ok(clock);
  assert.equal(clock.clearMs - clock.startMs, 8 * HOUR, '8 elapsed hours, not 8 wall-clock hours');
  assert.equal(clock.clearLabel, 'Sun Mar 8, 7:00 AM MDT', 'the skipped hour pushes the label to 7:00 AM');
  ok('8 h across the spring-forward gap clears at 7:00 AM MDT');
}

/* -------------------------------------------------- 7. DST fall back (2026) */

{
  // 07:00Z is 1:00 AM MDT and 08:00Z is 1:00 AM MST: the 01:00 hour repeats on
  // 2026-11-01.
  assert.match(boiseText(Date.UTC(2026, 10, 1, 7, 0)), /Nov 1, 2026, 1:00:00 AM MDT/);
  assert.match(boiseText(Date.UTC(2026, 10, 1, 8, 0)), /Nov 1, 2026, 1:00:00 AM MST/);

  const clock = reiClearAt(
    event({ application_date: '2026-10-31', application_time: '22:00', products: [product(8)] })
  );
  assert.ok(clock);
  assert.equal(clock.clearMs - clock.startMs, 8 * HOUR, '8 elapsed hours across the repeated hour');
  assert.equal(clock.clearLabel, 'Sun Nov 1, 5:00 AM MST', 'the repeated hour pushes the label to 5:00 AM');
  ok('8 h across the fall-back repeat clears at 5:00 AM MST');
}

/* ------------------------------------------- 8. missing / malformed spray time */

{
  const lateClock = reiClearAt(event({ application_time: '23:59' }));
  assert.ok(lateClock);

  for (const time of [undefined, null, '', '   ', '25:99', '8am', '8:00', '0800']) {
    const clock = reiClearAt(event({ application_time: time }));
    assert.ok(clock, `time ${JSON.stringify(time)} still yields a clock`);
    assert.equal(clock.timeEstimated, true, `time ${JSON.stringify(time)} is estimated`);
    assert.equal(
      clock.startMs,
      lateClock.startMs,
      `time ${JSON.stringify(time)} falls back to 23:59`
    );
    assert.equal(clock.clearLabel, lateClock.clearLabel);
  }

  for (const time of ['00:00', '23:59', '08:00']) {
    const clock = reiClearAt(event({ application_time: time }));
    assert.equal(clock?.timeEstimated, false, `time ${time} is recorded, not estimated`);
  }
  ok('empty/malformed times give 23:59 and timeEstimated, valid times do not');
}

/* ------------------------------------------------------- 9. bad application date */

{
  for (const date of ['', 'not-a-date', '2026-13-01', '2026-02-30', '12/05/2026', '2026-12-5']) {
    assert.equal(reiClearAt(event({ application_date: date })), null, `date ${JSON.stringify(date)}`);
  }
  ok('an invalid application_date gives null');
}

/* ------------------------------------------------------------- 10. reiStatus */

{
  const clock = reiClearAt(event());
  assert.ok(clock);

  const before = reiStatus(clock, clock.clearMs - 1);
  assert.equal(before.restricted, true, 'one ms before clearMs is restricted');
  assert.equal(before.msLeft, 1);

  const at = reiStatus(clock, clock.clearMs);
  assert.equal(at.restricted, false, 'exactly at clearMs is not restricted');
  assert.equal(at.msLeft, 0);

  const after = reiStatus(clock, clock.clearMs + 5 * MINUTE);
  assert.equal(after.restricted, false);
  assert.equal(after.msLeft, 0, 'msLeft never goes negative');

  const early = reiStatus(clock, clock.startMs);
  assert.equal(early.restricted, true);
  assert.equal(early.msLeft, 24 * HOUR);
  ok('reiStatus flips exactly at clearMs and clamps msLeft at 0');
}

/* -------------------------------------------------------- 11. formatTimeLeft */

{
  assert.equal(formatTimeLeft(8_100_000), '2 h 15 min left');
  assert.equal(formatTimeLeft(45 * MINUTE), '45 min left');
  assert.equal(formatTimeLeft(30_000), 'less than 1 min left');
  assert.equal(formatTimeLeft(0), 'less than 1 min left');
  assert.equal(formatTimeLeft(-1), 'less than 1 min left');
  assert.equal(formatTimeLeft(-48 * HOUR), 'less than 1 min left');
  assert.equal(formatTimeLeft(HOUR), '1 h left');
  assert.equal(formatTimeLeft(2 * HOUR), '2 h left');
  ok('formatTimeLeft renders hours/minutes and never goes negative');
}

/* ------------------------------------------------------ 12. restrictedAreas */

{
  // 11:00 AM MST on 2026-12-05.
  const now = Date.UTC(2026, 11, 5, 18, 0);

  const closingSoon = event({ id: 'soon', area_applied: 'Greens', products: [product(4)] });
  const closingLater = event({ id: 'later', area_applied: 'Fairways', products: [product(24)] });
  const alreadyOpen = event({
    id: 'open',
    application_date: '2026-12-01',
    area_applied: 'Tees',
    products: [product(24)],
  });
  const noRei = event({ id: 'no-rei', area_applied: 'Rough', products: [product(null)] });

  const list = restrictedAreas([closingLater, alreadyOpen, noRei, closingSoon], now);
  assert.equal(list.length, 2, 'only the still-closed areas are returned');
  assert.deepEqual(
    list.map((entry) => entry.event.id),
    ['soon', 'later'],
    'sorted by soonest clearMs first'
  );
  assert.equal(list[0].clock.clearLabel, 'Sat Dec 5, 12:00 PM MST');
  assert.equal(list[1].clock.clearLabel, 'Sun Dec 6, 8:00 AM MST');

  assert.deepEqual(restrictedAreas([noRei], now), [], 'an event with no clock is excluded');
  assert.deepEqual(restrictedAreas([], now), [], 'an empty list stays empty');
  assert.deepEqual(restrictedAreas(undefined, now), [], 'a missing list does not throw');

  // The banner's own time-left text, computed the way the page does it.
  assert.equal(formatTimeLeft(list[0].clock.clearMs - now), '1 h left');
  ok('restrictedAreas filters, sorts and drops events with no clock');
}

console.log(`\n${passed} reiClock tests passed`);
