/**
 * The inventory arithmetic: converting a unit, reading on hand off the move
 * ledger, and comparing a plan's need against what the shed holds.
 *
 * On hand is never a stored running column. It is the latest shed count plus
 * every move after it, ordered by (occurred_on, id): a spray dated before that
 * count changes nothing, because the count already saw it. The database view
 * turfsheet.inventory_on_hand computes the same rule in SQL, so the screen and
 * the ledger cannot disagree.
 *
 * A weight is never read as a volume. `oz` is the ambiguous one: the ledger
 * treats it as weight, which is why a product also carries liquid_or_dry and a
 * line whose unit sits in the other group is reported as not counted instead of
 * being coerced.
 *
 * Nothing here imports anything at runtime. The .mjs test imports this file
 * directly, and node 22 strips the type syntax on the way in.
 */

/** The units a product's stock is kept in. Anything else is refused. */
export type StockUnit = 'lbs' | 'oz' | 'gal' | 'qt' | 'pt' | 'fl oz';

/** The two families a unit belongs to. A unit never converts across them. */
export type UnitGroup = 'weight' | 'volume';

export type ConvertResult = { ok: true; value: number } | { ok: false; error: string };

const UNITS: readonly StockUnit[] = ['lbs', 'oz', 'gal', 'qt', 'pt', 'fl oz'];

/**
 * How many of the group's base unit one of this unit holds.
 * Weight is kept in ounces, volume in fluid ounces. Only the ratios matter, so
 * the choice of base never shows in a result.
 */
const IN_BASE: Record<StockUnit, number> = {
    oz: 1,
    lbs: 16,
    'fl oz': 1,
    pt: 16,
    qt: 32,
    gal: 128,
};

const GROUP_OF: Record<StockUnit, UnitGroup> = {
    oz: 'weight',
    lbs: 'weight',
    'fl oz': 'volume',
    pt: 'volume',
    qt: 'volume',
    gal: 'volume',
};

/** A unit as written, lower-cased and trimmed, or null when it is not one. */
function normaliseUnit(unit: unknown): StockUnit | null {
    if (typeof unit !== 'string') return null;
    const text = unit.trim().toLowerCase();
    return (UNITS as readonly string[]).includes(text) ? (text as StockUnit) : null;
}

/** The family a unit belongs to, or null when it is not a unit we keep stock in. */
export function unitGroup(unit: unknown): UnitGroup | null {
    const normalised = normaliseUnit(unit);
    return normalised ? GROUP_OF[normalised] : null;
}

/** Three decimals, the precision of the stock_moves amount column. */
function round3(value: number): number {
    return Math.round(value * 1000) / 1000;
}

/**
 * Convert an amount from one unit to another inside the same group.
 *
 * Refuses, rather than guesses, when the units are unknown or sit in different
 * groups: a weight read as a volume is the one error that would quietly empty a
 * shed. The database trigger refuses on the same rule, so a saved spray and a
 * planned one agree about what counts.
 */
export function convertAmount(
    amount: number,
    fromUnit: unknown,
    toUnit: unknown
): ConvertResult {
    const from = normaliseUnit(fromUnit);
    const to = normaliseUnit(toUnit);

    if (!from) {
        return { ok: false, error: `Unknown unit: ${String(fromUnit)}.` };
    }
    if (!to) {
        return { ok: false, error: `Unknown unit: ${String(toUnit)}.` };
    }
    if (!Number.isFinite(amount)) {
        return { ok: false, error: 'The amount is not a number.' };
    }

    const fromGroup = GROUP_OF[from];
    const toGroup = GROUP_OF[to];
    if (fromGroup !== toGroup) {
        return {
            ok: false,
            error: `${from} is a ${fromGroup} and ${to} is a ${toGroup}. A weight is never converted to a volume.`,
        };
    }
    if (from === to) return { ok: true, value: amount };

    return { ok: true, value: round3((amount * IN_BASE[from]) / IN_BASE[to]) };
}

/** One row off the ledger, in the shape the view returns. */
export interface StockMoveLike {
    id: number | string;
    /** The date the move happened, as YYYY-MM-DD. */
    occurredOn: string;
    /** received, sprayed, corrected or reversal. */
    kind: string;
    /** Signed, in the product's stock unit. A corrected row is the counted total. */
    amount: number | string | null;
}

/** A numeric column arrives as a string through PostgREST; a missing one is 0. */
function toNumber(value: number | string | null | undefined): number {
    if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
    if (typeof value === 'string') {
        const parsed = Number(value);
        return Number.isFinite(parsed) ? parsed : 0;
    }
    return 0;
}

/** Order by date, then by id, so two moves on one day keep their order. */
function isAfter(a: StockMoveLike, b: StockMoveLike): boolean {
    if (a.occurredOn !== b.occurredOn) return a.occurredOn > b.occurredOn;
    return toNumber(a.id) > toNumber(b.id);
}

/**
 * On hand from the ledger: the latest shed count plus every move after it.
 *
 * With no count the sum of every delta is the answer. With a count, everything
 * at or before it is already inside the counted number, so only later moves
 * count. A negative result is returned as it is: the spray happened, and the
 * screen flags it rather than hiding it.
 */
export function onHandFromMoves(moves: readonly StockMoveLike[]): number {
    let latestCount: StockMoveLike | null = null;
    for (const move of moves) {
        if (move.kind !== 'corrected') continue;
        if (latestCount === null || isAfter(move, latestCount)) latestCount = move;
    }

    let total = 0;
    if (latestCount === null) {
        for (const move of moves) total += toNumber(move.amount);
        return round3(total);
    }

    total = toNumber(latestCount.amount);
    for (const move of moves) {
        if (move === latestCount) continue;
        if (isAfter(move, latestCount)) total += toNumber(move.amount);
    }
    return round3(total);
}

/** A quantity without trailing zeros: 150, 150.5, 16.67, -0.3. */
function formatQuantity(value: number): string {
    const rounded = round3(value);
    return String(Number.isInteger(rounded) ? rounded : Number(rounded.toFixed(3)));
}

/** `1 bag` stays singular, `3 bags` is plural. A word already plural is left alone. */
function pluralise(name: string, count: number): string {
    const trimmed = name.trim();
    if (trimmed === '') return count === 1 ? 'package' : 'packages';
    if (Math.abs(count) === 1) return trimmed;
    return /s$/i.test(trimmed) ? trimmed : `${trimmed}s`;
}

/**
 * On hand with the packages beside it: `150 lbs (3 bags)`.
 *
 * With no package size, or a package size that cannot be a count (zero or
 * negative), only the amount is shown. A count of zero packages would be noise,
 * so it is left out too.
 */
export function formatOnHand(
    onHand: number | string,
    packageSize?: number | string | null,
    packageName?: string | null,
    unit: string = 'lbs'
): string {
    const amount = Number.isFinite(Number(onHand)) ? Number(onHand) : 0;
    const base = `${formatQuantity(amount)} ${unit}`;

    const size = toNumber(packageSize ?? null);
    if (!(size > 0) || amount === 0) return base;

    const packages = amount / size;
    const label = typeof packageName === 'string' && packageName.trim() !== ''
        ? pluralise(packageName, packages)
        : pluralise('', packages);
    return `${base} (${formatQuantity(packages)} ${label})`;
}

/**
 * True when a role is in a course's list, ignoring case and padding.
 *
 * The database compares a role the same way in may_write_stock_move, so the
 * screen hiding a button and the policy refusing the row agree about who may
 * do what. The screen is a convenience: the policy is the gate.
 */
export function roleAllowed(
    role: string | null | undefined,
    roles: readonly string[] | null | undefined
): boolean {
    if (typeof role !== 'string') return false;
    const wanted = role.trim().toLowerCase();
    if (wanted === '') return false;
    if (!Array.isArray(roles)) return false;
    return roles.some(
        (entry) => typeof entry === 'string' && entry.trim().toLowerCase() === wanted
    );
}

/** One product's need for the planned job. */
export interface StockNeed {
    /** Null when the line carries no library product. */
    productId: number | null;
    /** Null when the line carries no numeric total. */
    needed: number | null;
    /** The unit the need is stated in. */
    unit?: string | null;
}

/** One product's on hand, as the view returns it. */
export interface StockOnHandRow {
    productId: number;
    onHand: number | string | null;
    stockUnit?: string | null;
}

export interface StockCheckRow {
    productId: number | null;
    needed: number;
    onHand: number;
    shortBy: number;
    /** True when this line could not be compared at all. */
    notCounted: boolean;
}

/**
 * Needed against on hand, one row per product line.
 *
 * A line is not counted when it has no product, no numeric total, sits in a
 * unit that cannot be compared with the product's stock unit, or belongs to a
 * product with no moves yet. A line that cannot be counted never claims a
 * shortage: the screen says "not counted" so nobody reads a blank as covered.
 *
 * `movesMissing` is the set of product ids with no ledger rows at all, which the
 * view reports as a move count of zero.
 */
export function stockCheck(
    neededByProduct: readonly StockNeed[],
    onHand: readonly StockOnHandRow[] | Record<number, number>,
    movesMissing: readonly (number | null)[] = []
): StockCheckRow[] {
    const rows = new Map<number, StockOnHandRow>();
    if (Array.isArray(onHand)) {
        for (const row of onHand) rows.set(Number(row.productId), row);
    } else {
        for (const [key, value] of Object.entries(onHand)) {
            rows.set(Number(key), { productId: Number(key), onHand: value });
        }
    }

    const missing = new Set(
        movesMissing.filter((id): id is number => typeof id === 'number').map(Number)
    );

    return neededByProduct.map((need) => {
        const productId = typeof need.productId === 'number' ? need.productId : null;
        const needed = Number.isFinite(need.needed as number) ? (need.needed as number) : 0;
        const blank: StockCheckRow = {
            productId,
            needed,
            onHand: 0,
            shortBy: 0,
            notCounted: true,
        };

        if (productId === null) return blank;
        if (need.needed === null || !Number.isFinite(need.needed as number)) return blank;

        const row = rows.get(productId);
        if (!row) return blank;

        const onHandAmount = toNumber(row.onHand);
        if (missing.has(productId)) return blank;

        // The stock unit is what the ledger is kept in. Without one, the
        // product is treated as dry weight, the column default.
        const stockUnit = row.stockUnit ?? 'lbs';
        const needUnit = need.unit ?? stockUnit;

        const converted = convertAmount(needed, needUnit, stockUnit);
        if (!converted.ok) return blank;

        const shortBy = converted.value - onHandAmount;
        return {
            productId,
            needed: converted.value,
            onHand: onHandAmount,
            shortBy: shortBy > 0 ? round3(shortBy) : 0,
            notCounted: false,
        };
    });
}
