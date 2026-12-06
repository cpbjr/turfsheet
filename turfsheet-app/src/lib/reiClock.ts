import type { PesticideApplicationProduct } from '../types';

/**
 * Restricted-entry interval clock, computed in the app.
 *
 * The course is in Boise, Idaho, so every wall-clock value here is
 * America/Boise (MST in winter, MDT in summer). An REI is a real number of
 * ELAPSED hours, not wall-clock hours: a spray that starts before a clock
 * change still clears after exactly `rei_hours` of real time.
 *
 * No SQL view and no migration backs this — the clear time is derived here.
 * Nothing in this module reads the current time: `now` is always passed in as
 * epoch milliseconds so the callers (and the tests) own the clock.
 *
 * Kept free of runtime imports so a plain `node src/lib/reiClock.test.mjs` can
 * import this file directly. The longest-REI rule is restated in
 * `longestReiHours` below and reiClock.test.mjs checks it against the real
 * `maxReiHours` from pesticideApplication.ts.
 */

const BOISE_TIME_ZONE = 'America/Boise';
const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;

/** `2026-12-05` */
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
/** 24-hour `HH:MM`, so 23:59 is valid and 25:99 / 8am are not. */
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

const partsFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: BOISE_TIME_ZONE,
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

const labelFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: BOISE_TIME_ZONE,
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
  timeZoneName: 'short',
});

/** The event fields this module needs. Real events carry more. */
export interface ReiClockEvent {
  application_date: string;
  application_time?: string | null;
  products?: Pick<PesticideApplicationProduct, 'rei_hours'>[] | null;
}

export interface ReiClock {
  /** Longest REI in the mix, in hours. Always > 0. */
  hours: number;
  /** Start of the application as epoch ms. */
  startMs: number;
  /** startMs + hours of real elapsed time. */
  clearMs: number;
  /** Boise wall-clock, e.g. "Sat Dec 5, 2:30 PM MST". */
  clearLabel: string;
  /** True when application_time was missing or malformed and 23:59 was used. */
  timeEstimated: boolean;
}

export interface ReiStatus {
  restricted: boolean;
  msLeft: number;
}

export interface RestrictedArea<E extends ReiClockEvent> {
  event: E;
  clock: ReiClock;
}

/** Wall-clock parts of an instant, as read in Boise. */
function boiseParts(instantMs: number): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
} {
  const parts = partsFormatter.formatToParts(new Date(instantMs));
  const value = (type: Intl.DateTimeFormatPartTypes): number => {
    const found = parts.find((part) => part.type === type)?.value ?? '0';
    return Number.parseInt(found, 10);
  };
  return {
    year: value('year'),
    month: value('month'),
    day: value('day'),
    hour: value('hour'),
    minute: value('minute'),
    second: value('second'),
  };
}

/**
 * Boise's UTC offset at an instant, in ms (negative: west of Greenwich).
 * Derived by reading the instant's wall clock and asking what UTC instant
 * would carry that same reading.
 */
function boiseOffsetMs(instantMs: number): number {
  const { year, month, day, hour, minute, second } = boiseParts(instantMs);
  const readingAsUtc = Date.UTC(year, month - 1, day, hour, minute, second);
  const wholeSecond = Math.floor(instantMs / 1000) * 1000;
  return readingAsUtc - wholeSecond;
}

/**
 * Boise wall-clock fields -> epoch ms.
 *
 * The offset is found by guessing (treating the wall clock as UTC) and then
 * correcting with the zone's real offset at that guess.
 *
 * Ambiguous time (the repeated 01:00-01:59 hour when clocks fall back): both
 * readings exist, and this returns the EARLIER one — the pre-transition (MDT)
 * occurrence. That is the conservative choice for a restriction: the area is
 * treated as closed for the longer of the two possibilities.
 *
 * Skipped time (the 02:00-02:59 hour when clocks spring forward): no reading
 * exists. The clock jumps forward by the gap, so 02:30 is treated as 03:30 MDT.
 * This branch is reachable only if a spray is recorded with a time the wall
 * clock never showed; the fallback to 23:59 covers the usual missing-time case.
 */
function boiseWallClockToMs(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number
): number {
  const guessMs = Date.UTC(year, month - 1, day, hour, minute);
  const firstOffset = boiseOffsetMs(guessMs);
  const firstCandidate = guessMs - firstOffset;
  if (boiseOffsetMs(firstCandidate) === firstOffset) return firstCandidate;

  const secondOffset = boiseOffsetMs(firstCandidate);
  const secondCandidate = guessMs - secondOffset;
  if (boiseOffsetMs(secondCandidate) === secondOffset) {
    return Math.min(firstCandidate, secondCandidate);
  }

  // Skipped local time: firstCandidate is the instant whose wall clock the
  // course actually read (shifted forward by the gap).
  return firstCandidate;
}

function formatClearLabel(instantMs: number): string {
  const parts = labelFormatter.formatToParts(new Date(instantMs));
  const value = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((part) => part.type === type)?.value ?? '';
  return (
    `${value('weekday')} ${value('month')} ${value('day')}, ` +
    `${value('hour')}:${value('minute')} ${value('dayPeriod')} ${value('timeZoneName')}`
  );
}

/** Longest REI in the mix; undefined when no product carries a number. */
function longestReiHours(
  products: Pick<PesticideApplicationProduct, 'rei_hours'>[] | null | undefined
): number | undefined {
  const hours = (products ?? [])
    .map((product) => product?.rei_hours)
    .filter((value): value is number => typeof value === 'number' && Number.isFinite(value));
  return hours.length === 0 ? undefined : Math.max(...hours);
}

/** Valid calendar date in `YYYY-MM-DD`, or null. */
function parseApplicationDate(value: string | null | undefined): {
  year: number;
  month: number;
  day: number;
} | null {
  const match = DATE_RE.exec(String(value ?? '').trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;

  // Rejects 2026-02-30 and friends: the parts must survive a calendar round trip.
  const probe = new Date(0);
  probe.setUTCFullYear(year, month - 1, day);
  probe.setUTCHours(0, 0, 0, 0);
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

/**
 * When the area may be re-entered, or null when there is nothing to enforce.
 *
 * Null means: no product carries an REI, the longest REI is 0 (no restriction
 * on the label), or the date is unusable. A missing product line never
 * contributes hours, and nothing is ever guessed.
 */
export function reiClearAt(event: ReiClockEvent | null | undefined): ReiClock | null {
  if (!event) return null;

  const date = parseApplicationDate(event.application_date);
  if (!date) return null;

  const hours = longestReiHours(event.products);
  if (hours === undefined || hours <= 0) return null;

  const rawTime = String(event.application_time ?? '').trim();
  const timeEstimated = !TIME_RE.test(rawTime);

  // A missing or malformed spray time falls back to 23:59 — the latest the
  // spray could have happened — so the area is never shown open too early.
  let hour = 23;
  let minute = 59;
  if (!timeEstimated) {
    const [rawHour, rawMinute] = rawTime.split(':');
    hour = Number(rawHour);
    minute = Number(rawMinute);
  }

  const startMs = boiseWallClockToMs(date.year, date.month, date.day, hour, minute);
  const clearMs = startMs + hours * HOUR_MS;

  return {
    hours,
    startMs,
    clearMs,
    clearLabel: formatClearLabel(clearMs),
    timeEstimated,
  };
}

/** Restricted while the clock has not reached clearMs. At clearMs it is open. */
export function reiStatus(clock: ReiClock, nowMs: number): ReiStatus {
  const msLeft = clock.clearMs - nowMs;
  return {
    restricted: nowMs < clock.clearMs,
    msLeft: msLeft > 0 ? msLeft : 0,
  };
}

/** "2 h 15 min left", "45 min left", "less than 1 min left". Never negative. */
export function formatTimeLeft(msLeft: number): string {
  const totalMinutes = Number.isFinite(msLeft) && msLeft > 0 ? Math.floor(msLeft / MINUTE_MS) : 0;
  if (totalMinutes < 1) return 'less than 1 min left';

  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes} min left`;
  if (minutes === 0) return `${hours} h left`;
  return `${hours} h ${minutes} min left`;
}

/**
 * Events still under restriction, soonest clear time first. Events with no
 * clock (no REI, 0 h REI, unusable date) are dropped rather than shown open.
 */
export function restrictedAreas<E extends ReiClockEvent>(
  events: readonly E[] | null | undefined,
  nowMs: number
): RestrictedArea<E>[] {
  const restricted: RestrictedArea<E>[] = [];
  for (const event of events ?? []) {
    const clock = reiClearAt(event);
    if (!clock) continue;
    if (!reiStatus(clock, nowMs).restricted) continue;
    restricted.push({ event, clock });
  }
  return restricted.sort((a, b) => a.clock.clearMs - b.clock.clearMs);
}
