/**
 * One tank of a saved mix against the shelf.
 *
 * A mix is the recipe for one full tank, so the only question this module
 * answers is whether the shed holds enough for one tank. The unit rules are
 * stockMath's, not repeated here: a weight is never read as a volume, and a
 * product with no moves yet is not counted. A line that cannot be read, a line
 * whose need cannot be scaled (a per-acre amount with no water rate), and a
 * line in a unit the shelf cannot be compared with all become not counted
 * rather than a quiet zero, so nobody reads a blank as covered.
 *
 * The only imports are mixMath and stockMath, both import free themselves, so
 * the .mjs test can load this file directly and node 22 strips the types.
 */

import { parseRecipeProduct, perTankAmount } from './mixMath.ts';
import { stockCheck } from './stockMath.ts';
import type { StockCheckRow, StockNeed, StockOnHandRow } from './stockMath.ts';

export type MixStockStatus = 'enough' | 'short' | 'not_counted' | 'empty';

/** The shape turfsheet.inventory_on_hand hands back, one row per product. */
export interface MixStockOnHandRow {
    product_id: number | string;
    on_hand: number | string | null;
    stock_unit?: string | null;
    move_count?: number | string | null;
}

export interface MixStockResult {
    status: MixStockStatus;
    /** One row per stored recipe line, in recipe order. */
    rows: StockCheckRow[];
    shortCount: number;
    notCountedCount: number;
}

/** The recipe's product list as an array, or nothing when it is not stored. */
function recipeEntries(products: unknown): unknown[] {
    return Array.isArray(products) ? products : [];
}

/** The product a stored line names, when the id is a positive integer. */
function storedProductId(entry: unknown): number | null {
    if (entry === null || typeof entry !== 'object') return null;
    const raw = Number((entry as { productId?: unknown }).productId);
    return Number.isInteger(raw) && raw > 0 ? raw : null;
}

/**
 * How much of one recipe line goes in one tank, or null when it cannot be said.
 * The reader refuses an unreadable line and the scaler refuses a per-acre
 * amount with no water rate. Neither is an error on this screen: both become a
 * not-counted line.
 */
function oneTankNeed(
    entry: unknown,
    tankGallons: number,
    gallonsPerAcre: number
): { productId: number | null; needed: number | null; unit: string | null } {
    const parsed = parseRecipeProduct(entry);
    if (!parsed.ok) {
        return { productId: storedProductId(entry), needed: null, unit: null };
    }
    try {
        return {
            productId: parsed.productId,
            needed: perTankAmount(parsed, tankGallons, gallonsPerAcre),
            unit: parsed.unit,
        };
    } catch {
        return { productId: parsed.productId, needed: null, unit: parsed.unit };
    }
}

/**
 * One tank of `recipe` against `onHandRows`.
 *
 * A shortage is the more urgent fact, so it outranks a not-counted line: the
 * badge says Short for one tank and the detail names the gap. Not counted only
 * leads when nothing at all is short.
 */
export function oneTankStockCheck(
    recipe: { tankGallons?: number | null; gallonsPerAcre?: number | null; products?: unknown },
    onHandRows: readonly MixStockOnHandRow[]
): MixStockResult {
    const entries = recipeEntries(recipe?.products);
    if (entries.length === 0) {
        return { status: 'empty', rows: [], shortCount: 0, notCountedCount: 0 };
    }

    const tankGallons = Number(recipe?.tankGallons) || 0;
    const gallonsPerAcre = Number(recipe?.gallonsPerAcre) || 0;

    const needs: StockNeed[] = entries.map((entry) => {
        const { productId, needed, unit } = oneTankNeed(entry, tankGallons, gallonsPerAcre);
        return { productId, needed, unit };
    });

    const rowsOnHand: StockOnHandRow[] = (onHandRows ?? []).map((row) => ({
        productId: Number(row.product_id),
        onHand: Number(row.on_hand) || 0,
        stockUnit: row.stock_unit ?? undefined,
    }));

    // move_count 0 is the view saying nobody has counted this product yet. It
    // is passed to stockMath as the no-ledger set, which refuses to count it.
    const noCountYet: number[] = (onHandRows ?? [])
        .filter((row) => Number(row.move_count) === 0)
        .map((row) => Number(row.product_id))
        .filter((id) => Number.isFinite(id));

    const rows = stockCheck(needs, rowsOnHand, noCountYet);

    const shortCount = rows.filter((row) => !row.notCounted && row.shortBy > 0).length;
    const notCountedCount = rows.filter((row) => row.notCounted).length;

    const status: MixStockStatus =
        shortCount > 0 ? 'short' : notCountedCount > 0 ? 'not_counted' : 'enough';

    return { status, rows, shortCount, notCountedCount };
}
