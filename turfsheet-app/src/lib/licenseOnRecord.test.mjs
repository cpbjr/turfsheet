/**
 * Contract tests for the license kept on the record and its flag.
 * Run: node src/lib/licenseOnRecord.test.mjs
 *
 * Card 1d copies the operator's license number and its status on the spray date
 * onto the record. These are the words the page and the printed log use for
 * those two values, including the expired-license flag (rule 1: a spray that
 * happened is never refused, so the flag is the whole enforcement).
 *
 * Pure: no browser, no Supabase, no jsPDF.
 */

import assert from 'node:assert/strict';
import {
  normalizeRecordedStatus,
  licenseOnRecord,
  licenseOnRecordCell,
  RECORDED_STATUSES,
} from './licenseOnRecord.ts';

let passed = 0;
function ok(name) {
  passed += 1;
  console.log(`  ok ${passed} - ${name}`);
}

/** An event shaped the way APPLICATION_SELECT hands one back. */
function event(overrides = {}) {
  return {
    id: 'e1',
    application_date: '2026-12-19',
    area_applied: 'Greens 1-9',
    license_number_on_record: null,
    license_status_on_record: null,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// normalizeRecordedStatus
// ---------------------------------------------------------------------------

assert.deepEqual([...RECORDED_STATUSES], ['valid', 'expired', 'unlicensed']);
ok('the three statuses are valid, expired and unlicensed');

assert.equal(normalizeRecordedStatus('valid'), 'valid');
assert.equal(normalizeRecordedStatus('expired'), 'expired');
assert.equal(normalizeRecordedStatus('unlicensed'), 'unlicensed');
assert.equal(normalizeRecordedStatus(' EXPIRED '), 'expired');
assert.equal(normalizeRecordedStatus('lapsed'), null);
assert.equal(normalizeRecordedStatus(null), null);
assert.equal(normalizeRecordedStatus(undefined), null);
assert.equal(normalizeRecordedStatus(''), null);
ok('a status is normalised case and space insensitively, and anything else is null');

// ---------------------------------------------------------------------------
// licenseOnRecord: the words for one record
// ---------------------------------------------------------------------------

const licensed = licenseOnRecord(
  event({ license_number_on_record: 'ID-PA-2381', license_status_on_record: 'valid' })
);
assert.equal(licensed.number, 'ID-PA-2381');
assert.equal(licensed.status, 'valid');
assert.equal(licensed.label, 'ID-PA-2381 — valid');
assert.equal(licensed.flag, null);
assert.equal(licensed.isExpired, false);
assert.equal(licensed.isUnlicensed, false);
assert.equal(licensed.copied, true);
ok('a valid license reads as its number and valid, with no flag');

const expired = licenseOnRecord(
  event({ license_number_on_record: 'ID-AP-3015', license_status_on_record: 'expired' })
);
assert.equal(expired.status, 'expired');
assert.equal(expired.label, 'ID-AP-3015 — expired');
assert.equal(expired.isExpired, true);
assert.equal(expired.isUnlicensed, false);
assert.equal(typeof expired.flag, 'string');
assert.match(expired.flag, /expired/i);
assert.match(expired.flag, /ID-AP-3015/);
assert.match(expired.flag, /2026-12-19/);
ok('an expired license carries a flag that names the license and the spray date');

const unlicensed = licenseOnRecord(event({ license_status_on_record: 'unlicensed' }));
assert.equal(unlicensed.number, null);
assert.equal(unlicensed.status, 'unlicensed');
assert.equal(unlicensed.label, 'no license on file');
assert.equal(unlicensed.isUnlicensed, true);
assert.equal(unlicensed.isExpired, false);
assert.match(unlicensed.flag, /no license on file/i);
ok('no license on file reads as unlicensed, with its own sentence');

const notCopied = licenseOnRecord(event());
assert.equal(notCopied.status, null);
assert.equal(notCopied.copied, false);
assert.equal(notCopied.label, 'not copied');
assert.equal(notCopied.flag, null);
assert.equal(notCopied.isExpired, false);
assert.equal(notCopied.isUnlicensed, false);
ok('a record written before card 1d reads as not copied, not as unlicensed');

const blankNumber = licenseOnRecord(
  event({ license_number_on_record: '   ', license_status_on_record: 'valid' })
);
assert.equal(blankNumber.number, null);
assert.equal(blankNumber.label, 'valid');
assert.equal(blankNumber.copied, true);
ok('a blank number does not print as an empty dash before the status');

const unknownStatus = licenseOnRecord(
  event({ license_number_on_record: 'ID-PA-1', license_status_on_record: 'lapsed' })
);
assert.equal(unknownStatus.status, null);
assert.equal(unknownStatus.number, 'ID-PA-1');
assert.equal(unknownStatus.label, 'ID-PA-1');
assert.equal(unknownStatus.flag, null);
ok('an unknown status is not invented; the number stands alone');

// ---------------------------------------------------------------------------
// licenseOnRecordCell: the printed and exported cell
// ---------------------------------------------------------------------------

assert.equal(
  licenseOnRecordCell(
    event({ license_number_on_record: 'ID-PA-2381', license_status_on_record: 'valid' })
  ),
  'ID-PA-2381 (valid)'
);
assert.equal(
  licenseOnRecordCell(
    event({ license_number_on_record: 'ID-PA-2381', license_status_on_record: 'expired' })
  ),
  'ID-PA-2381 (expired)'
);
assert.equal(
  licenseOnRecordCell(event({ license_status_on_record: 'unlicensed' })),
  'unlicensed'
);
assert.equal(licenseOnRecordCell(event()), '');
assert.equal(
  licenseOnRecordCell(
    event({ license_number_on_record: 'ID-PA-1', license_status_on_record: 'lapsed' })
  ),
  'ID-PA-1'
);
ok('the printed cell carries the number and the status, and is empty when nothing was copied');

console.log(`\n${passed} checks passed for licenseOnRecord`);
