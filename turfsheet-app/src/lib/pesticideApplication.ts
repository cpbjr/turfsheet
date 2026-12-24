import type {
  ApplicationMethod,
  EventDraft,
  PesticideApplicationDraft,
  PesticideApplicationEvent,
  PesticideApplicationProduct,
  PesticideApplicationWithProducts,
  PesticideLogLine,
  ProductLineDraft,
} from '../types';

// The explicit extension keeps this module loadable by the node test runner,
// which imports the real file rather than a copy.
import { measureText } from './measure.ts';
import { newKey } from './clientKey.ts';
import { round2 } from './mixMath.ts';

/**
 * IDAPA 02.03.03.101.01 requires pesticide records be kept two (2) years.
 * Mirrors the `enforce_pesticide_retention` database trigger so the UI can warn
 * before attempting a delete the database will refuse. The trigger is the
 * enforcement point; this is only the message.
 */
export function isWithinRetention(applicationDate?: string, now = new Date()): boolean {
  if (!applicationDate) return true; // undated: treat as protected
  const applied = new Date(`${applicationDate}T00:00:00`);
  if (Number.isNaN(applied.getTime())) return true;
  const cutoff = new Date(now);
  cutoff.setFullYear(cutoff.getFullYear() - 2);
  return applied > cutoff;
}

/** Trim; treat blank as SQL NULL so PATCH clears rather than storing ''. */
function trimOrNull(value: string | undefined): string | null {
  const trimmed = String(value ?? '').trim();
  return trimmed === '' ? null : trimmed;
}

function intOrNull(value: string | undefined): number | null {
  const trimmed = String(value ?? '').trim();
  if (trimmed === '') return null;
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isFinite(parsed) ? parsed : null;
}

/** A numeric column: a blank input is SQL NULL, a number is kept as typed. */
function numberOrNull(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const trimmed = value.trim();
  if (trimmed === '') return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

export function blankProductLine(): ProductLineDraft {
  return {
    // A client-only React key. On the LAN demo URL (plain http) crypto has no
    // randomUUID, so this goes through the guarded helper and never throws.
    key: newKey(),
    product_name: '',
    epa_registration_number: '',
    active_ingredient: '',
    manufacturer: '',
    epa_lot_number: '',
    application_rate: '',
    rate_unit: 'oz/1000sqft',
    total_amount_used: '',
    amount_per_tank: '',
    rei_hours: '',
    target_pest: '',
    method: '',
    product_id: null,
    total_used: '',
    total_used_unit: '',
  };
}

/**
 * Leftover mix, answered where the record is written.
 *
 * When gallons mixed runs past gallons sprayed, the rest of the tank has to go
 * somewhere. Keeping it for the next spray is a note on today's record. Spraying
 * it on the rough or the range is its own record, and that record must not
 * subtract stock a second time, so it is written with stock_excluded = true.
 *
 * The destination list is course data (course_settings.leftover_destinations).
 * Only the keep phrase lives here, because the code has to recognise the answer
 * it writes itself.
 */
export const KEEP_FOR_NEXT_SPRAY_DESTINATION = 'keep for the next spray';

/**
 * True when the answer means the mix stays in the tank: the keep phrase, or no
 * answer at all. A blank answer writes no second record either, which is why it
 * counts as a keep: nothing was sprayed anywhere else.
 */
export function isKeepDestination(destination: string | null | undefined): boolean {
  const text = String(destination ?? '').trim().toLowerCase();
  return text === '' || text === KEEP_FOR_NEXT_SPRAY_DESTINATION;
}

/**
 * True only when the answer is explicitly the keep phrase.
 *
 * `isKeepDestination` above reads a blank answer as a keep too, because a blank
 * means nothing was sprayed anywhere else. Writing a kept-mix row is a stronger
 * claim than writing a note, so it needs the answer to actually say so: a blank
 * destination (no list on the course, or an empty select) writes no row.
 */
export function isExplicitKeepDestination(destination: string | null | undefined): boolean {
  const text = String(destination ?? '').trim();
  return text !== '' && isKeepDestination(text);
}

/**
 * Gallons left in the tank: mixed minus sprayed, to the same two places the
 * screen shows. Null until both boxes hold a number, because half a subtraction
 * is not an answer. A negative result is left as it is: spraying more than was
 * mixed is a fact the recorder should see, not something to hide at zero.
 */
export function leftoverGallons(
  event: Pick<EventDraft, 'gallons_mixed' | 'gallons_sprayed'>
): number | null {
  const mixedText = String(event?.gallons_mixed ?? '').trim();
  const sprayedText = String(event?.gallons_sprayed ?? '').trim();
  if (mixedText === '' || sprayedText === '') return null;
  const mixed = Number(mixedText);
  const sprayed = Number(sprayedText);
  if (!Number.isFinite(mixed) || !Number.isFinite(sprayed)) return null;
  return round2(mixed - sprayed);
}

/**
 * Add a line to a note without losing what is already there. The same line is
 * kept once, so re-saving a record does not stack copies of the keep note.
 */
export function appendLeftoverNote(notes: string | null | undefined, line: string): string {
  const base = String(notes ?? '').trim();
  const addition = String(line ?? '').trim();
  if (addition === '') return base;
  if (base === '') return addition;
  const existing = base.split('\n').map((entry) => entry.trim());
  if (existing.includes(addition)) return base;
  return `${base}\n${addition}`;
}

/**
 * The answer that fills the screen before the user touches it: the keep phrase
 * when the course lists it, otherwise whatever the course put first, otherwise
 * nothing. Trimmed and case-insensitive on the keep phrase, then returned in the
 * course's own spelling so the option the user sees is the option that is sent.
 */
export function defaultLeftoverDestination(destinations: string[] | null | undefined): string {
  const list = Array.isArray(destinations) ? destinations : [];
  const options = list.filter(
    (entry): entry is string => typeof entry === 'string' && entry.trim() !== ''
  );
  const keep = options.find(
    (entry) => entry.trim().toLowerCase() === KEEP_FOR_NEXT_SPRAY_DESTINATION
  );
  if (keep !== undefined) return keep;
  return options.length > 0 ? options[0] : '';
}

/**
 * The second record for leftover mix sprayed somewhere else.
 *
 * Null when there is nothing to write: no leftover, a keep answer, a blank
 * destination, or no mixed gallons to take the products' share of. The parent
 * draft is read, never changed: it is already saved by the time this runs.
 *
 * Each line carries the same products at the leftover's share of the mix, so the
 * record reads as its own application. stock_excluded = true is what stops
 * turfsheet.record_spray_stock_move() subtracting those products again.
 */
export function buildLeftoverDraft(
  parent: PesticideApplicationDraft,
  destination: string,
  leftover: number | null | undefined
): PesticideApplicationDraft | null {
  const gallons = typeof leftover === 'number' ? leftover : Number(leftover);
  if (!Number.isFinite(gallons) || round2(gallons) <= 0) return null;
  const target = String(destination ?? '').trim();
  if (target === '' || isKeepDestination(target)) return null;
  const mixed = Number(parent.event.gallons_mixed);
  if (!Number.isFinite(mixed) || mixed <= 0) return null;

  const rounded = round2(gallons);
  const fraction = rounded / mixed;

  return {
    event: {
      ...parent.event,
      holes: [],
      surfaces: [],
      acres: '',
      area_applied: target,
      area_size: '',
      gallons_mixed: String(rounded),
      gallons_sprayed: String(rounded),
      tank_count: '',
      stock_excluded: true,
      notes: `Leftover mix: ${rounded} gal applied to ${target}.`,
    },
    lines: parent.lines.map((line) => {
      // A hand-typed line keeps its figure in the free-text amount box and
      // leaves total_used blank. Number('') is 0, so a blank has to read as "no
      // figure" here or the leftover record prints 0 for a recorder's 50, on a
      // record Idaho keeps for two years.
      const typedUsed = String(line.total_used ?? '').trim();
      const typedAmount = String(line.total_amount_used ?? '').trim();
      let used: number | null = null;
      if (typedUsed !== '') {
        const parsed = Number(typedUsed);
        if (Number.isFinite(parsed)) used = parsed;
      }
      if (used === null) {
        // The leading number only: "50", "50 lbs", "50.5" all read, and
        // "about 50" reads nothing because the figure is not at the front.
        const leading = typedAmount.match(/^\d+(?:\.\d+)?/);
        if (leading) used = Number(leading[0]);
      }
      // A line with no number at all has no share to take. Copying both fields
      // unchanged keeps a blank line blank; scaling it would print NaN.
      const scaled = used === null ? null : round2(used * fraction);
      const typedUnit = String(line.total_used_unit ?? '').trim();
      const amountWords = typedAmount.split(/\s+/).filter((word) => word !== '');
      const typedTrailingUnit = amountWords.length > 1 ? amountWords[amountWords.length - 1] : '';
      const unit = typedUnit !== '' ? typedUnit : typedTrailingUnit;
      const next: ProductLineDraft = {
        ...line,
        key: newKey(),
        total_used: scaled === null ? line.total_used : String(scaled),
        total_amount_used:
          scaled === null
            ? line.total_amount_used
            : unit === ''
              ? scaled.toFixed(2)
              : `${scaled.toFixed(2)} ${unit}`,
      };
      // A new line on a new record: no id, so the insert creates it.
      delete next.id;
      return next;
    }),
  };
}

/** EventDraft -> turfsheet.pesticide_applications row. */
export function toEventRow(event: EventDraft): Record<string, unknown> {
  return {
    application_date: trimOrNull(event.application_date),
    application_time: trimOrNull(event.application_time),
    area_applied: trimOrNull(event.area_applied),
    area_size: trimOrNull(event.area_size),
    method: trimOrNull(event.method),
    operator_id: intOrNull(event.operator_id),
    applicator_license: trimOrNull(event.applicator_license),
    recommended_by: intOrNull(event.recommended_by),
    equipment_used: trimOrNull(event.equipment_used),
    // The detail panel and the printed log append these units themselves, so a
    // typed "4 mph" used to print as "4 mph mph" on a legal record.
    temperature: trimOrNull(measureText(event.temperature)),
    wind_speed: trimOrNull(measureText(event.wind_speed)),
    wind_direction: trimOrNull(event.wind_direction),
    humidity: trimOrNull(measureText(event.humidity)),
    weather_conditions: trimOrNull(event.weather_conditions),
    worker_protection_exchange: Boolean(event.worker_protection_exchange),
    worker_protection_requirements: trimOrNull(event.worker_protection_requirements),
    wps_contact_name: trimOrNull(event.wps_contact_name),
    wps_contact_date: trimOrNull(event.wps_contact_date),
    wps_contact_time: trimOrNull(event.wps_contact_time),
    supervisor_name: trimOrNull(event.supervisor_name),
    supervisor_license: trimOrNull(event.supervisor_license),
    notes: trimOrNull(event.notes),
    // The mix side of the record. An empty hole list is NULL: no holes were
    // chosen, which is not the same fact as zero holes. acres, gallons and the
    // tank count are numbers; a blank input is NULL.
    holes: Array.isArray(event.holes) && event.holes.length > 0 ? event.holes : null,
    surfaces: Array.isArray(event.surfaces) && event.surfaces.length > 0 ? event.surfaces : null,
    acres: numberOrNull(event.acres),
    gallons_mixed: numberOrNull(event.gallons_mixed),
    gallons_sprayed: numberOrNull(event.gallons_sprayed),
    tank_count: numberOrNull(event.tank_count),
    // A leftover record is written with this true, and the stock trigger skips
    // every line of a stock-excluded parent. Absent means false: an ordinary
    // application does change the count.
    stock_excluded: Boolean(event.stock_excluded),
  };
}

/**
 * ProductLineDraft -> turfsheet.pesticide_application_products row.
 *
 * A blank REI is refused for a new line (no id): a new record, or a new line
 * added to any record. A line that already exists in the database (id present)
 * keeps whatever it holds, so an old record with no REI still re-saves.
 * Zero stays an explicit fact meaning the label sets no restriction.
 */
export function toProductRow(
  line: ProductLineDraft,
  lineNumber: number,
  applicationId?: string
): Record<string, unknown> {
  const reiHours = intOrNull(line.rei_hours);
  if (!line.id && reiHours === null) {
    throw new Error(
      `Product line ${lineNumber} is missing the REI. Enter 0 when the label sets no restriction.`
    );
  }
  const row: Record<string, unknown> = {
    line_number: lineNumber,
    product_name: String(line.product_name ?? '').trim(),
    epa_registration_number: trimOrNull(line.epa_registration_number),
    active_ingredient: trimOrNull(line.active_ingredient),
    manufacturer: trimOrNull(line.manufacturer),
    epa_lot_number: trimOrNull(line.epa_lot_number),
    application_rate: String(line.application_rate ?? '').trim(),
    rate_unit: trimOrNull(line.rate_unit),
    total_amount_used: trimOrNull(line.total_amount_used),
    amount_per_tank: trimOrNull(line.amount_per_tank),
    rei_hours: reiHours,
    target_pest: trimOrNull(line.target_pest),
    method: trimOrNull(line.method),
    product_id: line.product_id ?? null,
    total_used: numberOrNull(line.total_used),
    total_used_unit: trimOrNull(line.total_used_unit),
  };
  if (applicationId) row.application_id = applicationId;
  return row;
}

/** "Heritage" / "Heritage +4 more" — the log row's product cell. */
export function productSummary(products: Pick<PesticideApplicationProduct, 'product_name'>[]): string {
  if (!products || products.length === 0) return '—';
  const [first, ...rest] = products;
  const name = String(first?.product_name ?? '').trim() || 'Unnamed product';
  return rest.length === 0 ? name : `${name} +${rest.length} more`;
}

/** A product's own method wins; blank inherits the event's. */
export function resolveMethod(
  event: Pick<PesticideApplicationEvent, 'method'>,
  product?: Pick<PesticideApplicationProduct, 'method'>
): ApplicationMethod | undefined {
  const override = String(product?.method ?? '').trim();
  if (override !== '') return override;
  const eventMethod = String(event?.method ?? '').trim();
  return eventMethod === '' ? undefined : eventMethod;
}

/**
 * The site's restricted-entry interval is the LONGEST of the products applied —
 * the per-product REI the old single-row UI showed was wrong for any tank mix.
 */
export function maxReiHours(
  products: Pick<PesticideApplicationProduct, 'rei_hours'>[]
): number | undefined {
  const hours = (products ?? [])
    .map((p) => p?.rei_hours)
    .filter((h): h is number => typeof h === 'number' && Number.isFinite(h));
  return hours.length === 0 ? undefined : Math.max(...hours);
}

/**
 * One log row per product line, ordered by line_number. An event with zero
 * products still emits one row so a compliance record can never silently vanish.
 */
export function flattenEventsToLogLines(
  events: PesticideApplicationWithProducts[]
): PesticideLogLine[] {
  const lines: PesticideLogLine[] = [];
  for (const event of events ?? []) {
    const products = [...(event.products ?? [])].sort(
      (a, b) => (a.line_number ?? 0) - (b.line_number ?? 0)
    );
    if (products.length === 0) {
      lines.push({ event });
      continue;
    }
    for (const product of products) lines.push({ event, product });
  }
  return lines;
}

/**
 * Collapse per-line methods to the event when they agree, keep overrides when
 * they don't (a granular broadcast plus a tank spray in one visit is legitimate).
 */
export function reconcileMethods(
  lines: ProductLineDraft[],
  currentEventMethod = ''
): { eventMethod: string; lines: ProductLineDraft[] } {
  const distinct = [
    ...new Set((lines ?? []).map((l) => String(l.method ?? '').trim()).filter((m) => m !== '')),
  ];

  if (distinct.length <= 1) {
    const eventMethod = distinct[0] ?? String(currentEventMethod ?? '').trim();
    return {
      eventMethod,
      lines: (lines ?? []).map((l) => (l.method === '' ? l : { ...l, method: '' })),
    };
  }

  const eventMethod = String(currentEventMethod ?? '').trim() || distinct[0];
  return {
    eventMethod,
    lines: (lines ?? []).map((l) => {
      const method = String(l.method ?? '').trim();
      const next = method === eventMethod ? '' : method;
      return next === l.method ? l : { ...l, method: next };
    }),
  };
}
