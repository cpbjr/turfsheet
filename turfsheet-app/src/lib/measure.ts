/**
 * A stored measurement with any unit the writer typed removed.
 *
 * The form saves bare numbers, but a person can type "4 mph" into a free-text
 * field and a seed or an agent import can carry the unit too. A detail panel
 * that appends the unit to the stored value then prints "4 mph mph" and
 * "62 F°F" on a legal record. Normalise at the write boundary, and strip again
 * on the way out so records written before this rule still print clean.
 *
 * Run: node src/lib/measure.test.mjs
 */

/** A trailing unit token: F, C, °F, mph, km/h, kph, or a percent sign. */
const TRAILING_UNIT = /\s*(?:°\s*[cf]|deg(?:rees)?\s*[cf]|[cf]|mph|km\/h|kph|%)$/i;

/** The number inside a stored measurement, as text. */
export function measureText(value: unknown): string {
  if (value === null || value === undefined) return '';
  let text = String(value).trim();
  while (TRAILING_UNIT.test(text)) {
    text = text.replace(TRAILING_UNIT, '').trim();
  }
  return text;
}

/**
 * The measurement with one unit appended, or null when there is no value to
 * print. A record with no reading says nothing rather than "°F".
 */
export function measureWithUnit(value: unknown, unit: string): string | null {
  const text = measureText(value);
  return text === '' ? null : `${text}${unit}`;
}
