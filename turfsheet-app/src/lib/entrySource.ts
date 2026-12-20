/**
 * Where a pesticide record came from, in plain words.
 *
 * Five sources exist: the app's own form, an emailed plan closed out, and Old
 * Tom transcribing a photo, a voice note, or a text. A record written before
 * this existed has no source at all and must not be made to look typed.
 *
 * No runtime imports. `node src/lib/entrySource.test.mjs` exercises this file.
 */

export type EntrySource = 'form' | 'email' | 'tom_photo' | 'tom_voice' | 'tom_text';

/** The part of a record this module reads. Both event types satisfy it. */
export interface ProvenanceFields {
  entry_source?: string | null;
  source_media_path?: string | null;
  source_transcript?: string | null;
  confirmed_by_staff_id?: number | string | null;
  confirmed_at?: string | null;
  confirmed_via?: string | null;
}

const LABELS: Record<EntrySource, string> = {
  form: 'Typed',
  email: 'Emailed',
  tom_photo: 'Old Tom, from a photo',
  tom_voice: 'Old Tom, from a voice note',
  tom_text: 'Old Tom, from a text',
};

const LEGACY_LABEL = 'Before source tracking.';
const UNKNOWN_LABEL = 'Unknown source';

/** Audit timestamps in this app are shown on the course's own clock. */
const COURSE_TIME_ZONE = 'America/Boise';

/**
 * "Typed", "Old Tom, from a photo", "Before source tracking."
 *
 * A value the app does not recognise is reported as unknown rather than
 * folded into the legacy label: the two mean different things.
 */
export function entrySourceLabel(source?: string | null): string {
  if (source === null || source === undefined) return LEGACY_LABEL;
  const key = String(source).trim();
  if (key === '') return UNKNOWN_LABEL;
  return LABELS[key as EntrySource] ?? UNKNOWN_LABEL;
}

/** True for a record Tom wrote, false for typed and legacy rows. */
export function isTomSource(source?: string | null): boolean {
  const key = String(source ?? '').trim();
  return key.startsWith('tom_');
}

function staffName(
  staffById: ReadonlyMap<number | string, { name?: string }> | undefined,
  staffId: number | string | null | undefined
): string {
  if (!staffById || staffId === null || staffId === undefined) return '';
  const entry = staffById.get(staffId as number | string) ?? staffById.get(String(staffId));
  const name = String(entry?.name ?? '').trim();
  return name;
}

/**
 * "Confirmed by Casey in Telegram, Dec 19, 7:42 AM", or null when the record
 * carries no confirmation.
 *
 * A staff row that is gone drops the name but keeps the fact and the time.
 * Nothing here invents a person or a channel.
 */
export function confirmationLine(
  app: ProvenanceFields | null | undefined,
  staffById?: ReadonlyMap<number | string, { name?: string }>
): string | null {
  const confirmedAt = String(app?.confirmed_at ?? '').trim();
  if (confirmedAt === '') return null;

  const when = new Date(confirmedAt);
  if (Number.isNaN(when.getTime())) return null;

  const time = when.toLocaleString('en-US', {
    timeZone: COURSE_TIME_ZONE,
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

  const name = staffName(staffById, app?.confirmed_by_staff_id);
  const via = String(app?.confirmed_via ?? '').trim() === 'telegram' ? ' in Telegram' : '';

  return `Confirmed${name ? ` by ${name}` : ''}${via}, ${time}`;
}
