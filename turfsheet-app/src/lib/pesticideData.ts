import { supabase } from './supabase';
import { fetchAllPages } from './pesticidePaging';
import { newKey } from './clientKey';
import { toEventRow, toProductRow } from './pesticideApplication';
import type { CourseSettingsUpdate } from './courseSettings';
import type { PesticideAuditRow } from './auditDiff';
import type {
  CourseHole,
  CourseSettings,
  InventoryOnHand,
  KeptMix,
  PesticideApplicationDraft,
  PesticideApplicationProduct,
  PesticideApplicationWithProducts,
  ProductLineDraft,
  StockMove,
} from '../types';

/**
 * Course identity and location for the printed log header, backing
 * IDAPA 02.03.03.101.01(c). Returns null when unset so the header omits the line
 * rather than printing an empty label.
 */
export async function fetchCourseSettings(): Promise<CourseSettings | null> {
  const { data, error } = await supabase
    .from('course_settings')
    .select('*')
    .eq('id', 1)
    .maybeSingle();
  if (error) throw error;
  return data ?? null;
}

/**
 * The state's minimum retention, from turfsheet.state_rules. Null when the
 * state is not in the table (or there is none), which leaves the schema floor
 * of 2 years as the only limit.
 */
export async function fetchStateRetentionMinimum(
  state?: string | null
): Promise<number | null> {
  const code = (state ?? '').trim().toUpperCase();
  if (code === '') return null;

  const { data, error } = await supabase
    .from('state_rules')
    .select('retention_min_years')
    .eq('state', code)
    .maybeSingle();
  if (error) throw error;

  const years = (data as { retention_min_years?: number } | null)?.retention_min_years;
  return typeof years === 'number' ? years : null;
}

/**
 * Save the singleton course row (id 1) and read it back.
 *
 * The retention floor is enforced twice: the validator refuses before the call,
 * and the table's trigger refuses the write. A duplicate or invalid value
 * therefore never lands, and the caller shows the plain message.
 */
export async function saveCourseSettings(
  update: CourseSettingsUpdate
): Promise<CourseSettings> {
  const { data, error } = await supabase
    .from('course_settings')
    .update(update)
    .eq('id', 1)
    .select()
    .single();
  if (error) throw error;
  return data as CourseSettings;
}

/**
 * The per-hole par rows from turfsheet.holes, ordered by hole number. Rows
 * above course_settings.hole_count may be present: they are hidden on screen,
 * never deleted, so a hole-count typo loses no par or acreage.
 */
export async function fetchHoles(): Promise<CourseHole[]> {
  const { data, error } = await supabase
    .from('holes')
    .select('hole_number, par')
    .order('hole_number', { ascending: true });
  if (error) throw error;
  return (data ?? []) as CourseHole[];
}

/** Add the missing hole rows a grown hole_count asks for, par null. */
export async function insertHoleRows(holeNumbers: number[]): Promise<void> {
  if (holeNumbers.length === 0) return;
  const { error } = await supabase
    .from('holes')
    .insert(holeNumbers.map((hole_number) => ({ hole_number, par: null })));
  if (error) throw error;
}

/** Save the par for each hole, a blank cell as null. */
export async function saveHolePars(
  rows: { hole_number: number; par: number | null }[]
): Promise<void> {
  if (rows.length === 0) return;
  const { error } = await supabase
    .from('holes')
    .upsert(rows, { onConflict: 'hole_number' });
  if (error) throw error;
}

/** Nested select: one event row + ordered product lines. */
export const APPLICATION_SELECT = `
  id, application_date, application_time, area_applied, area_size, method, operator_id,
  applicator_license, recommended_by, equipment_used, temperature, wind_speed, wind_direction,
  humidity, weather_conditions, worker_protection_exchange, worker_protection_requirements,
  wps_contact_name, wps_contact_date, wps_contact_time, supervisor_name, supervisor_license,
  notes, created_at, updated_at,
  entry_source, source_media_path, source_transcript,
  confirmed_by_staff_id, confirmed_at, confirmed_via,
  license_number_on_record, license_status_on_record,
  holes, surfaces, acres, gallons_mixed, gallons_sprayed, tank_count, stock_excluded,
  products:pesticide_application_products (
    id, application_id, line_number, product_name, epa_registration_number, active_ingredient,
    manufacturer, epa_lot_number, application_rate, rate_unit, total_amount_used,
    amount_per_tank, rei_hours, target_pest, method, created_at, updated_at,
    product_id, total_used, total_used_unit
  )
`;

export async function fetchAllPesticideApplications(): Promise<{
  rows: PesticideApplicationWithProducts[];
  fetched: number;
}> {
  return fetchAllPages<PesticideApplicationWithProducts>(async (from, to) => {
    const { data, error } = await supabase
      .from('pesticide_applications')
      .select(APPLICATION_SELECT)
      .order('application_date', { ascending: false })
      .order('application_time', { ascending: false, nullsFirst: false })
      .order('id', { ascending: true })
      .order('line_number', { referencedTable: 'pesticide_application_products', ascending: true })
      .range(from, to);

    return { data: data as PesticideApplicationWithProducts[] | null, error };
  });
}

export async function fetchPesticideApplications(): Promise<PesticideApplicationWithProducts[]> {
  const { rows } = await fetchAllPesticideApplications();
  return rows;
}

/**
 * Read-only change history for one application (detail modal). Two selects,
 * merged back into one raw list; the caller diffs with buildHistory.
 *
 * Product-line audit rows key on the line id, so this reaches them through
 * old_data->>application_id. A product line deleted before this record was
 * ever touched still matches: the trigger always wrote old_data.
 *
 * Both selects are capped at 500 rows (the newest ones, since the order is
 * descending) and either failing throws. A half-loaded history would read as a
 * shorter history, which is the one thing this panel must not do.
 */
export async function fetchApplicationHistory(
  applicationId: string
): Promise<PesticideAuditRow[]> {
  const [eventResult, productResult] = await Promise.all([
    supabase
      .from('pesticide_application_audit')
      .select('*')
      .eq('table_name', 'pesticide_applications')
      .eq('record_id', applicationId)
      .order('changed_at', { ascending: false })
      .limit(500),
    supabase
      .from('pesticide_application_audit')
      .select('*')
      .eq('table_name', 'pesticide_application_products')
      .eq('old_data->>application_id', applicationId)
      .order('changed_at', { ascending: false })
      .limit(500),
  ]);

  if (eventResult.error) throw eventResult.error;
  if (productResult.error) throw productResult.error;

  return [...(eventResult.data ?? []), ...(productResult.data ?? [])] as PesticideAuditRow[];
}

/**
 * Insert parent, then product lines.
 *
 * Every line is built and checked BEFORE the header exists (D7). toProductRow
 * refuses a new line with no REI, and the 2-year retention trigger refuses the
 * old cleanup delete, so a line failure after the header insert would leave an
 * empty record that cannot be removed. Building first means a refusal writes
 * nothing at all.
 *
 * entry_source 'form' is set here, on the write payload only. toEventRow stays
 * free of provenance so an edit can never rewrite a Tom record's source.
 *
 * The returned row carries the two license columns the trigger in card 1d
 * filled in, so the page can say what was kept on the record without a second
 * read. They are null when the trigger could not name a license, which is what
 * a record with no operator looks like.
 */
export async function insertPesticideApplication(
  draft: PesticideApplicationDraft
): Promise<{
  id: string;
  license_number_on_record: string | null;
  license_status_on_record: string | null;
}> {
  const productRows = draft.lines.map((line, i) => toProductRow(line, i + 1));

  const eventRow = { ...toEventRow(draft.event), entry_source: 'form' as const };
  const { data: parent, error: parentError } = await supabase
    .from('pesticide_applications')
    .insert(eventRow)
    .select('id, license_number_on_record, license_status_on_record')
    .single();

  if (parentError) throw parentError;
  const applicationId = parent.id as string;

  const rows = productRows.map((row) => ({ ...row, application_id: applicationId }));

  const { error: linesError } = await supabase
    .from('pesticide_application_products')
    .insert(rows);

  if (linesError) {
    await supabase.from('pesticide_applications').delete().eq('id', applicationId);
    throw linesError;
  }

  return {
    id: applicationId,
    license_number_on_record: (parent.license_number_on_record as string | null) ?? null,
    license_status_on_record: (parent.license_status_on_record as string | null) ?? null,
  };
}

/**
 * Diff product lines rather than delete-all-reinsert: preserves created_at and
 * avoids a window where the event has zero lines.
 */
export async function updatePesticideApplication(
  eventId: string,
  draft: PesticideApplicationDraft,
  existingProducts: PesticideApplicationProduct[]
): Promise<void> {
  const eventRow = toEventRow(draft.event);
  const { error: eventError } = await supabase
    .from('pesticide_applications')
    .update(eventRow)
    .eq('id', eventId);
  if (eventError) throw eventError;

  const draftIds = new Set(
    draft.lines.map((l) => l.id).filter((id): id is string => Boolean(id))
  );
  const existingIds = new Set(existingProducts.map((p) => p.id));

  const toRemove = existingProducts.filter((p) => !draftIds.has(p.id)).map((p) => p.id);
  const toInsert = draft.lines.filter((l) => !l.id);

  if (toRemove.length > 0) {
    const { error } = await supabase
      .from('pesticide_application_products')
      .delete()
      .in('id', toRemove);
    if (error) throw error;
  }

  for (let i = 0; i < draft.lines.length; i++) {
    const line = draft.lines[i];
    if (!line.id || !existingIds.has(line.id)) continue;
    const row = toProductRow(line, i + 1);
    const { error } = await supabase
      .from('pesticide_application_products')
      .update(row)
      .eq('id', line.id);
    if (error) throw error;
  }

  if (toInsert.length > 0) {
    const rows = draft.lines
      .map((line, i) => ({ line, lineNumber: i + 1 }))
      .filter(({ line }) => !line.id)
      .map(({ line, lineNumber }) => toProductRow(line, lineNumber, eventId));
    const { error } = await supabase
      .from('pesticide_application_products')
      .insert(rows);
    if (error) throw error;
  }
}

export async function deletePesticideApplication(eventId: string): Promise<void> {
  const { error } = await supabase
    .from('pesticide_applications')
    .delete()
    .eq('id', eventId);
  if (error) throw error;
}

/** Map an existing event into form drafts. */
export function eventToDraft(
  event: PesticideApplicationWithProducts
): PesticideApplicationDraft {
  return {
    event: {
      application_date: event.application_date || '',
      application_time: event.application_time || '',
      area_applied: event.area_applied || '',
      area_size: event.area_size || '',
      method: event.method || '',
      operator_id: event.operator_id != null ? String(event.operator_id) : '',
      applicator_license: event.applicator_license || '',
      recommended_by: event.recommended_by != null ? String(event.recommended_by) : '',
      equipment_used: event.equipment_used || '',
      temperature: event.temperature || '',
      wind_speed: event.wind_speed || '',
      wind_direction: event.wind_direction || '',
      humidity: event.humidity || '',
      weather_conditions: event.weather_conditions || '',
      worker_protection_exchange: Boolean(event.worker_protection_exchange),
      worker_protection_requirements: event.worker_protection_requirements || '',
      wps_contact_name: event.wps_contact_name || '',
      wps_contact_date: event.wps_contact_date || '',
      wps_contact_time: event.wps_contact_time || '',
      supervisor_name: event.supervisor_name || '',
      supervisor_license: event.supervisor_license || '',
      notes: event.notes || '',
      holes: event.holes ?? [],
      surfaces: event.surfaces ?? [],
      acres: event.acres != null ? String(event.acres) : '',
      gallons_mixed: event.gallons_mixed != null ? String(event.gallons_mixed) : '',
      gallons_sprayed: event.gallons_sprayed != null ? String(event.gallons_sprayed) : '',
      tank_count: event.tank_count != null ? String(event.tank_count) : '',
      // Carried so an edit of a leftover record does not reset the flag to
      // false and write the stock move the record was written to avoid.
      stock_excluded: Boolean(event.stock_excluded),
    },
    lines: (event.products ?? [])
      .slice()
      .sort((a, b) => (a.line_number ?? 0) - (b.line_number ?? 0))
      .map((p) => productToLineDraft(p)),
  };
}

export function productToLineDraft(p: PesticideApplicationProduct): ProductLineDraft {
  return {
    // Client-only React key: guarded so a plain http LAN URL, where crypto has
    // no randomUUID, does not throw while an old record is being opened.
    key: newKey(),
    id: p.id,
    product_name: p.product_name || '',
    epa_registration_number: p.epa_registration_number || '',
    active_ingredient: p.active_ingredient || '',
    manufacturer: p.manufacturer || '',
    epa_lot_number: p.epa_lot_number || '',
    application_rate: p.application_rate || '',
    rate_unit: p.rate_unit || 'oz/1000sqft',
    total_amount_used: p.total_amount_used || '',
    amount_per_tank: p.amount_per_tank || '',
    rei_hours: p.rei_hours != null ? String(p.rei_hours) : '',
    target_pest: p.target_pest || '',
    method: p.method || '',
    product_id: p.product_id ?? null,
    total_used: p.total_used != null ? String(p.total_used) : '',
    total_used_unit: p.total_used_unit || '',
  };
}

// ============================================================
// Inventory: the stock ledger, on hand, and the product's package
// ============================================================
//
// On hand is read from turfsheet.inventory_on_hand, never from a stored column.
// The view applies the rule the ledger is built on: the latest shed count plus
// every move after it. The page therefore never has to add anything up itself
// and can never disagree with the database.

/** Every product's on hand, including the ones nobody has counted yet. */
export async function fetchInventoryOnHand(): Promise<InventoryOnHand[]> {
  const { data, error } = await supabase
    .from('inventory_on_hand')
    .select('*')
    .order('product_name');
  if (error) throw error;
  return (data ?? []) as InventoryOnHand[];
}

/**
 * The moves for one product, newest first. Read-only: a move is history, so
 * there is no edit and no delete here on purpose.
 */
export async function fetchStockMoves(productId: number): Promise<StockMove[]> {
  const { data, error } = await supabase
    .from('stock_moves')
    .select('*')
    .eq('product_id', productId)
    .order('occurred_on', { ascending: false })
    .order('id', { ascending: false })
    .limit(200);
  if (error) throw error;
  return (data ?? []) as StockMove[];
}

/** What the app may write: a delivery, or a shed count. Nothing else. */
export interface StockMoveDraft {
  product_id: number;
  occurred_on: string;
  kind: 'received' | 'corrected';
  /** Positive, in the product's stock unit. A corrected amount may be zero. */
  amount: number;
  note?: string | null;
}

/**
 * One row per change. The database forces the staff id to the signed-in person
 * and refuses a kind the caller's role may not write, so a refusal here is a
 * permission answer, not a client bug.
 */
export async function insertStockMove(draft: StockMoveDraft): Promise<void> {
  const { error } = await supabase.from('stock_moves').insert({
    product_id: draft.product_id,
    occurred_on: draft.occurred_on,
    kind: draft.kind,
    amount: draft.amount,
    note: draft.note?.trim() ? draft.note.trim() : null,
  });
  if (error) throw error;
}

/** A plain sentence for a refused or failed move. */
export function stockMoveErrorMessage(error: unknown, kind: 'received' | 'corrected'): string {
  const e = (error ?? {}) as { code?: string; message?: string };
  const message = typeof e.message === 'string' ? e.message.trim() : '';
  const verb = kind === 'received' ? 'receive product' : 'record a shed count';

  if (
    e.code === '42501' ||
    e.code === 'PGRST116' ||
    /row-level security|permission denied/i.test(message)
  ) {
    return `Your role may not ${verb} at this course. Nothing was saved.`;
  }
  if (e.code === '23514') {
    return kind === 'received'
      ? 'A received amount must be more than zero. Nothing was saved.'
      : 'A counted quantity cannot be below zero. Nothing was saved.';
  }
  if (message !== '') return `Stock was not saved: ${message}`;
  return 'Stock was not saved. Try again.';
}

/**
 * The package a product's stock is counted in. This is a product edit, so it
 * writes the product row rather than the ledger.
 */
export async function updateProductPackage(
  productId: number,
  packageSize: number | null,
  packageName: string | null
): Promise<void> {
  const { error } = await supabase
    .from('chemical_products')
    .update({
      package_size: packageSize,
      package_name: packageName?.trim() ? packageName.trim() : null,
    })
    .eq('id', productId);
  if (error) throw error;
}

/**
 * The kept-mix rows: gallons of a mix left in the tank for the next spray of
 * that same mix.
 *
 * Every update here is guarded by the row still being open AND still holding
 * the gallons the screen saw. A stale screen, a second tab or a double submit
 * therefore changes nothing rather than spending the same gallons twice. Zero
 * rows comes back as false, and the caller says so in its status line; a real
 * PostgREST error is thrown, and the caller still only reports it.
 */
export const KEPT_MIX_SELECT = `
  id, mix_key, mix_name, gallons, kept_on, application_id, used_on,
  used_application_id, created_at
`;

/** The rows still in the tank, newest first. */
export async function fetchOpenKeptMixes(): Promise<KeptMix[]> {
  const { data, error } = await supabase
    .from('kept_mixes')
    .select(KEPT_MIX_SELECT)
    .is('used_on', null)
    .order('kept_on', { ascending: false })
    .order('id', { ascending: false });
  if (error) throw error;
  return (data as KeptMix[] | null) ?? [];
}

/** One kept row, read fresh at save time so the credit is worked out on it. */
export async function fetchKeptMix(id: number): Promise<KeptMix | null> {
  const { data, error } = await supabase
    .from('kept_mixes')
    .select(KEPT_MIX_SELECT)
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  return (data as KeptMix | null) ?? null;
}

/** Every kept row written by one application, open or spent. */
export async function fetchKeptMixesForApplication(applicationId: string): Promise<KeptMix[]> {
  const { data, error } = await supabase
    .from('kept_mixes')
    .select(KEPT_MIX_SELECT)
    .eq('application_id', applicationId)
    .order('id', { ascending: true });
  if (error) throw error;
  return (data as KeptMix[] | null) ?? [];
}

/** Write a kept row. A failure throws so the caller can name it. */
export async function insertKeptMix(row: {
  mix_key: string;
  mix_name: string;
  gallons: number;
  kept_on: string;
  application_id: string | null;
}): Promise<void> {
  const { error } = await supabase.from('kept_mixes').insert([row]);
  if (error) throw error;
}

/** Add gallons to an open row, keeping its older kept_on. */
export async function addToKeptMix(
  id: number,
  expectedGallons: number,
  gallons: number
): Promise<boolean> {
  const { data, error } = await supabase
    .from('kept_mixes')
    .update({ gallons })
    .eq('id', id)
    .is('used_on', null)
    .eq('gallons', expectedGallons)
    .select('id');
  if (error) throw error;
  return (data ?? []).length > 0;
}

/** Spend part of an open row and leave the rest kept. */
export async function reduceKeptMix(
  id: number,
  expectedGallons: number,
  remaining: number
): Promise<boolean> {
  const { data, error } = await supabase
    .from('kept_mixes')
    .update({ gallons: remaining })
    .eq('id', id)
    .is('used_on', null)
    .eq('gallons', expectedGallons)
    .select('id');
  if (error) throw error;
  return (data ?? []).length > 0;
}

/** Close an open row: the rest went out on a record, or was dumped. */
export async function closeKeptMix(
  id: number,
  expectedGallons: number,
  usedOn: string,
  usedApplicationId: string | null
): Promise<boolean> {
  const { data, error } = await supabase
    .from('kept_mixes')
    .update({ used_on: usedOn, used_application_id: usedApplicationId })
    .eq('id', id)
    .is('used_on', null)
    .eq('gallons', expectedGallons)
    .select('id');
  if (error) throw error;
  return (data ?? []).length > 0;
}

/**
 * The staff row for a signed-in email.
 *
 * current_staff_id() matches the JWT email against lower(login_email), so the
 * screen uses the same column: the screen's idea of the caller's role and the
 * database's must not drift apart. The email comes from the session in hand, so
 * this is one query and no extra auth round trip.
 */
export async function fetchStaffByLoginEmail(email: string | null | undefined): Promise<{
  id: number;
  name: string;
  role: string;
} | null> {
  const address = (email ?? '').trim();
  if (address === '') return null;

  const { data, error } = await supabase
    .from('staff')
    .select('id, name, role')
    .ilike('login_email', address)
    .maybeSingle();
  if (error) throw error;
  return (data as { id: number; name: string; role: string } | null) ?? null;
}
