/**
 * Contract tests for the license and credit rules on the Staff page.
 * Run: node src/lib/licenses.test.mjs
 *
 * The card asks for three of these in particular: the credit totals, the pace
 * warning, and the two-apprentice cap message. The rest pin the period rule the
 * Staff page prefills from, so the form cannot drift from the SQL.
 */

import assert from 'node:assert/strict';
import {
  APPRENTICE_CAP,
  apprenticeCapMessage,
  creditPace,
  creditsForLicense,
  formatCredits,
  formatDateLabel,
  licensePeriod,
  licenseSaveErrorMessage,
  licenseStatusInfo,
  rosterRows,
  supervisionCandidates,
  supervisionTallies,
  todayIso,
  totalCredits,
} from './licenses.ts';
import { buildApplicatorRosterHtml } from './applicatorRosterPrint.ts';

let passed = 0;
function ok(name) {
  passed += 1;
  console.log(`  ok ${passed} - ${name}`);
}

// ---------------------------------------------------------------------------
// The period rule: the same answers turfsheet.license_period() gives, checked
// against the demo seed and against the date arithmetic card 1a uses.
// ---------------------------------------------------------------------------

{
  assert.deepEqual(licensePeriod('professional', '2024-06-15'), {
    period_start: '2025-01-01',
    period_end: '2029-12-31',
    credits_required: 40,
  });
  ok('a professional license runs five years from the January 1 after issue, 40 credits');

  assert.deepEqual(licensePeriod('professional', '2025-01-05'), {
    period_start: '2026-01-01',
    period_end: '2030-12-31',
    credits_required: 40,
  });
  ok('the demo seed professional license issued 2025-01-05 runs to 2030-12-31');

  assert.deepEqual(licensePeriod('private', '2026-01-15'), {
    period_start: '2026-04-01',
    period_end: '2031-03-31',
    credits_required: 15,
  });
  assert.deepEqual(licensePeriod('private', '2026-05-20'), {
    period_start: '2027-04-01',
    period_end: '2032-03-31',
    credits_required: 15,
  });
  assert.deepEqual(licensePeriod('private', '2026-04-01'), {
    period_start: '2026-04-01',
    period_end: '2031-03-31',
    credits_required: 15,
  });
  ok('a private license starts at the first April 1 on or after issue, 15 credits');

  assert.deepEqual(licensePeriod('apprentice', '2026-01-10'), {
    period_start: '2026-01-10',
    period_end: '2028-01-10',
    credits_required: 0,
  });
  ok('an apprentice license runs two years from issue and needs no credits');

  assert.deepEqual(licensePeriod('apprentice', '2024-02-29'), {
    period_start: '2024-02-29',
    period_end: '2026-02-28',
    credits_required: 0,
  });
  ok('a February 29 issue date clamps to February 28, the way PostgreSQL does');

  assert.deepEqual(licensePeriod('professional', ''), {
    period_start: null,
    period_end: null,
    credits_required: 0,
  });
  assert.deepEqual(licensePeriod('nonsense', '2026-01-10'), {
    period_start: null,
    period_end: null,
    credits_required: 0,
  });
  ok('a missing date or an unknown type prefills nothing rather than guessing');

  assert.deepEqual(
    licensePeriod('PROFESSIONAL', '  2024-06-15 '),
    licensePeriod('professional', '2024-06-15')
  );
  ok('the type is trimmed and lower-cased, the way the SQL btrim()s it');
}

// ---------------------------------------------------------------------------
// Credit totals
// ---------------------------------------------------------------------------

{
  assert.equal(totalCredits([]), 0);
  assert.equal(totalCredits([null, undefined, '']), 0);
  ok('no credit rows is a total of zero');

  assert.equal(totalCredits([8, 6]), 14);
  assert.equal(totalCredits(['8.00', '6.00']), 14);
  ok('two whole credits add up, whether they arrive as numbers or as strings');

  assert.equal(totalCredits(['5.50', '4.25', '0.25']), 10);
  assert.equal(totalCredits([0.1, 0.2]), 0.3);
  ok('half credits add up without floating point dust');

  assert.equal(totalCredits(['nonsense', 6]), 6);
  ok('a credit value that is not a number adds nothing instead of poisoning the total');

  const rows = [
    { id: 1, license_id: 1, seminar_date: '2025-03-12', title: 'A', credits: '8.00' },
    { id: 2, license_id: 1, seminar_date: '2026-02-19', title: 'B', credits: '6.00' },
    { id: 3, license_id: 2, seminar_date: '2024-04-08', title: 'C', credits: '5.50' },
    { id: 4, license_id: '1', seminar_date: '2026-03-01', title: 'D', credits: '2.00' },
  ];
  const forOne = creditsForLicense(rows, 1);
  assert.equal(forOne.length, 3);
  assert.equal(totalCredits(forOne.map((row) => row.credits)), 16);
  ok('the total counts only the credits on the license, whichever type the id arrives as');

  assert.equal(formatCredits(14), '14');
  assert.equal(formatCredits(16.5), '16.5');
  assert.equal(formatCredits(26.666666), '26.67');
  ok('a credit total prints as people read it');
}

// ---------------------------------------------------------------------------
// The pace warning
// ---------------------------------------------------------------------------

{
  // 40 credits over 2025-01-01 to 2029-12-31 (1826 days). Standing on
  // 2025-07-02 is day 182, so an even pace is round(40 * 182 / 1826, 2) = 3.99.
  const paceInput = {
    period_start: '2025-01-01',
    period_end: '2029-12-31',
    credits_required: 40,
    today: '2025-07-02',
  };

  const none = creditPace({ ...paceInput, earned: 0 });
  assert.equal(none.status, 'behind');
  assert.equal(none.evenPace, 3.99);
  assert.equal(none.remaining, 40);
  assert.equal(none.warningReason, 'behind_pace');
  assert.match(none.warningMessage, /Behind pace: 0 of 40 credits earned/);
  assert.match(none.warningMessage, /even pace would be 3\.99/);
  ok('no credits against 40 behind an even pace warns, and says what the pace is');

  const ahead = creditPace({ ...paceInput, earned: 12 });
  assert.equal(ahead.status, 'on_pace');
  assert.equal(ahead.behindPace, false);
  assert.equal(ahead.endOfPeriod, false);
  assert.equal(ahead.warningMessage, null);
  ok('more credits than the even pace earns no warning');

  const complete = creditPace({ ...paceInput, earned: 40 });
  assert.equal(complete.status, 'complete');
  assert.equal(complete.warningMessage, null);
  assert.match(complete.summary, /Requirement met/);
  ok('a met requirement says so and never warns');

  // 180 days left, on the pace so far, but short of the requirement: the second
  // case the card names.
  const near = creditPace({
    period_start: '2025-01-01',
    period_end: '2025-12-30',
    credits_required: 40,
    earned: 40,
    today: '2025-07-03',
  });
  assert.equal(near.status, 'complete');
  assert.equal(near.warningMessage, null);
  ok('the 180 day rule never overrides a met requirement');

  const nearUnder = creditPace({
    period_start: '2025-01-01',
    period_end: '2025-12-30',
    credits_required: 40,
    earned: 39,
    today: '2025-07-03',
  });
  assert.equal(nearUnder.endOfPeriod, true);
  assert.equal(nearUnder.behindPace, false);
  assert.equal(nearUnder.warningReason, 'end_of_period');
  assert.match(nearUnder.warningMessage, /days left to earn 1 credits: 39 of 40 earned/);
  ok('under the requirement with 180 days left warns even when the pace was kept');

  const justOver180 = creditPace({
    period_start: '2025-01-01',
    period_end: '2026-01-01',
    credits_required: 40,
    earned: 39,
    today: '2025-07-03',
  });
  assert.equal(justOver180.daysLeft, 182);
  assert.equal(justOver180.endOfPeriod, false);
  assert.equal(justOver180.warningReason, null);
  ok('182 days out, on the pace and under the requirement, is not yet a warning');

  const both = creditPace({
    period_start: '2025-01-01',
    period_end: '2025-10-01',
    credits_required: 40,
    earned: 2,
    today: '2025-07-03',
  });
  assert.equal(both.warningReason, 'behind_pace_and_end');
  assert.match(both.warningMessage, /Behind pace with \d+ days left/);
  ok('behind the pace and near the end is one warning that says both');

  const apprentice = creditPace({
    period_start: '2026-01-10',
    period_end: '2028-01-10',
    credits_required: 0,
    earned: 0,
    today: '2027-12-31',
  });
  assert.equal(apprentice.status, 'not_required');
  assert.equal(apprentice.warningReason, null);
  assert.equal(apprentice.warningMessage, null);
  assert.match(apprentice.summary, /needs no credits/);
  ok('an apprentice license with no requirement never warns, even days before the end');

  const zeroWithDaysLeft = creditPace({
    period_start: '2026-01-01',
    period_end: '2026-06-01',
    credits_required: 0,
    earned: 0,
    today: '2026-05-30',
  });
  assert.equal(zeroWithDaysLeft.warningMessage, null);
  ok('the warning applies only when credits are required');

  const noDates = creditPace({
    period_start: null,
    period_end: null,
    credits_required: 40,
    earned: 0,
    today: '2026-01-01',
  });
  assert.equal(noDates.status, 'unknown_period');
  assert.equal(noDates.warningMessage, null);
  assert.match(noDates.summary, /period dates are missing/);
  ok('a license with no period dates reports that, and does not invent a pace');

  const before = creditPace({
    period_start: '2026-01-01',
    period_end: '2027-01-01',
    credits_required: 40,
    earned: 0,
    today: '2025-12-01',
  });
  assert.equal(before.elapsedDays, 0);
  assert.equal(before.evenPace, 0);
  assert.equal(before.warningMessage, null);
  ok('a period that has not started has no pace to be behind');

  const requiredFromString = creditPace({
    period_start: '2025-01-01',
    period_end: '2029-12-31',
    credits_required: '40',
    earned: 0,
    today: '2025-07-02',
  });
  assert.equal(requiredFromString.required, 40);
  assert.equal(requiredFromString.warningReason, 'behind_pace');
  ok('a requirement that arrives as a string counts the same');
}

// ---------------------------------------------------------------------------
// The two-apprentice cap message
// ---------------------------------------------------------------------------

{
  const message = apprenticeCapMessage('Gideon Marsh');
  assert.match(message, /^Gideon Marsh already supervises 2 apprentices/);
  assert.match(message, /The cap is 2/);
  assert.match(message, /end an existing supervision before adding another/);
  assert.equal(APPRENTICE_CAP, 2);
  ok('the cap message names the supervisor, the number and the way out');

  assert.match(apprenticeCapMessage(''), /^That supervising professional already supervises 2/);
  assert.match(apprenticeCapMessage(null), /^That supervising professional/);
  ok('an unknown supervisor still gets a readable sentence');

  const fromDatabase = licenseSaveErrorMessage(
    { code: '23514', message: 'staff 5 already supervises 2 apprentice(s) with unexpired licenses; the cap is 2' },
    'Gideon Marsh'
  );
  assert.equal(fromDatabase, message);
  ok('the database check_violation turns into the cap message, not the constraint text');

  const otherViolation = licenseSaveErrorMessage({
    code: '23514',
    message: 'new row for relation "applicator_licenses" violates check constraint "applicator_licenses_supervisor_only_apprentice_check"',
  });
  assert.match(otherViolation, /violates check constraint/);
  ok('a different check violation is passed through, not dressed up as the cap');

  const other = licenseSaveErrorMessage({ code: '42501', message: 'permission denied' });
  assert.equal(other, 'permission denied');
  ok('any other failure keeps the database message');
}

{
  const licenses = [
    { id: 1, staff_id: 1, license_type: 'professional', license_number: 'P1', issue_date: '2024-06-15' },
    { id: 2, staff_id: 2, license_type: 'professional', license_number: 'P2', issue_date: '2023-03-10' },
    { id: 5, staff_id: 6, license_type: 'apprentice', license_number: 'A1', issue_date: '2026-01-10', period_end: '2099-01-10', supervising_professional_id: 5 },
    { id: 6, staff_id: 7, license_type: 'apprentice', license_number: 'A2', issue_date: '2026-02-10', period_end: '2099-02-10', supervising_professional_id: 5 },
    { id: 7, staff_id: 3, license_type: 'apprentice', license_number: 'A3', issue_date: '2020-02-10', period_end: '2001-02-10', supervising_professional_id: 5 },
  ];
  const tallies = supervisionTallies(licenses, '2026-06-01');
  assert.equal(tallies['5'].count, 2);
  assert.equal(tallies['5'].atCap, true);
  ok('two unexpired apprentices under one professional is a full cap');

  const expiredIgnored = supervisionTallies(
    [
      { id: 8, staff_id: 3, license_type: 'apprentice', license_number: 'A4', issue_date: '2024-01-01', period_end: '2026-01-01', supervising_professional_id: 2 },
    ],
    '2026-06-01'
  );
  assert.equal(expiredIgnored['2'], undefined);
  ok('an apprentice whose license has ended does not count against the cap');
}

// ---------------------------------------------------------------------------
// Status, roster and the supervisor picker
// ---------------------------------------------------------------------------

{
  assert.equal(licenseStatusInfo('2026-06-02', '2026-06-01').status, 'valid');
  assert.equal(licenseStatusInfo('2026-06-02', '2026-06-01').label, '1 day left');
  assert.equal(licenseStatusInfo(null, '2026-06-01').status, 'unlicensed');
  const expired = licenseStatusInfo('2026-05-01', '2026-06-01');
  assert.equal(expired.status, 'expired');
  assert.equal(expired.daysLeft, -31);
  assert.match(expired.label, /expired 31 days ago/);
  assert.equal(formatDateLabel('2026-05-01'), '05/01/2026');
  assert.equal(formatDateLabel(null), 'not recorded');
  ok('a license says valid, expired or unlicensed the way the SQL function does');
  assert.equal(todayIso(new Date(2026, 0, 5, 23, 30)), '2026-01-05');
  ok('today is the local calendar day, not a UTC day that slipped');
}

{
  const staff = [
    { id: 1, name: 'Dale Prenner', role: 'Superintendent' },
    { id: 4, name: 'Renata Coyle', role: 'Applicator' },
    { id: 5, name: 'Gideon Marsh', role: 'Applicator' },
    { id: 6, name: 'Priya Ashdown', role: 'Apprentice Applicator' },
  ];
  const licenses = [
    { id: 1, staff_id: 1, license_type: 'professional', license_number: 'ID-PA-1001', categories: ['turf', 'aquatic'], issue_date: '2024-06-15', period_end: '2029-12-31' },
    { id: 4, staff_id: 5, license_type: 'professional', license_number: 'ID-PA-2381', categories: ['turf'], issue_date: '2025-11-01', period_end: '2030-12-31' },
    { id: 5, staff_id: 6, license_type: 'apprentice', license_number: 'ID-AP-3015', categories: ['turf'], issue_date: '2026-01-10', period_end: '2028-01-10', supervising_professional_id: 5 },
  ];

  const rows = rosterRows(licenses, staff, '2026-06-01');
  assert.equal(rows.length, 3);
  assert.equal(rows[0].name, 'Dale Prenner');
  assert.equal(rows[0].licenseType, 'Professional');
  assert.equal(rows[0].expiry, '12/31/2029');
  assert.equal(rows[0].supervisingProfessional, '');
  assert.equal(rows[1].name, 'Gideon Marsh');
  assert.equal(rows[2].name, 'Priya Ashdown');
  assert.equal(rows[2].supervisingProfessional, 'Gideon Marsh');
  assert.equal(rows[2].categories, 'turf');
  ok('the roster lists every licensed applicator with type, expiry and apprentice supervision');

  const withExpired = rosterRows(
    [{ id: 9, staff_id: 4, license_type: 'private', license_number: 'ID-PR-1', issue_date: '2015-01-01', period_end: '2020-12-31' }],
    staff,
    '2026-06-01'
  );
  assert.equal(withExpired[0].status, 'expired');
  ok('an expired license stays on the roster and is marked expired');

  const html = buildApplicatorRosterHtml({
    courseName: 'Pinecrest Hills Golf Club',
    rows,
    printedLabel: '06/01/2026',
    autoPrint: false,
  });
  assert.match(html, /Pinecrest Hills Golf Club/);
  assert.match(html, /ID-PA-1001/);
  assert.match(html, /Gideon Marsh/);
  assert.match(html, /Supervising professional/);
  assert.ok(!html.includes('window.print'), 'no auto print when autoPrint is false');
  assert.match(
    buildApplicatorRosterHtml({ courseName: 'X', rows, printedLabel: 'x', autoPrint: true }),
    /window\.print/
  );
  ok('the roster print document carries the rows and prints itself when asked');

  const empty = buildApplicatorRosterHtml({ courseName: 'X', rows: [], printedLabel: 'x' });
  assert.match(empty, /No licensed applicators on record\./);
  ok('an empty roster says so rather than printing a bare table');

  const candidates = supervisionCandidates(licenses, staff, 6);
  assert.deepEqual(candidates.map((person) => person.name), ['Dale Prenner', 'Gideon Marsh']);
  ok('the supervisor picker offers holders of a professional license, not the apprentice');

  const excluded = supervisionCandidates(licenses, staff, 5);
  assert.deepEqual(excluded.map((person) => person.name), ['Dale Prenner']);
  ok('the picker never offers the licensee themselves');
}

console.log(`\nPASS: ${passed} checks for licenses and credits`);
