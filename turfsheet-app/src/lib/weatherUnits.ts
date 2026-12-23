/**
 * Unit conversion for Open-Meteo readings.
 *
 * The API answers Celsius and kilometres per hour unless the request asks
 * otherwise, and `buildWeatherUrl` does not ask. Three widgets used to print
 * `wind_speed_10m` with an "mph" label, so the header and the record form read
 * 34 mph on a 21 mph morning while `WeatherDisplay` converted properly. Every
 * surface converts here now: two widgets cannot disagree, and a stored record
 * cannot keep a unit the API never sent.
 */

const KMH_PER_MPH = 0.621371;

/** Kilometres per hour to miles per hour. */
export function kmhToMph(kmh: number): number {
  return kmh * KMH_PER_MPH;
}

/** Degrees Celsius to Fahrenheit. */
export function celsiusToFahrenheit(celsius: number): number {
  return (celsius * 9) / 5 + 32;
}

/** Round to the whole number the crew reads, for display and for the record. */
export function whole(value: number): number {
  return Math.round(value);
}
