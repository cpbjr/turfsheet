/**
 * The license kept on the record, in words.
 *
 * Card 1d copies the operator's license number and its status on the spray date
 * onto `pesticide_applications` once, and never rewrites them. This module turns
 * those two stored values into the label the page and the printed log show, and
 * into the flag that makes an expired or absent license visible.
 *
 * The six rules say a spray that happened is never refused, so nothing here can
 * block a save. The flag is the whole enforcement: the record says expired, and
 * a person reading the record sees why.
 *
 * Pure: no browser, no Supabase. The trigger behind these values is
 * `turfsheet.copy_license_on_record()` in
 * supabase/migrations/20261221000300_license_on_record_settings.sql.
 */

/** The three values the database check allows in license_status_on_record. */
export const RECORDED_STATUSES = ['valid', 'expired', 'unlicensed'] as const;

export type RecordedStatus = (typeof RECORDED_STATUSES)[number];

/** The subset of a record this module reads. Loosely typed on purpose. */
export interface LicenseOnRecordSource {
  application_date?: string | null;
  license_number_on_record?: string | null;
  license_status_on_record?: string | null;
}

export interface LicenseOnRecord {
  /** The copied number, trimmed, or null when none was copied. */
  number: string | null;
  /** The copied status, or null when nothing was copied or the value is unknown. */
  status: RecordedStatus | null;
  /** One line for the page and the detail panel. */
  label: string;
  /** The sentence that explains an expired or absent license, else null. */
  flag: string | null;
  isExpired: boolean;
  isUnlicensed: boolean;
  /** True when a status was copied at all, whatever it says. */
  copied: boolean;
}

/**
 * A stored status, normalised. Postgres hands text back as it was written, so
 * case and stray spaces are tolerated. Anything the check constraint does not
 * allow is null: an unknown status is not guessed into one of the three.
 */
export function normalizeRecordedStatus(value: unknown): RecordedStatus | null {
  if (typeof value !== 'string') return null;
  const text = value.trim().toLowerCase();
  return (RECORDED_STATUSES as readonly string[]).includes(text)
    ? (text as RecordedStatus)
    : null;
}

function trimmedNumber(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  return text === '' ? null : text;
}

function dateLabel(value: unknown): string {
  const text = typeof value === 'string' ? value.trim() : '';
  return text === '' ? 'the application date' : text;
}

function labelFor(number: string | null, status: RecordedStatus | null): string {
  if (status === 'unlicensed') {
    return number === null ? 'no license on file' : `${number} — unlicensed`;
  }
  if (number !== null && status !== null) return `${number} — ${status}`;
  if (number !== null) return number;
  if (status !== null) return status;
  // Every record written before card 1d. It holds no opinion, and saying
  // "unlicensed" for it would be a claim the record does not make.
  return 'not copied';
}

function flagFor(
  number: string | null,
  status: RecordedStatus | null,
  applicationDate: unknown
): string | null {
  const when = dateLabel(applicationDate);
  if (status === 'expired') {
    return number === null
      ? `Expired license: the license on file did not cover ${when}. The record stands, because a spray that happened is never refused.`
      : `Expired license: ${number} was not valid on ${when}. The record stands, because a spray that happened is never refused.`;
  }
  if (status === 'unlicensed') {
    return `No license on file for the operator on ${when}. The record stands, because a spray that happened is never refused.`;
  }
  return null;
}

/** What the page and the printed log say about one record's copied license. */
export function licenseOnRecord(source: LicenseOnRecordSource | null | undefined): LicenseOnRecord {
  const number = trimmedNumber(source?.license_number_on_record);
  const status = normalizeRecordedStatus(source?.license_status_on_record);
  const copied = status !== null;

  return {
    number,
    status,
    label: labelFor(number, status),
    flag: flagFor(number, status, source?.application_date),
    isExpired: status === 'expired',
    isUnlicensed: status === 'unlicensed',
    copied,
  };
}

/**
 * One cell for the printed log and the raw export: the number with its status in
 * brackets, "unlicensed" when there was no license, and an empty string when the
 * record predates card 1d. The printed log fills the empty case with "--" the way
 * it fills every other blank, so this function stays free of print punctuation.
 */
export function licenseOnRecordCell(source: LicenseOnRecordSource | null | undefined): string {
  const number = trimmedNumber(source?.license_number_on_record);
  const status = normalizeRecordedStatus(source?.license_status_on_record);

  if (number !== null && status !== null) return `${number} (${status})`;
  if (number !== null) return number;
  if (status === 'unlicensed') return 'unlicensed';
  if (status !== null) return status;
  return '';
}
