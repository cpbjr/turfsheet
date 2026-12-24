/**
 * Today's date on the course, read from the course timezone.
 * Run: TZ=UTC node src/lib/courseDate.test.mjs
 *      TZ=Pacific/Kiritimati node src/lib/courseDate.test.mjs
 *
 * The course's day is the calendar day in its own zone. The browser clock and
 * the UTC date both disagree with it for part of every day, so neither one is
 * used here. Every result must be identical whatever the process TZ is.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    DEFAULT_COURSE_TIME_ZONE,
    courseTimeZone,
    todayInCourseTimeZone,
    headerDateLabel,
} from './courseDate.ts';

const BOISE = 'America/Boise';

test('the default zone is the course default', () => {
    assert.equal(DEFAULT_COURSE_TIME_ZONE, BOISE);
});

test('courseTimeZone passes a valid zone through, trimmed', () => {
    assert.equal(courseTimeZone('America/Boise'), 'America/Boise');
    assert.equal(courseTimeZone(' America/Boise '), 'America/Boise');
    assert.equal(courseTimeZone('Pacific/Guam'), 'Pacific/Guam');
});

test('courseTimeZone falls back when the value is missing, blank or not a zone', () => {
    assert.equal(courseTimeZone(null), BOISE);
    assert.equal(courseTimeZone(undefined), BOISE);
    assert.equal(courseTimeZone(''), BOISE);
    assert.equal(courseTimeZone('   '), BOISE);
    assert.equal(courseTimeZone('Mars/Phobos'), BOISE);
});

test('the day-boundary defect: the UTC date is not the course date', () => {
    const instant = new Date('2026-12-24T00:30:00Z');
    // Dec 23, 5:30 PM MST at the course. Dec 24 in UTC.
    assert.equal(instant.toISOString().slice(0, 10), '2026-12-24');
    assert.equal(todayInCourseTimeZone(BOISE, instant), '2026-12-23');
});

test('midday is the same day in both', () => {
    assert.equal(todayInCourseTimeZone(BOISE, new Date('2026-12-24T18:00:00Z')), '2026-12-24');
});

test('summer DST is followed', () => {
    // 11:30 PM MDT on July 3.
    assert.equal(todayInCourseTimeZone(BOISE, new Date('2026-07-04T05:30:00Z')), '2026-07-03');
});

test('the zone is followed, not hardcoded to Boise', () => {
    assert.equal(todayInCourseTimeZone('Pacific/Guam', new Date('2026-12-23T20:00:00Z')), '2026-12-24');
});

test('an invalid zone falls back to the course default in todayInCourseTimeZone', () => {
    assert.equal(todayInCourseTimeZone('Mars/Phobos', new Date('2026-12-24T00:30:00Z')), '2026-12-23');
    assert.equal(todayInCourseTimeZone(null, new Date('2026-12-24T00:30:00Z')), '2026-12-23');
});

test('the header label matches the shape the header shows today', () => {
    assert.equal(headerDateLabel(BOISE, new Date('2026-12-24T00:30:00Z')), 'Wed Dec 23, 2026');
});

test('the header label leaves the day unpadded', () => {
    assert.equal(headerDateLabel(BOISE, new Date('2026-01-01T18:00:00Z')), 'Thu Jan 1, 2026');
});

test('an invalid zone falls back to the course default in headerDateLabel', () => {
    assert.equal(headerDateLabel('Mars/Phobos', new Date('2026-12-24T00:30:00Z')), 'Wed Dec 23, 2026');
    assert.equal(headerDateLabel(null, new Date('2026-12-24T00:30:00Z')), 'Wed Dec 23, 2026');
});
