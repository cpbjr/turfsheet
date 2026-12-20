/**
 * Licenses and credits: the timing law, the credit total, the pace warning, the
 * apprentice cap message and the roster rows. Pure, so the rules can be tested
 * under node without a browser or Supabase.
 *
 * The authority for a period is turfsheet.license_period() in SQL. The app
 * cannot call it -- card 1a granted EXECUTE to service_role only -- so
 * licensePeriod() mirrors it for the form, and licenses.test.mjs pins the same
 * dates the demo seed and the SQL function give. If the law changes, both move
 * together and the test is what notices.
 *
 * Dates are ISO YYYY-MM-DD strings throughout, never Date objects that crossed a
 * time zone. Today is passed in wherever it matters, so a test can stand at any
 * date and the page can stand at the course's date.
 */

export type LicenseType = 'professional' | 'apprentice' | 'private';
export type CreditWarningReason = 'behind_pace' | 'end_of_period' | 'behind_pace_and_end';
export type CreditStatus =
  | 'not_required'
  | 'complete'
  | 'on_pace'
  | 'behind'
  | 'unknown_period';

export const LICENSE_TYPES: { value: LicenseType; label: string }[] = [
  { value: 'professional', label: 'Professional' },
  { value: 'apprentice', label: 'Apprentice' },
  { value: 'private', label: 'Private' },
];

/** The three kinds a photo draft can be, matching the CHECK in the migration. */
export type PhotoDraftKind = 'card' | 'certificate' | 'training_sheet';

export interface LicensePeriod {
  period_start: string | null;
  period_end: string | null;
  credits_required: number;
}

/** The subset of turfsheet.applicator_licenses the page reads. */
export interface LicenseRowLike {
  id: number | string;
  staff_id: number | string;
  license_type: string;
  license_number: string;
  categories?: string[] | null;
  issue_date: string;
  period_start?: string | null;
  period_end?: string | null;
  credits_required?: number | string | null;
  supervising_professional_id?: number | string | null;
  card_photo?: string | null;
}

/** The subset of turfsheet.license_credits the page reads. */
export interface CreditRowLike {
  id: number | string;
  license_id: number | string;
  seminar_date: string;
  title: string;
  sponsor?: string | null;
  credits?: number | string | null;
  certificate_photo?: string | null;
}

export interface StaffNameLike {
  id: number | string;
  name: string;
  role?: string | null;
}

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------

const DAY_MS = 24 * 60 * 60 * 1000;

interface Parts {
  year: number;
  month: number; // 1-12
  day: number;
}

function parseIso(value: string | null | undefined): Parts | null {
  const text = String(value ?? '').trim();
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { year, month, day };
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function formatIso(parts: Parts): string {
  return `${String(parts.year).padStart(4, '0')}-${pad2(parts.month)}-${pad2(parts.day)}`;
}

/** Whole days from UTC midnight of one date to UTC midnight of another. */
function daysBetween(fromIso: string, toIso: string): number {
  const from = parseIso(fromIso);
  const to = parseIso(toIso);
  if (!from || !to) return 0;
  const a = Date.UTC(from.year, from.month - 1, from.day);
  const b = Date.UTC(to.year, to.month - 1, to.day);
  return Math.round((b - a) / DAY_MS);
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * The date `years` later, the way PostgreSQL's `date + interval 'n years'`
 * lands: February 29 clamps to February 28 in a year without it, rather than
 * spilling into March the way a JavaScript Date would.
 */
function addYearsClamped(iso: string, years: number): string {
  const parts = parseIso(iso);
  if (!parts) return iso;
  const year = parts.year + years;
  const day = Math.min(parts.day, daysInMonth(year, parts.month));
  return formatIso({ year, month: parts.month, day });
}

/** The day before an ISO date. */
function dayBefore(iso: string): string {
  const parts = parseIso(iso);
  if (!parts) return iso;
  const d = new Date(Date.UTC(parts.year, parts.month - 1, parts.day) - DAY_MS);
  return formatIso({
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
  });
}

/** Today at the course, as ISO YYYY-MM-DD. Tests and callers pass their own. */
export function todayIso(now: Date = new Date()): string {
  return formatIso({
    year: now.getFullYear(),
    month: now.getMonth() + 1,
    day: now.getDate(),
  });
}

/** A stored date as people read it: 03/12/2025. Blank stays blank. */
export function formatDateLabel(value: string | null | undefined): string {
  const parts = parseIso(value);
  if (!parts) return 'not recorded';
  return `${pad2(parts.month)}/${pad2(parts.day)}/${parts.year}`;
}

/**
 * The current period for a license type and issue date, mirroring
 * turfsheet.license_period():
 * - professional: January 1 after the issue date, five years, 40 credits.
 * - private: the first April 1 on or after the issue date, five years, 15.
 * - apprentice: the issue date, two years, 0 credits.
 * An unknown type or a missing issue date comes back with null dates and zero
 * credits, which the form shows as unset rather than guessing.
 */
export function licensePeriod(
  licenseType: string | null | undefined,
  issueDate: string | null | undefined
): LicensePeriod {
  const type = String(licenseType ?? '').trim().toLowerCase();
  const issue = parseIso(issueDate);
  if (!issue) return { period_start: null, period_end: null, credits_required: 0 };

  if (type === 'professional') {
    const start = formatIso({ year: issue.year + 1, month: 1, day: 1 });
    return {
      period_start: start,
      period_end: dayBefore(addYearsClamped(start, 5)),
      credits_required: 40,
    };
  }

  if (type === 'private') {
    let start = formatIso({ year: issue.year, month: 4, day: 1 });
    if (start < formatIso(issue)) {
      start = formatIso({ year: issue.year + 1, month: 4, day: 1 });
    }
    return {
      period_start: start,
      period_end: dayBefore(addYearsClamped(start, 5)),
      credits_required: 15,
    };
  }

  if (type === 'apprentice') {
    return {
      period_start: formatIso(issue),
      period_end: addYearsClamped(formatIso(issue), 2),
      credits_required: 0,
    };
  }

  return { period_start: null, period_end: null, credits_required: 0 };
}

// ---------------------------------------------------------------------------
// License status
// ---------------------------------------------------------------------------

export type LicenseStatus = 'valid' | 'expired' | 'unlicensed';

export interface LicenseStatusInfo {
  status: LicenseStatus;
  daysLeft: number | null;
  label: string;
}

/**
 * The status of one license on a date, mirroring turfsheet.license_status(). A
 * missing period end is unlicensed, on or before the period end is valid, after
 * it is expired. The label says how long is left, so nobody has to subtract.
 */
export function licenseStatusInfo(
  periodEnd: string | null | undefined,
  today: string = todayIso()
): LicenseStatusInfo {
  if (!parseIso(periodEnd)) {
    return { status: 'unlicensed', daysLeft: null, label: 'no period on record' };
  }
  const end = String(periodEnd).slice(0, 10);
  const daysLeft = daysBetween(today, end);
  if (daysLeft < 0) {
    const overdue = Math.abs(daysLeft);
    return {
      status: 'expired',
      daysLeft,
      label: `expired ${overdue} day${overdue === 1 ? '' : 's'} ago`,
    };
  }
  if (daysLeft === 0) {
    return { status: 'valid', daysLeft, label: 'expires today' };
  }
  return {
    status: 'valid',
    daysLeft,
    label: `${daysLeft} day${daysLeft === 1 ? '' : 's'} left`,
  };
}

// ---------------------------------------------------------------------------
// Credits
// ---------------------------------------------------------------------------

/**
 * The running total for one license. Postgres hands numeric back as a string, so
 * both shapes are accepted. A blank, a null or a value that is not a number
 * counts as zero: a credit row with no credits adds nothing, and the row is
 * still visible in the list for someone to fix.
 */
export function totalCredits(credits: (number | string | null | undefined)[]): number {
  const total = credits.reduce<number>((sum, value) => {
    if (value === null || value === undefined || value === '') return sum;
    const parsed = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(parsed) ? sum + parsed : sum;
  }, 0);
  return Math.round(total * 100) / 100;
}

/** Credits on the rows that belong to one license. */
export function creditsForLicense(
  creditRows: CreditRowLike[],
  licenseId: number | string
): CreditRowLike[] {
  const wanted = String(licenseId);
  return creditRows.filter((row) => String(row.license_id) === wanted);
}

/** A credit total as people read it: 14.5, not 14.500000001. */
export function formatCredits(value: number): string {
  return String(Math.round(value * 100) / 100);
}

export interface CreditPaceInput {
  period_start?: string | null;
  period_end?: string | null;
  credits_required?: number | string | null;
  earned: number;
  today?: string;
}

export interface CreditPace {
  status: CreditStatus;
  required: number;
  earned: number;
  remaining: number;
  periodDays: number | null;
  elapsedDays: number | null;
  evenPace: number | null;
  daysLeft: number | null;
  behindPace: boolean;
  endOfPeriod: boolean;
  warningReason: CreditWarningReason | null;
  warningMessage: string | null;
  summary: string;
}

/**
 * The credits picture for one license on a date.
 *
 * The requirement is the whole period's credits. The even pace is the share of
 * that requirement the elapsed days have earned so far:
 * round(required * elapsed / periodDays, 2), the same arithmetic card 1b uses
 * for credits.behind.pace, so the page and the reminder agree.
 *
 * The warning fires in two cases the card names. Behind an even pace is one.
 * Under the requirement with 180 days or fewer left is the other, which catches
 * a license that kept pace and then stopped. It never fires when the requirement
 * is zero: an apprentice license has nothing to earn, so it has nothing to be
 * behind on.
 */
export function creditPace(input: CreditPaceInput): CreditPace {
  const today = input.today ?? todayIso();
  const parsedRequired =
    input.credits_required === null || input.credits_required === undefined
      ? 0
      : Number(input.credits_required);
  const required = Number.isFinite(parsedRequired) ? parsedRequired : 0;
  const earned = Math.round((Number.isFinite(input.earned) ? input.earned : 0) * 100) / 100;
  const remaining = Math.max(0, Math.round((required - earned) * 100) / 100);

  const base = {
    required,
    earned,
    remaining,
    periodDays: null as number | null,
    elapsedDays: null as number | null,
    evenPace: null as number | null,
    daysLeft: null as number | null,
    behindPace: false,
    endOfPeriod: false,
    warningReason: null as CreditWarningReason | null,
    warningMessage: null as string | null,
  };

  if (required <= 0) {
    return {
      ...base,
      status: 'not_required',
      summary:
        earned > 0
          ? `${formatCredits(earned)} credits recorded. This license needs none.`
          : 'This license needs no credits.',
    };
  }

  if (earned >= required) {
    return {
      ...base,
      status: 'complete',
      summary: `${formatCredits(earned)} of ${formatCredits(required)} credits earned. Requirement met.`,
    };
  }

  const start = parseIso(input.period_start);
  const end = parseIso(input.period_end);
  if (!start || !end) {
    return {
      ...base,
      status: 'unknown_period',
      summary: `${formatCredits(earned)} of ${formatCredits(required)} credits earned. The period dates are missing, so no pace can be worked out.`,
    };
  }

  const startIso = formatIso(start);
  const endIso = formatIso(end);
  const periodDays = daysBetween(startIso, endIso);
  const rawElapsed = daysBetween(startIso, today);
  const elapsedDays = Math.min(Math.max(rawElapsed, 0), periodDays);
  const evenPace =
    periodDays > 0 ? Math.round(required * elapsedDays * 100 / periodDays) / 100 : 0;
  const daysLeft = daysBetween(today, endIso);

  const behindPace = earned < evenPace;
  const endOfPeriod = daysLeft <= 180;

  let warningReason: CreditWarningReason | null = null;
  let warningMessage: string | null = null;

  if (behindPace && endOfPeriod) {
    warningReason = 'behind_pace_and_end';
    warningMessage = `Behind pace with ${Math.max(0, daysLeft)} days left: ${formatCredits(earned)} of ${formatCredits(required)} credits earned, ${formatCredits(remaining)} to go.`;
  } else if (behindPace) {
    warningReason = 'behind_pace';
    warningMessage = `Behind pace: ${formatCredits(earned)} of ${formatCredits(required)} credits earned. An even pace would be ${formatCredits(evenPace)} by now.`;
  } else if (endOfPeriod) {
    warningReason = 'end_of_period';
    warningMessage = `${Math.max(0, daysLeft)} days left to earn ${formatCredits(remaining)} credits: ${formatCredits(earned)} of ${formatCredits(required)} earned.`;
  }

  return {
    ...base,
    status: behindPace ? 'behind' : 'on_pace',
    periodDays,
    elapsedDays,
    evenPace,
    daysLeft,
    behindPace,
    endOfPeriod,
    warningReason,
    warningMessage,
    summary: `${formatCredits(earned)} of ${formatCredits(required)} credits earned. An even pace would be ${formatCredits(evenPace)}.`,
  };
}

// ---------------------------------------------------------------------------
// The apprentice supervision cap
// ---------------------------------------------------------------------------

/** How many unexpired apprentices one professional may supervise (card 1a). */
export const APPRENTICE_CAP = 2;

/**
 * What the page says when the database refuses a third apprentice. The database
 * raises check_violation on the trigger, so this turns a 23514 into the sentence
 * a person needs instead of the raw constraint text. It names the supervisor
 * when the page knows which one it tried.
 */
export function apprenticeCapMessage(supervisorName?: string | null): string {
  const name = String(supervisorName ?? '').trim();
  const who = name === '' ? 'That supervising professional' : name;
  return `${who} already supervises ${APPRENTICE_CAP} apprentices with unexpired licenses. The cap is ${APPRENTICE_CAP}, so end an existing supervision before adding another.`;
}

/** Whether a save failure is the cap, and what to say about it. */
export function licenseSaveErrorMessage(
  error: unknown,
  supervisorName?: string | null
): string {
  const code = (error as { code?: string } | null)?.code;
  const message = (error as { message?: string } | null)?.message ?? '';
  if (code === '23514' && /cap is 2/i.test(message)) {
    return apprenticeCapMessage(supervisorName);
  }
  if (code === '23514') {
    return message || 'The database refused that license row.';
  }
  return message || 'The license was not saved.';
}

export interface SupervisionTally {
  staff_id: string;
  count: number;
  atCap: boolean;
}

/**
 * How many unexpired apprentices each supervising professional already has,
 * counted the way the trigger counts: an apprentice row with a supervisor whose
 * period end is today or later. Used to word the supervisor picker before a save
 * is refused, never to replace the trigger.
 */
export function supervisionTallies(
  licenses: LicenseRowLike[],
  today: string = todayIso()
): Record<string, SupervisionTally> {
  const tallies: Record<string, SupervisionTally> = {};
  for (const license of licenses) {
    if (String(license.license_type).toLowerCase() !== 'apprentice') continue;
    const supervisor = license.supervising_professional_id;
    if (supervisor === null || supervisor === undefined) continue;
    const end = parseIso(license.period_end);
    if (!end) continue;
    if (daysBetween(today, String(license.period_end).slice(0, 10)) < 0) continue;
    const key = String(supervisor);
    const current = tallies[key] ?? { staff_id: key, count: 0, atCap: false };
    current.count += 1;
    current.atCap = current.count >= APPRENTICE_CAP;
    tallies[key] = current;
  }
  return tallies;
}

// ---------------------------------------------------------------------------
// The roster an ISDA request needs
// ---------------------------------------------------------------------------

export interface RosterRow {
  name: string;
  role: string;
  licenseType: string;
  licenseNumber: string;
  categories: string;
  expiry: string;
  status: LicenseStatus;
  daysLeft: number | null;
  supervisingProfessional: string;
}

function staffNameLookup(staff: StaffNameLike[]): Record<string, StaffNameLike> {
  const byId: Record<string, StaffNameLike> = {};
  for (const person of staff) byId[String(person.id)] = person;
  return byId;
}

function licenseTypeLabel(type: string | null | undefined): string {
  const match = LICENSE_TYPES.find((entry) => entry.value === String(type ?? '').toLowerCase());
  return match ? match.label : String(type ?? '');
}

/**
 * One row per licensed applicator, in the order the roster is read: by license
 * type (professional, apprentice, private), then by name. The supervising
 * professional is named only for an apprentice, because that is the only kind
 * that has one.
 */
export function rosterRows(
  licenses: LicenseRowLike[],
  staff: StaffNameLike[],
  today: string = todayIso()
): RosterRow[] {
  const people = staffNameLookup(staff);
  const order: Record<string, number> = { professional: 0, apprentice: 1, private: 2 };

  return licenses
    .map((license) => {
      const person = people[String(license.staff_id)];
      const status = licenseStatusInfo(license.period_end, today);
      const supervisorId = license.supervising_professional_id;
      const supervisor =
        String(license.license_type).toLowerCase() === 'apprentice' &&
        supervisorId !== null &&
        supervisorId !== undefined
          ? people[String(supervisorId)]?.name ?? 'not recorded'
          : '';
      const categories = Array.isArray(license.categories) ? license.categories : [];
      return {
        name: person?.name ?? `staff ${license.staff_id}`,
        role: person?.role ?? '',
        licenseType: licenseTypeLabel(license.license_type),
        licenseNumber: license.license_number ?? '',
        categories: categories.filter(Boolean).join(', '),
        expiry: license.period_end ? formatDateLabel(license.period_end) : 'not recorded',
        status: status.status,
        daysLeft: status.daysLeft,
        supervisingProfessional: supervisor,
      };
    })
    .sort((a, b) => {
      const byType =
        (order[String(a.licenseType).toLowerCase()] ?? 9) -
        (order[String(b.licenseType).toLowerCase()] ?? 9);
      if (byType !== 0) return byType;
      return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    });
}

/** The person a supervising professional dropdown should offer: holders of a
 * professional license, named, without the licensee themselves. */
export function supervisionCandidates(
  licenses: LicenseRowLike[],
  staff: StaffNameLike[],
  licenseeStaffId: number | string
): StaffNameLike[] {
  const people = staffNameLookup(staff);
  const seen = new Set<string>();
  const candidates: StaffNameLike[] = [];
  for (const license of licenses) {
    if (String(license.license_type).toLowerCase() !== 'professional') continue;
    const key = String(license.staff_id);
    if (key === String(licenseeStaffId)) continue;
    if (seen.has(key)) continue;
    const person = people[key];
    if (!person) continue;
    seen.add(key);
    candidates.push(person);
  }
  return candidates.sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
  );
}
