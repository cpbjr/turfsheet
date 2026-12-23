import type {
  CourseSettings,
  PesticideApplicationWithProducts,
  PesticideLogLine,
  Staff,
} from '../types';

/**
 * Raw-data CSV and lossless archive shaping for the pesticide log.
 *
 * Deliberately free of runtime imports (only `import type`), so node can load
 * this module directly in the export tests without pulling in jsPDF or Supabase.
 * Print/PDF formatting stays in pesticideLogExport.ts; this module emits raw
 * stored values (ISO dates, bare numbers, empty cells) instead.
 */

/** Functions the caller supplies so this module stays formatting-agnostic. */
export interface LogCsvContext {
  staffName: (id?: string | number) => string;
  resolveMethod: (
    event: PesticideLogLine['event'],
    product?: PesticideLogLine['product']
  ) => string | undefined;
  formatWpsContact: (event: PesticideLogLine['event']) => string;
  /**
   * The license kept on the record, as one cell: the number with its status,
   * "unlicensed", or empty. Supplied by the caller for the same reason as the
   * other functions here: this module takes no runtime imports, so node can
   * load it in the export tests.
   */
  licenseOnRecordCell: (event: PesticideLogLine['event']) => string;
}

function text(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value);
}

/**
 * Always wrap in double quotes and double any inner quote. This keeps commas,
 * quotes and embedded newlines intact in every spreadsheet and parser.
 * null and undefined become an empty quoted cell.
 */
export function csvField(value: unknown): string {
  if (value === null || value === undefined) return '""';
  return `"${String(value).replace(/"/g, '""')}"`;
}

/**
 * One raw log row: event context + a single product line, same 26 columns in the
 * same order as logLineToRow (pesticideLogExport.ts) so CSV and print agree
 * column by column. Blanks are empty strings here, never the print "--" fill.
 */
export function buildRawLogRow(line: PesticideLogLine, ctx: LogCsvContext): string[] {
  const { event, product } = line;
  const supervisor = event.supervisor_name
    ? `${event.supervisor_name}${event.supervisor_license ? ` (${event.supervisor_license})` : ''}`
    : '';
  const rei = product?.rei_hours;

  return [
    text(event.application_date),
    text(event.application_time),
    text(product?.product_name),
    text(product?.epa_registration_number),
    text(product?.active_ingredient),
    text(product?.manufacturer),
    text(product?.epa_lot_number),
    text(product?.application_rate),
    text(product?.total_amount_used),
    text(product?.amount_per_tank),
    text(event.area_applied),
    text(event.area_size),
    text(product?.target_pest),
    text(ctx.resolveMethod(event, product)),
    text(event.equipment_used),
    text(ctx.staffName(event.operator_id)),
    text(event.applicator_license),
    text(ctx.licenseOnRecordCell(event)),
    supervisor,
    text(ctx.staffName(event.recommended_by)),
    text(ctx.formatWpsContact(event)),
    rei === null || rei === undefined ? '' : String(rei),
    text(event.temperature),
    text(event.wind_speed),
    text(event.wind_direction),
    text(event.weather_conditions),
  ];
}

/**
 * Full CSV text: UTF-8 BOM, a quoted header row from `columns`, then one quoted
 * row per log line, CRLF separated. Throws instead of emitting a short or
 * misaligned row, because a partial compliance export is worse than none.
 */
export function buildLogCsv(
  columns: readonly string[],
  lines: readonly PesticideLogLine[],
  ctx: LogCsvContext
): string {
  const rows: string[] = [columns.map(csvField).join(',')];
  lines.forEach((line, index) => {
    const cells = buildRawLogRow(line, ctx);
    if (cells.length !== columns.length) {
      throw new Error(
        `CSV row ${index + 1} has ${cells.length} cells but the header has ${columns.length}.`
      );
    }
    rows.push(cells.map(csvField).join(','));
  });
  return `\uFEFF${rows.join('\r\n')}\r\n`;
}

export interface PesticideArchive {
  schema_note: string;
  exported_at: string;
  course_settings: CourseSettings | null;
  staff: Staff[];
  filter: unknown;
  event_count: number;
  product_line_count: number;
  events: PesticideApplicationWithProducts[];
}

export const PESTICIDE_ARCHIVE_SCHEMA_NOTE =
  'Lossless export of turfsheet.pesticide_applications with nested ' +
  'turfsheet.pesticide_application_products rows; ids, timestamps and product ' +
  'fields are preserved exactly.';

/**
 * Plain-object archive. `events` is the input array itself, so ids, timestamps
 * and nested product lines pass through untouched (no re-shaping, no drops).
 */
export function buildArchive(input: {
  events: PesticideApplicationWithProducts[];
  course: CourseSettings | null;
  staff: Staff[];
  exportedAt: string;
  filter?: unknown;
}): PesticideArchive {
  const events = input.events;
  const productLineCount = events.reduce(
    (sum, event) => sum + (event.products?.length ?? 0),
    0
  );

  return {
    schema_note: PESTICIDE_ARCHIVE_SCHEMA_NOTE,
    exported_at: input.exportedAt,
    course_settings: input.course ?? null,
    staff: input.staff,
    filter: input.filter ?? {},
    event_count: events.length,
    product_line_count: productLineCount,
    events,
  };
}

export function archiveToJson(archive: PesticideArchive): string {
  return JSON.stringify(archive, null, 2);
}
