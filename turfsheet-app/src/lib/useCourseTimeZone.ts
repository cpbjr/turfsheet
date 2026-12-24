/**
 * The course's time zone, from `turfsheet.course_settings` row id 1.
 *
 * Every caller shares one request: the row is read once per page load and
 * cached in the module, so five components on one screen cost one select.
 * Until the read lands the hook answers the course default, and it keeps that
 * default when the row is missing, the column is null or the request fails. It
 * never throws and never blocks rendering.
 */

import { useEffect, useState } from 'react';
import { supabase } from './supabase';
import { courseTimeZone, DEFAULT_COURSE_TIME_ZONE } from './courseDate';

/** The zone once a read has landed, or null before the first one. */
let cachedTimeZone: string | null = null;

/** The one in-flight read, shared by every mounted caller. */
let pendingRead: Promise<string> | null = null;

async function readCourseTimeZone(): Promise<string> {
    try {
        const { data, error } = await supabase
            .from('course_settings')
            .select('timezone')
            .eq('id', 1)
            .maybeSingle();
        if (error) return DEFAULT_COURSE_TIME_ZONE;
        return courseTimeZone((data as { timezone?: string | null } | null)?.timezone);
    } catch {
        return DEFAULT_COURSE_TIME_ZONE;
    }
}

function courseTimeZoneRead(): Promise<string> {
    if (cachedTimeZone) return Promise.resolve(cachedTimeZone);
    if (!pendingRead) {
        // Always resolves: a failed read leaves the default and never leaves a
        // rejected promise cached for the next caller.
        pendingRead = readCourseTimeZone()
            .catch(() => DEFAULT_COURSE_TIME_ZONE)
            .then((zone) => {
                cachedTimeZone = zone;
                pendingRead = null;
                return zone;
            });
    }
    return pendingRead;
}

export function useCourseTimeZone(): string {
    const [timeZone, setTimeZone] = useState<string>(
        () => cachedTimeZone ?? DEFAULT_COURSE_TIME_ZONE,
    );

    useEffect(() => {
        let active = true;
        void courseTimeZoneRead().then((zone) => {
            if (active) setTimeZone(zone);
        });
        return () => {
            active = false;
        };
    }, []);

    return timeZone;
}
