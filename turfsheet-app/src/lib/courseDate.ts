/**
 * Today's date on the course.
 *
 * The course runs on its own calendar day, not the browser's and not UTC. This
 * module reads a calendar day in an IANA zone with `Intl`, so it never calls
 * `toISOString()` and never reads the local `getFullYear`/`getMonth`/`getDate`
 * parts: both of those answer for a different day than the course's for part
 * of every day.
 *
 * No runtime imports, so the node test can load this file directly.
 */

/** The zone used when the course has not said, or said something unusable. */
export const DEFAULT_COURSE_TIME_ZONE = 'America/Boise';

/**
 * The zone to read a date in. A trimmed zone name that `Intl` accepts passes
 * through. Anything else, including an empty string or a name `Intl` rejects,
 * gives the course default. Never throws.
 */
export function courseTimeZone(value?: string | null): string {
    if (typeof value !== 'string') return DEFAULT_COURSE_TIME_ZONE;
    const trimmed = value.trim();
    if (!trimmed) return DEFAULT_COURSE_TIME_ZONE;
    try {
        new Intl.DateTimeFormat('en-US', { timeZone: trimmed });
        return trimmed;
    } catch {
        return DEFAULT_COURSE_TIME_ZONE;
    }
}

/** The named parts of `now` as read in the course's zone. */
function zonedParts(
    timeZone: string | null | undefined,
    now: Date,
    options: Intl.DateTimeFormatOptions,
): Record<string, string> {
    const formatter = new Intl.DateTimeFormat('en-US', {
        ...options,
        timeZone: courseTimeZone(timeZone),
    });
    const parts: Record<string, string> = {};
    for (const part of formatter.formatToParts(now)) {
        if (part.type !== 'literal') parts[part.type] = part.value;
    }
    return parts;
}

/**
 * The course's calendar day as `YYYY-MM-DD`. This is the value a record
 * default should carry.
 */
export function todayInCourseTimeZone(
    timeZone?: string | null,
    now: Date = new Date(),
): string {
    const parts = zonedParts(timeZone, now, {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    });
    return `${parts.year}-${parts.month}-${parts.day}`;
}

/**
 * The header's date, shaped as the header already shows it (date-fns
 * `format(today, 'EEE MMM d, yyyy')`): `Wed Dec 23, 2026`, `Thu Jan 1, 2026`.
 * No comma after the weekday and the day is not zero padded.
 */
export function headerDateLabel(
    timeZone?: string | null,
    now: Date = new Date(),
): string {
    const parts = zonedParts(timeZone, now, {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
    });
    return `${parts.weekday} ${parts.month} ${parts.day}, ${parts.year}`;
}
