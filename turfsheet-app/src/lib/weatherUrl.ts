/**
 * The Open-Meteo URL for a course, built from its coordinates and timezone.
 *
 * Both come from `turfsheet.course_settings` now, so a second course gets its
 * own weather without a code change. A course with no coordinates produces no
 * URL at all: the widget then says so instead of reading the weather somewhere
 * the crew is not working.
 */

const ENDPOINT = 'https://api.open-meteo.com/v1/forecast';

/** The fields the app has always asked for. A silent drop would blank a column. */
const CURRENT_FIELDS =
  'temperature_2m,relative_humidity_2m,wind_speed_10m,wind_direction_10m,weather_code,precipitation_probability';
const DAILY_FIELDS = 'sunrise,sunset,precipitation_probability_max';

const FALLBACK_TIMEZONE = 'America/Boise';

export interface WeatherCourse {
  latitude?: number | null;
  longitude?: number | null;
  timezone?: string | null;
}

function finiteOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const number = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(number) ? number : null;
}

/**
 * The forecast URL, or null when the course has no usable coordinates. A
 * latitude without a longitude is unusable too: half a pair would ask for a
 * point on the equator or the prime meridian.
 */
export function buildWeatherUrl(
  latitude: unknown,
  longitude: unknown,
  timezone: unknown
): string | null {
  const lat = finiteOrNull(latitude);
  const lon = finiteOrNull(longitude);
  if (lat === null || lon === null) return null;

  const zone =
    typeof timezone === 'string' && timezone.trim() !== ''
      ? timezone.trim()
      : FALLBACK_TIMEZONE;

  return (
    `${ENDPOINT}?latitude=${lat}&longitude=${lon}` +
    `&current=${CURRENT_FIELDS}` +
    `&daily=${DAILY_FIELDS}` +
    `&timezone=${encodeURIComponent(zone)}`
  );
}

/** The URL for a loaded course settings row, or null when there is none. */
export function weatherUrlForCourse(course: WeatherCourse | null | undefined): string | null {
  if (!course) return null;
  return buildWeatherUrl(course.latitude ?? null, course.longitude ?? null, course.timezone ?? null);
}
