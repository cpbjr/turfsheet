/**
 * Pure diff of one turfsheet.pesticide_application_audit row, for the read-only
 * history panel on the application detail modal.
 *
 * No runtime imports. The page hands in plain rows from
 * fetchApplicationHistory and this module only formats them, so a plain
 * `node src/lib/auditDiff.test.mjs` exercises the real code.
 *
 * What the trigger writes: AFTER UPDATE OR DELETE on pesticide_applications and
 * on pesticide_application_products, old_data/new_data are to_jsonb(row)
 * snapshots. The app re-sends every product line on save, so a large share of
 * product-line UPDATE rows are byte-identical noise. buildHistory drops them.
 *
 * Wording rules: an entry describes what changed. It never claims the history
 * is complete or that it proves compliance.
 */

/** One row as returned by the audit select. */
export interface PesticideAuditRow {
  id: number | string;
  table_name: string;
  record_id?: string | null;
  action: 'UPDATE' | 'DELETE' | string;
  changed_by?: string | null;
  changed_at?: string | null;
  old_data?: Record<string, unknown> | null;
  new_data?: Record<string, unknown> | null;
}

export interface AuditFieldChange {
  field: string;
  from: unknown;
  to: unknown;
}

export interface AuditEntry {
  id: number | string;
  action: 'UPDATE' | 'DELETE';
  changedAt: string | null;
  changedBy: string | null;
  table: string;
  lineLabel: string;
  changes: AuditFieldChange[];
}

/** Bookkeeping columns. A change here alone is not a change to the record. */
const SKIPPED_FIELDS = new Set(['updated_at', 'created_at', 'id', 'application_id']);

/** Field names worth special-casing for the reader. */
const FIELD_LABELS: Record<string, string> = {
  rei_hours: 'REI hours',
  epa_registration_number: 'EPA reg. #',
  // Provenance. These appear in History only if something ever changes them,
  // which the app's own edit path never does.
  entry_source: 'Source',
  source_media_path: 'Source file',
  source_transcript: 'Source transcript',
  confirmed_by_staff_id: 'Confirmed by',
  confirmed_at: 'Confirmed at',
  confirmed_via: 'Confirmed via',
};

/** Short all-caps tokens that would look wrong title-cased. */
const ACRONYMS = new Set(['rei', 'epa', 'wps', 'idapa', 'ppe', 'hoc', 'psi', 'epa#']);

/** Human label for a database column name ("rei_hours" -> "REI hours"). */
export function labelField(name: string): string {
  const key = String(name ?? '').trim();
  if (!key) return '';
  if (FIELD_LABELS[key]) return FIELD_LABELS[key];

  return key
    .split('_')
    .filter(Boolean)
    .map((word, index) => {
      const lower = word.toLowerCase();
      if (ACRONYMS.has(lower)) return lower.toUpperCase();
      if (index === 0) return lower.charAt(0).toUpperCase() + lower.slice(1);
      return lower;
    })
    .join(' ');
}

/** Display text for a jsonb value: blanks say "(blank)", objects print JSON. */
export function formatAuditValue(value: unknown): string {
  if (value === null || value === undefined) return '(blank)';
  if (typeof value === 'string') return value === '' ? '(blank)' : value;
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return String(value);
  }
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

/** Order-insensitive JSON text, so deep equality ignores key order. */
function canonicalJson(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const body = Object.keys(obj)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(obj[key])}`)
      .join(',');
    return `{${body}}`;
  }
  return JSON.stringify(value);
}

function sameValue(a: unknown, b: unknown): boolean {
  return canonicalJson(a) === canonicalJson(b);
}

function asData(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

function productName(
  oldData: Record<string, unknown> | null,
  newData: Record<string, unknown> | null
): string {
  const fromNew = newData?.product_name;
  if (typeof fromNew === 'string' && fromNew.trim()) return fromNew.trim();
  const fromOld = oldData?.product_name;
  if (typeof fromOld === 'string' && fromOld.trim()) return fromOld.trim();
  return '';
}

/** Label for the changed row: the product it belongs to, or "Record". */
function lineLabelFor(
  table: string,
  oldData: Record<string, unknown> | null,
  newData: Record<string, unknown> | null
): string {
  if (table === 'pesticide_application_products') {
    const name = productName(oldData, newData);
    return name ? `Product line: ${name}` : 'Product line';
  }
  return 'Record';
}

function diffData(
  oldData: Record<string, unknown> | null,
  newData: Record<string, unknown> | null
): AuditFieldChange[] {
  // A missing half means we cannot honestly say what changed. Report nothing.
  if (!oldData || !newData) return [];

  const keys: string[] = [];
  const seen = new Set<string>();
  for (const source of [oldData, newData]) {
    for (const key of Object.keys(source)) {
      if (seen.has(key)) continue;
      seen.add(key);
      keys.push(key);
    }
  }

  const changes: AuditFieldChange[] = [];
  for (const field of keys) {
    if (SKIPPED_FIELDS.has(field)) continue;
    const from = oldData[field];
    const to = newData[field];
    if (sameValue(from, to)) continue;
    changes.push({ field, from, to });
  }
  return changes;
}

/** One audit row -> one display entry. Pure. */
export function diffAudit(row: PesticideAuditRow): AuditEntry {
  const table = String(row?.table_name ?? '');
  const oldData = asData(row?.old_data);
  const newData = asData(row?.new_data);
  const action: 'UPDATE' | 'DELETE' = row?.action === 'DELETE' ? 'DELETE' : 'UPDATE';

  return {
    id: row?.id,
    action,
    changedAt: row?.changed_at ?? null,
    changedBy: row?.changed_by ?? null,
    table,
    lineLabel: lineLabelFor(table, oldData, newData),
    // Deletes carry no field diff: the record itself is the change. An UPDATE
    // missing a snapshot is malformed and also yields no changes.
    changes: action === 'DELETE' ? [] : diffData(oldData, newData),
  };
}

function timeValue(changedAt: string | null): number {
  if (!changedAt) return Number.NEGATIVE_INFINITY;
  const parsed = Date.parse(changedAt);
  return Number.isFinite(parsed) ? parsed : Number.NEGATIVE_INFINITY;
}

function idValue(id: number | string): number {
  const parsed = Number(id);
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Rows -> display entries, newest first (larger id wins a timestamp tie).
 * UPDATE rows whose diff is empty are dropped: the save path rewrites every
 * product line, so those rows say nothing happened.
 */
export function buildHistory(rows: PesticideAuditRow[]): AuditEntry[] {
  if (!Array.isArray(rows) || rows.length === 0) return [];

  const entries = rows
    .map((row) => diffAudit(row))
    .filter((entry) => entry.action === 'DELETE' || entry.changes.length > 0);

  return entries.sort((a, b) => {
    const timeDiff = timeValue(b.changedAt) - timeValue(a.changedAt);
    if (timeDiff !== 0 && Number.isFinite(timeDiff)) return timeDiff;
    return idValue(b.id) - idValue(a.id);
  });
}
