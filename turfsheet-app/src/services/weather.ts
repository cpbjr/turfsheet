import type { WeatherData } from '../types/weather';
import { buildWeatherUrl } from '../lib/weatherUrl';

/**
 * Shown by every weather surface when the course has no coordinates yet. The
 * widgets say this instead of reading the weather at a guessed location.
 */
export const NO_COORDINATES_MESSAGE = 'Set the course coordinates in Settings to see weather.';

/**
 * The current weather at the course. Latitude, longitude and timezone all come
 * from `turfsheet.course_settings`, so a second course needs no code change.
 * Throws NO_COORDINATES_MESSAGE when the course has no coordinates, and the
 * caller must not have made a request in that case.
 */
export async function getCurrentWeather(
  latitude: number | null | undefined,
  longitude: number | null | undefined,
  timezone: string | null | undefined
): Promise<WeatherData> {
  const url = buildWeatherUrl(latitude, longitude, timezone);

  if (!url) {
    throw new Error(NO_COORDINATES_MESSAGE);
  }

  const response = await fetch(url);
  if (!response.ok) {
    throw new Error('Failed to fetch weather');
  }

  return response.json();
}
