/**
 * The Settings form: the rules held before a save, and the mapping between the
 * `turfsheet.course_settings` row and the form. Pure, so the rules can be
 * tested under node without a browser or Supabase.
 *
 * Course fields now live in the database (one row, id 1). The values here are
 * strings because that is what an input holds; `formToCourseSettingsUpdate`
 * turns them back into the column types on the way out.
 */

import { HOLE_COUNT_OPTIONS } from './holeSurfaces.ts';

/** The lowest retention the schema accepts, from the check constraint. */
export const MIN_RETENTION_YEARS = 2;

const DEFAULT_TIMEZONE = 'America/Boise';
const DEFAULT_NUDGE_TIME = '16:00';
const DEFAULT_RETENTION = 3;
const DEFAULT_HOLE_COUNT = 18;
const DEFAULT_WATER_RATE = 40;

/**
 * The inventory permission defaults, matching the column defaults in migration
 * 20261224000000. They fill the screen before the course row has been read, and
 * they are only a default: the database policy is what decides.
 */
export const DEFAULT_INVENTORY_RECEIVE_ROLES: string[] = [
  'Superintendant',
  'Assistant Superintendant',
  'Mechanic',
  'Senior Staff Member',
  'Staff Member',
  'Temporary Staff Member',
];

/** There is no admin role. The superintendent and assistant superintendent correct. */
export const DEFAULT_INVENTORY_CORRECT_ROLES: string[] = [
  'Superintendant',
  'Assistant Superintendant',
];

/** Where mix left in the tank can go. The course words these its own way. */
export const DEFAULT_LEFTOVER_DESTINATIONS: string[] = [
  'keep for the next spray',
  'rough',
  'driving range',
  'other',
];

/** What the form holds. Coordinates and numbers stay text until save. */
export interface CourseSettingsForm {
  course_name: string;
  street_address: string;
  city: string;
  state: string;
  postal_code: string;
  legal_description: string;
  latitude: string;
  longitude: string;
  timezone: string;
  retention_years: string;
  hole_count: string;
  water_rate_gal_per_acre: string;
  eod_nudge_time: string;
  equipment_defaults: Record<string, string>;
}

/** The subset of the database row this module reads. Loosely typed on purpose. */
export interface CourseSettingsRowLike {
  course_name?: string | null;
  street_address?: string | null;
  city?: string | null;
  state?: string | null;
  postal_code?: string | null;
  legal_description?: string | null;
  latitude?: number | string | null;
  longitude?: number | string | null;
  timezone?: string | null;
  retention_years?: number | null;
  hole_count?: number | null;
  water_rate_gal_per_acre?: number | string | null;
  eod_nudge_time?: string | null;
  equipment_defaults?: Record<string, string> | null;
  /** Staff roles that may receive product. Absent falls back to the defaults. */
  inventory_receive_roles?: string[] | null;
  /** Staff roles that may record a shed count. */
  inventory_correct_roles?: string[] | null;
  /** Where leftover mix can go. */
  leftover_destinations?: string[] | null;
}

/**
 * The inventory half of the course row, with the column defaults filled in.
 *
 * Only a list the course actually set replaces a default, and an empty list is
 * a course answer too: it means nobody holds that permission. The screen uses
 * this to hide a button it knows the database would refuse anyway.
 */
export interface InventorySettings {
  receiveRoles: string[];
  correctRoles: string[];
  leftoverDestinations: string[];
}

function roleListOr(value: unknown, fallback: string[]): string[] {
  if (!Array.isArray(value)) return fallback;
  return value.filter((entry): entry is string => typeof entry === 'string');
}

/** The inventory permission lists, defaults filled in. */
export function inventorySettings(
  row: CourseSettingsRowLike | null | undefined
): InventorySettings {
  return {
    receiveRoles: roleListOr(row?.inventory_receive_roles, DEFAULT_INVENTORY_RECEIVE_ROLES),
    correctRoles: roleListOr(row?.inventory_correct_roles, DEFAULT_INVENTORY_CORRECT_ROLES),
    leftoverDestinations: roleListOr(
      row?.leftover_destinations,
      DEFAULT_LEFTOVER_DESTINATIONS
    ),
  };
}

export interface CourseSettingsUpdate {
  course_name: string;
  street_address: string | null;
  city: string | null;
  state: string | null;
  postal_code: string | null;
  legal_description: string | null;
  latitude: number | null;
  longitude: number | null;
  timezone: string;
  retention_years: number;
  hole_count: number;
  water_rate_gal_per_acre: number;
  eod_nudge_time: string;
  equipment_defaults: Record<string, string>;
}

export interface ValidateOptions {
  /** The state's `retention_min_years`, when it is loaded. */
  stateMinRetention?: number;
}

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

function trimmed(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * The list of plain messages to show on the page. An empty list means the form
 * may be saved; the page does not call save otherwise.
 */
export function validateCourseSettings(
  form: CourseSettingsForm,
  opts: ValidateOptions = {}
): string[] {
  const messages: string[] = [];

  if (trimmed(form.course_name) === '') {
    messages.push('Course name is required.');
  }

  // The floor is the schema floor raised by the state minimum when it is known.
  const floor = Math.max(
    MIN_RETENTION_YEARS,
    Number.isFinite(opts.stateMinRetention) && (opts.stateMinRetention as number) > 0
      ? Math.trunc(opts.stateMinRetention as number)
      : MIN_RETENTION_YEARS
  );
  const retentionRaw = trimmed(form.retention_years);
  if (!/^\d+$/.test(retentionRaw)) {
    messages.push(`Retention must be a whole number of years, at least ${floor}.`);
  } else if (Number(retentionRaw) < floor) {
    messages.push(`Retention must be at least ${floor} years.`);
  }

  // Both coordinates or neither. A half pair would place the course at 0.
  const latRaw = trimmed(form.latitude);
  const lonRaw = trimmed(form.longitude);
  if ((latRaw === '') !== (lonRaw === '')) {
    messages.push('Enter both latitude and longitude, or neither.');
  } else if (latRaw !== '' && lonRaw !== '') {
    const lat = Number(latRaw);
    const lon = Number(lonRaw);
    if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
      messages.push('Latitude must be a number between -90 and 90.');
    }
    if (!Number.isFinite(lon) || lon < -180 || lon > 180) {
      messages.push('Longitude must be a number between -180 and 180.');
    }
  }

  const holeCountRaw = trimmed(form.hole_count);
  if (!/^\d+$/.test(holeCountRaw) || !(HOLE_COUNT_OPTIONS as readonly number[]).includes(Number(holeCountRaw))) {
    messages.push('Hole count must be 9, 18 or 27.');
  }

  // numeric(6,2): greater than 0, two decimal places at most, top 9999.99.
  const waterRateRaw = trimmed(form.water_rate_gal_per_acre);
  const waterRate = Number(waterRateRaw);
  if (
    waterRateRaw === '' ||
    !Number.isFinite(waterRate) ||
    waterRate < 0.01 ||
    waterRate > 9999.99 ||
    Math.abs(waterRate * 100 - Math.round(waterRate * 100)) > 1e-9
  ) {
    messages.push('Water rate must be a number from 0.01 to 9999.99 gallons per acre.');
  }

  if (!TIME_PATTERN.test(trimmed(form.eod_nudge_time))) {
    messages.push('The end-of-day nudge time must be a time in HH:MM form.');
  }

  if (trimmed(form.timezone) === '') {
    messages.push('Timezone is required.');
  }

  return messages;
}

/** `16:00:00` (a Postgres time) into `16:00` for a time input. */
function timeToInput(value: unknown): string {
  const text = trimmed(value);
  if (text === '') return DEFAULT_NUDGE_TIME;
  const match = text.match(/^([01]\d|2[0-3]):[0-5]\d/);
  return match ? match[0] : DEFAULT_NUDGE_TIME;
}

function numberToInput(value: unknown): string {
  if (value === null || value === undefined || value === '') return '';
  return String(value);
}

/** The database row into the form. A missing row gives the column defaults. */
export function courseSettingsToForm(row: CourseSettingsRowLike | null | undefined): CourseSettingsForm {
  if (!row) {
    return {
      course_name: '',
      street_address: '',
      city: '',
      state: '',
      postal_code: '',
      legal_description: '',
      latitude: '',
      longitude: '',
      timezone: DEFAULT_TIMEZONE,
      retention_years: String(DEFAULT_RETENTION),
      hole_count: String(DEFAULT_HOLE_COUNT),
      water_rate_gal_per_acre: String(DEFAULT_WATER_RATE),
      eod_nudge_time: DEFAULT_NUDGE_TIME,
      equipment_defaults: {},
    };
  }

  return {
    course_name: trimmed(row.course_name),
    street_address: trimmed(row.street_address),
    city: trimmed(row.city),
    state: trimmed(row.state),
    postal_code: trimmed(row.postal_code),
    legal_description: trimmed(row.legal_description),
    latitude: numberToInput(row.latitude),
    longitude: numberToInput(row.longitude),
    timezone: trimmed(row.timezone) || DEFAULT_TIMEZONE,
    retention_years:
      row.retention_years === null || row.retention_years === undefined
        ? String(DEFAULT_RETENTION)
        : String(row.retention_years),
    hole_count:
      row.hole_count === null || row.hole_count === undefined
        ? String(DEFAULT_HOLE_COUNT)
        : String(row.hole_count),
    water_rate_gal_per_acre:
      row.water_rate_gal_per_acre === null || row.water_rate_gal_per_acre === undefined
        ? String(DEFAULT_WATER_RATE)
        : String(row.water_rate_gal_per_acre),
    eod_nudge_time: timeToInput(row.eod_nudge_time),
    equipment_defaults: row.equipment_defaults ?? {},
  };
}

function orNull(value: unknown): string | null {
  const text = trimmed(value);
  return text === '' ? null : text;
}

function coordinateOrNull(value: unknown): number | null {
  const text = trimmed(value);
  if (text === '') return null;
  const number = Number(text);
  return Number.isFinite(number) ? number : null;
}

/** The form into the update payload. Blank optional text saves as null. */
export function formToCourseSettingsUpdate(form: CourseSettingsForm): CourseSettingsUpdate {
  return {
    course_name: trimmed(form.course_name),
    street_address: orNull(form.street_address),
    city: orNull(form.city),
    state: orNull(form.state),
    postal_code: orNull(form.postal_code),
    legal_description: orNull(form.legal_description),
    latitude: coordinateOrNull(form.latitude),
    longitude: coordinateOrNull(form.longitude),
    timezone: trimmed(form.timezone),
    retention_years: Number(trimmed(form.retention_years)),
    hole_count: Number(trimmed(form.hole_count)),
    water_rate_gal_per_acre: Number(trimmed(form.water_rate_gal_per_acre)),
    eod_nudge_time: trimmed(form.eod_nudge_time),
    equipment_defaults: form.equipment_defaults ?? {},
  };
}

/**
 * A failed save, in plain words. `23514` is the retention check or its trigger,
 * `23503` is the state foreign key. A refusal by the write policy (D10) is
 * named as the role rule it is: `42501` is an INSERT the policy caught,
 * `PGRST116` is an UPDATE the policy narrowed to zero rows, and a plain
 * permission denial reads the same way. Anything else keeps its own text so a
 * network failure is not disguised as a validation problem.
 */
export function courseSettingsErrorMessage(error: unknown): string {
  const e = (error ?? {}) as { code?: string; message?: string };
  const message = typeof e.message === 'string' ? e.message.trim() : '';

  if (e.code === '23514') {
    if (/hole_count/i.test(message)) {
      return 'Hole count must be 9, 18 or 27. Nothing was saved.';
    }
    if (/water_rate/i.test(message)) {
      return 'Water rate must be a number from 0.01 to 9999.99 gallons per acre. Nothing was saved.';
    }
    return 'Retention is below the minimum this course must keep records. Nothing was saved.';
  }
  if (e.code === '23503') {
    return 'The state is not one the rule table knows. Pick a valid state. Nothing was saved.';
  }
  if (
    e.code === '42501' ||
    e.code === 'PGRST116' ||
    /row-level security|permission denied/i.test(message)
  ) {
    return 'Only an Administrator or Superintendent can change course settings. Nothing was saved.';
  }
  if (message !== '') {
    return `Settings could not be saved: ${message}`;
  }
  return 'Settings could not be saved. Try again.';
}

/** Shown when the unique index on lower(login_email) refuses a second row. */
export function duplicateLoginEmailMessage(existingName: string): string {
  return `That login email is already used by ${existingName}.`;
}
