/**
 * The kept-mix save decisions, as pure functions.
 *
 * A kept row says "these gallons of this mix are still in the tank". Three
 * things happen to it: a keep adds to it, a load of the same mix spends it, and
 * an edit of the record that wrote it brings it back in step. Each decision is
 * computed here, away from React and Supabase, so the page can be read as a
 * short list of writes and a test can pin every case.
 *
 * Nothing here refuses a spray record. A decision is either "do nothing" or
 * "make this one write".
 *
 * Nothing here imports anything at runtime.
 */

/** One row of turfsheet.kept_mixes. */
export interface KeptRow {
    id: number;
    mix_key: string;
    mix_name: string;
    gallons: number;
    kept_on: string;
    application_id?: string | null;
    used_on?: string | null;
    used_application_id?: string | null;
}

/** The row a keep inserts. */
export interface KeptInsertRow {
    mix_key: string;
    mix_name: string;
    gallons: number;
    kept_on: string;
    application_id: string | null;
}

export type KeptKeepDecision =
    | { kind: 'none' }
    | { kind: 'insert'; row: KeptInsertRow }
    | { kind: 'add'; id: number; expectedGallons: number; gallons: number };

export type KeptConsumeDecision =
    | { kind: 'none' }
    | { kind: 'reduce'; id: number; expectedGallons: number; remaining: number }
    | {
          kind: 'close';
          id: number;
          expectedGallons: number;
          used_on: string;
          used_application_id: string | null;
      };

export type KeptEditDecision =
    | { kind: 'none' }
    | { kind: 'update'; id: number; expectedGallons: number; gallons: number }
    | { kind: 'close'; id: number; expectedGallons: number; used_on: string }
    | { kind: 'already_used' };

/** Two decimals, the precision the screen and the row compare at. */
function round2(value: number): number {
    if (!Number.isFinite(value)) return value;
    return Math.round((value + Number.EPSILON) * 100) / 100;
}

function isOpen(row: KeptRow): boolean {
    return row.used_on === null || row.used_on === undefined || row.used_on === '';
}

/**
 * What a keep answer writes.
 *
 * Only the keep phrase writes a row. A blank answer writes none, even though
 * the form's own note path reads a blank as "kept": the note already says what
 * happened, and a row with no destination behind it would be an assertion
 * nobody made.
 *
 * A mix that is already open takes the gallons instead of growing a second
 * row, and keeps its older kept_on, so old mix never looks fresh.
 */
export function keptKeepDecision(input: {
    keepPhrase: boolean;
    gallons: number;
    mixKey: string | null;
    mixName: string;
    applicationDate: string;
    applicationId: string | null;
    openRow: KeptRow | null;
}): KeptKeepDecision {
    const gallons = typeof input.gallons === 'number' && Number.isFinite(input.gallons) ? input.gallons : 0;
    if (!input.keepPhrase) return { kind: 'none' };
    if (!(gallons > 0)) return { kind: 'none' };
    const mixKey = String(input.mixKey ?? '').trim();
    if (mixKey === '') return { kind: 'none' };

    if (input.openRow) {
        return {
            kind: 'add',
            id: input.openRow.id,
            expectedGallons: input.openRow.gallons,
            gallons: round2(input.openRow.gallons + gallons),
        };
    }

    const name = String(input.mixName ?? '').trim();
    return {
        kind: 'insert',
        row: {
            mix_key: mixKey,
            mix_name: name === '' ? mixKey : name,
            gallons: round2(gallons),
            kept_on: input.applicationDate,
            application_id: input.applicationId,
        },
    };
}

/**
 * What a saved load does to the row it was credited from.
 *
 * The guard is the caller's: it passes the gallons the screen saw as
 * expectedGallons, so a row another screen already changed is not silently
 * overwritten.
 */
export function keptConsumeDecision(input: {
    keptRow: KeptRow | null;
    credited: number;
    applicationDate: string;
    applicationId: string | null;
}): KeptConsumeDecision {
    const row = input.keptRow;
    if (!row) return { kind: 'none' };
    if (!isOpen(row)) return { kind: 'none' };
    const credited =
        typeof input.credited === 'number' && Number.isFinite(input.credited) ? input.credited : 0;
    if (!(credited > 0)) return { kind: 'none' };

    const remaining = round2(Math.max(0, row.gallons - credited));
    if (remaining > 0) {
        return { kind: 'reduce', id: row.id, expectedGallons: row.gallons, remaining };
    }
    return {
        kind: 'close',
        id: row.id,
        expectedGallons: row.gallons,
        used_on: input.applicationDate,
        used_application_id: input.applicationId,
    };
}

/**
 * What an edit of the record does to the row that record wrote.
 *
 * An open row follows the edited leftover. A row that was already spent stays
 * spent: its gallons went into a later load, and rewriting the amount would
 * make that later load's arithmetic wrong.
 */
export function keptEditDecision(input: {
    rows: KeptRow[];
    leftover: number;
    applicationDate: string;
}): KeptEditDecision {
    const rows = Array.isArray(input.rows) ? input.rows : [];
    if (rows.length === 0) return { kind: 'none' };

    const open = rows.find((row) => isOpen(row)) ?? null;
    const leftover =
        typeof input.leftover === 'number' && Number.isFinite(input.leftover) ? input.leftover : 0;

    if (open) {
        if (leftover > 0) {
            return {
                kind: 'update',
                id: open.id,
                expectedGallons: open.gallons,
                gallons: round2(leftover),
            };
        }
        return {
            kind: 'close',
            id: open.id,
            expectedGallons: open.gallons,
            used_on: input.applicationDate,
        };
    }

    return { kind: 'already_used' };
}
