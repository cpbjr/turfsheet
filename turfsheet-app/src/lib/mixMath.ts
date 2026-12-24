/**
 * The mix calculator's arithmetic, kept away from React and Supabase so it can
 * be run under node and reasoned about on its own.
 *
 * A recipe is written per tank: "100 lbs of this in a 300 gallon tank". A plan
 * asks for more or less than one tank, so every amount is scaled from the
 * recipe tank to the gallons actually mixed, and the amounts applied are scaled
 * from the recipe tank to the gallons actually sprayed. Mixed and sprayed are
 * different facts: a 300 gallon tank that put out 280 gallons leaves 20 behind,
 * and the record stores both numbers, never their difference.
 *
 * The only import is the kept-mix credit helper, which is itself import free, so
 * the .mjs test can still import this file directly and node 22 strips the type
 * syntax on the way in.
 */

import { keptCredit } from './tankHold.ts';

/** The units a label writes an amount in. Anything else is refused. */
export type AmountUnit = 'lbs' | 'oz' | 'gal' | 'qt' | 'pt' | 'fl oz';

/**
 * What a recipe amount is measured against.
 * - per_tank: the amount goes in every tank, whatever the tank size.
 * - per_acre: the amount goes on every acre the tank covers.
 * - per_1000sqft: the amount goes on every 1,000 sq ft the tank covers.
 */
export type RecipeBasis = 'per_tank' | 'per_acre' | 'per_1000sqft';

/** One product row read off a recipe, in a shape the math can use. */
export interface RecipeProduct {
    productId: number;
    amount: number;
    unit: AmountUnit;
    basis: RecipeBasis;
}

/** A recipe's stored products JSONB entry, before it is checked. */
export interface RecipeProductEntry {
    productId?: unknown;
    amount?: unknown;
    unit?: unknown;
    basis?: unknown;
    /** The old shape's keys. Present only on rows written before this card. */
    rate?: unknown;
    rateUnit?: unknown;
}

/** A recipe as the database holds it. */
export interface Recipe {
    /** Gallons the recipe's amounts are written for. Zero means a dry mix. */
    tankGallons?: number | null;
    /** Gallons of carrier the recipe covers one acre with. */
    gallonsPerAcre?: number | null;
    /** The stored products JSONB. */
    products?: unknown;
}

export type ParsedRecipeProduct =
    | { ok: true; productId: number; amount: number; unit: AmountUnit; basis: RecipeBasis }
    | { ok: false; error: string };

/** One load to mix: a full tank or the last, part-full one. */
export interface PlanLoad {
    kind: 'full' | 'partial';
    gallons: number;
    /** Gallons of this load that came from kept mix. Only the first load has any. */
    keptGallons: number;
    /** Gallons of this load that need fresh product: gallons - keptGallons. */
    freshGallons: number;
    products: { productId: number; amount: number; unit: AmountUnit }[];
}

/** One product's total, summed across the recipe. */
export interface ProductTotal {
    productId: number;
    amount: number;
    unit: AmountUnit;
}

export interface PlanInput {
    recipe: Recipe;
    /** Acres from the selected holes. Zero when no acreage is entered. */
    holesAcres?: number | null;
    /** Acres typed by the user. Wins over holesAcres. */
    acres?: number | null;
    /** Gallons mixed, typed or linked. Wins over acres and tanks. */
    gallonsMixed?: number | null;
    /** Gallons actually sprayed. Defaults to gallons mixed. */
    gallonsSprayed?: number | null;
    /** Tanks, decimals allowed. Wins only when nothing above is given. */
    tanks?: number | null;
    /**
     * The sprayer's tank size, when it differs from the recipe tank: a 300
     * gallon recipe still goes out through a 175 gallon machine. Defaults to
     * the recipe tank.
     */
    loadTankGallons?: number | null;
    /**
     * Gallons of already-mixed product still in the tank from last time. They
     * fill the first load, so only the rest of that load needs fresh product.
     */
    keptGallons?: number | null;
}

export type PlanResult =
    | {
          ok: true;
          acres: number;
          gallonsMixed: number;
          gallonsSprayed: number;
          /** gallonsMixed - gallonsSprayed. Negative means sprayed more than mixed. */
          leftover: number;
          tankCount: number;
          loads: PlanLoad[];
          totals: ProductTotal[];
          /** Gallons of kept mix the first load used. */
          keptCredited: number;
          /** Gallons of kept mix still kept after this load. */
          keptRemaining: number;
      }
    | { ok: false; error: string };

/** What the record stores, computed by the same function the screen uses. */
export interface RecordTotalsInput extends PlanInput {
    holes?: number[] | null;
    surfaces?: string[] | null;
}

const UNITS: readonly AmountUnit[] = ['lbs', 'oz', 'gal', 'qt', 'pt', 'fl oz'];
const BASES: readonly RecipeBasis[] = ['per_tank', 'per_acre', 'per_1000sqft'];
const SQFT_PER_ACRE = 43560;

/** Two decimal places, the precision the screen and the record compare at. */
export function round2(value: number): number {
    if (!Number.isFinite(value)) return value;
    return Math.round((value + Number.EPSILON) * 100) / 100;
}

function isFiniteNumber(value: unknown): value is number {
    return typeof value === 'number' && Number.isFinite(value);
}

/** A number from a number or a numeric string. Anything else is null. */
function toNumber(value: unknown): number | null {
    if (isFiniteNumber(value)) return value;
    if (typeof value === 'string' && value.trim() !== '') {
        const parsed = Number(value.trim());
        return Number.isFinite(parsed) ? parsed : null;
    }
    return null;
}

function toPositiveInt(value: unknown): number | null {
    const parsed = toNumber(value);
    if (parsed === null) return null;
    return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function describe(value: unknown): string {
    if (value === undefined) return 'nothing';
    if (typeof value === 'string') return `"${value}"`;
    if (value === null) return 'null';
    // Objects and arrays are not worth printing in full in an error line.
    if (typeof value === 'object') return typeof value;
    return String(value);
}

/**
 * Read one stored product entry.
 *
 * The new shape is {productId, amount, unit, basis}. The old shape was
 * {productId, rate, rateUnit} and cannot be read, because "oz/1000sqft" says
 * what the rate is per but not whether it is per tank or per acre. A row that
 * cannot be read is refused with a message naming the field and the value. It
 * is never treated as zero: zero prints a mix sheet that omits a product.
 */
export function parseRecipeProduct(entry: unknown): ParsedRecipeProduct {
    if (entry === null || typeof entry !== 'object') {
        return { ok: false, error: `A product entry must be an object, got ${describe(entry)}.` };
    }
    const row = entry as RecipeProductEntry;
    const productId = toPositiveInt(row.productId);
    const label = productId === null ? 'A product entry' : `Product ${productId}`;

    if (productId === null) {
        return {
            ok: false,
            error: `A product entry has no usable productId (got ${describe(row.productId)}).`,
        };
    }

    const unitRaw = typeof row.unit === 'string' ? row.unit.trim().toLowerCase() : null;
    if (unitRaw === null) {
        return {
            ok: false,
            error: `${label}: no unit (got ${describe(row.unit)}). Use one of ${UNITS.join(', ')}.`,
        };
    }
    const unit = UNITS.find((u) => u === unitRaw);
    if (!unit) {
        return {
            ok: false,
            error: `${label}: unit ${describe(row.unit)} is not one of ${UNITS.join(', ')}.`,
        };
    }

    const basisRaw = typeof row.basis === 'string' ? row.basis.trim().toLowerCase() : null;
    if (basisRaw === null) {
        return {
            ok: false,
            error: `${label}: no basis (got ${describe(row.basis)}). Use one of ${BASES.join(', ')}.`,
        };
    }
    const basis = BASES.find((b) => b === basisRaw);
    if (!basis) {
        return {
            ok: false,
            error: `${label}: basis ${describe(row.basis)} is not one of ${BASES.join(', ')}.`,
        };
    }

    const amount = toNumber(row.amount);
    if (amount === null || amount < 0) {
        return {
            ok: false,
            error: `${label}: amount ${describe(row.amount)} is not a number of 0 or more.`,
        };
    }

    return { ok: true, productId, amount, unit, basis };
}

/**
 * How much of a product goes in one full recipe tank.
 * per_tank is the amount as written. The other two bases are converted through
 * the recipe's own water rate, so the number of acres a tank covers is
 * tankGallons / gallonsPerAcre.
 */
export function perTankAmount(
    product: Pick<RecipeProduct, 'amount' | 'basis'>,
    recipeTankGallons: number,
    gallonsPerAcre: number
): number {
    switch (product.basis) {
        case 'per_tank':
            return product.amount;
        case 'per_acre':
            if (!(gallonsPerAcre > 0)) {
                throw new Error(
                    'A per-acre amount needs a gallons per acre rate on the recipe. Nothing was scaled.'
                );
            }
            return (product.amount * recipeTankGallons) / gallonsPerAcre;
        case 'per_1000sqft': {
            if (!(gallonsPerAcre > 0)) {
                throw new Error(
                    'A per-1,000 sq ft amount needs a gallons per acre rate on the recipe. Nothing was scaled.'
                );
            }
            const acresPerTank = recipeTankGallons / gallonsPerAcre;
            return (product.amount * (acresPerTank * SQFT_PER_ACRE)) / 1000;
        }
    }
}

/**
 * Split a number of gallons into loads: whole tanks first, then at most one
 * part-full load. An exact multiple has no partial load. Zero gallons is zero
 * loads, which is what a plan with nothing entered looks like.
 */
export function planLoads(
    totalGallons: number,
    tankGallons: number
): { loads: PlanLoad[]; tankCount: number } {
    if (!(tankGallons > 0)) {
        throw new Error(
            `Tank size must be greater than 0 to plan loads, got ${describe(tankGallons)}.`
        );
    }
    const total = isFiniteNumber(totalGallons) && totalGallons > 0 ? totalGallons : 0;
    if (total === 0) return { loads: [], tankCount: 0 };

    const fullCount = Math.floor(total / tankGallons + 1e-9);
    const remainder = round2(total - fullCount * tankGallons);

    const loads: PlanLoad[] = [];
    for (let i = 0; i < fullCount; i++) {
        loads.push({ kind: 'full', gallons: tankGallons, keptGallons: 0, freshGallons: tankGallons, products: [] });
    }
    if (remainder > 0) {
        loads.push({ kind: 'partial', gallons: remainder, keptGallons: 0, freshGallons: remainder, products: [] });
    }

    return { loads, tankCount: round2(total / tankGallons) };
}

/** Gallons a number of tanks holds. Decimals are allowed: 1.5 tanks of 300. */
export function gallonsFromTanks(tanks: number, tankGallons: number): number {
    return round2(tanks * tankGallons);
}

/** Acres a number of gallons covers at a gallons-per-acre rate. */
export function acresFromGallons(gallons: number, gallonsPerAcre: number): number {
    if (!(gallonsPerAcre > 0)) {
        throw new Error('Acres need a gallons per acre rate greater than 0.');
    }
    return round2(gallons / gallonsPerAcre);
}

/** Tanks a number of gallons fills. */
export function tanksFromGallons(gallons: number, tankGallons: number): number {
    if (!(tankGallons > 0)) {
        throw new Error('Tanks need a tank size greater than 0.');
    }
    return round2(gallons / tankGallons);
}

/**
 * A recipe that adds no water: a granular application, or one whose tank size
 * was never filled in. It never has a water rate to divide by, so the screen
 * must not show gallons for it and the math must not fall back to 2.
 */
export function isDryRecipe(recipe: Recipe): boolean {
    const tank = toNumber(recipe.tankGallons) ?? 0;
    const rate = toNumber(recipe.gallonsPerAcre) ?? 0;
    return !(tank > 0) || !(rate > 0);
}

/** Sum amounts by product and unit, keeping the order the products came in. */
function sumByProduct(rows: { productId: number; amount: number; unit: AmountUnit }[]): ProductTotal[] {
    const totals: ProductTotal[] = [];
    for (const row of rows) {
        const found = totals.find((t) => t.productId === row.productId && t.unit === row.unit);
        if (found) found.amount += row.amount;
        else totals.push({ productId: row.productId, amount: row.amount, unit: row.unit });
    }
    return totals;
}

function readProducts(products: unknown): { ok: true; rows: RecipeProduct[] } | { ok: false; error: string } {
    if (products === undefined || products === null) return { ok: true, rows: [] };
    if (!Array.isArray(products)) {
        return {
            ok: false,
            error: `The recipe's products must be a list, got ${describe(products)}. Pick a product.`,
        };
    }
    const rows: RecipeProduct[] = [];
    for (let i = 0; i < products.length; i++) {
        const parsed = parseRecipeProduct(products[i]);
        if (!parsed.ok) {
            return { ok: false, error: `Row ${i + 1}: ${parsed.error}` };
        }
        rows.push({
            productId: parsed.productId,
            amount: parsed.amount,
            unit: parsed.unit,
            basis: parsed.basis,
        });
    }
    return { ok: true, rows };
}

/**
 * Plan one mix: how many loads, what goes in each, and what was actually
 * applied.
 *
 * Gallons mixed come from the first of: the typed gallons, the typed acres, the
 * typed tanks, the acreage of the selected holes. Gallons sprayed default to
 * gallons mixed and are the only driver of the product totals and the leftover.
 * Acres are the sprayed gallons divided by the water rate.
 */
export function planApplication(input: PlanInput): PlanResult {
    const recipe = input.recipe ?? {};
    const parsed = readProducts(recipe.products);
    if (!parsed.ok) return { ok: false, error: parsed.error };
    const products = parsed.rows;

    const recipeTank = toNumber(recipe.tankGallons) ?? 0;
    const gallonsPerAcre = toNumber(recipe.gallonsPerAcre) ?? 0;

    // A tank that exists but a water rate that does not: the amount a tank
    // covers cannot be worked out, and guessing 2 is how the old calculator
    // invented a carrier rate. Refuse, and say which field is missing.
    if (recipeTank > 0 && !(gallonsPerAcre > 0)) {
        return {
            ok: false,
            error: `This recipe mixes a ${recipeTank} gal tank but sets no gallons of carrier per acre. Add gallons per acre to the mix, or set the tank size to 0 for a dry application.`,
        };
    }

    const acresGiven = toNumber(input.acres);
    const holesAcres = toNumber(input.holesAcres);
    const tanksGiven = toNumber(input.tanks);

    // Dry: no water anywhere. Amounts scale by tanks or acres, never by gallons.
    if (!(recipeTank > 0)) {
        const acres = acresGiven ?? holesAcres ?? 0;
        const tankCount = tanksGiven !== null && tanksGiven > 0 ? tanksGiven : acres > 0 ? 1 : 0;
        const rows = products.map((product) => {
            let amount: number;
            switch (product.basis) {
                case 'per_tank':
                    amount = product.amount * tankCount;
                    break;
                case 'per_acre':
                    amount = product.amount * acres;
                    break;
                case 'per_1000sqft':
                    amount = (product.amount * (acres * SQFT_PER_ACRE)) / 1000;
                    break;
            }
            return { productId: product.productId, amount, unit: product.unit };
        });
        return {
            ok: true,
            acres,
            gallonsMixed: 0,
            gallonsSprayed: 0,
            leftover: 0,
            tankCount,
            loads: [],
            totals: sumByProduct(rows),
            // No water, no mix to keep: a dry application carries no kept credit.
            keptCredited: 0,
            keptRemaining: 0,
        };
    }

    const typedMixed = toNumber(input.gallonsMixed);
    let gallonsMixed: number;
    if (typedMixed !== null) gallonsMixed = typedMixed;
    else if (acresGiven !== null) gallonsMixed = acresGiven * gallonsPerAcre;
    else if (tanksGiven !== null) gallonsMixed = tanksGiven * recipeTank;
    else if (holesAcres !== null) gallonsMixed = holesAcres * gallonsPerAcre;
    else gallonsMixed = 0;

    const typedSprayed = toNumber(input.gallonsSprayed);
    const gallonsSprayed = typedSprayed !== null ? typedSprayed : gallonsMixed;

    const loadTank = toNumber(input.loadTankGallons);
    const loadTankGallons = loadTank !== null && loadTank > 0 ? loadTank : recipeTank;

    const perTank = products.map((product) => ({
        productId: product.productId,
        unit: product.unit,
        amount: perTankAmount(product, recipeTank, gallonsPerAcre),
    }));

    const { loads, tankCount } = planLoads(gallonsMixed, loadTankGallons);

    // Kept mix fills the first load before any fresh product goes in. The cap
    // is that first load, so a 250 gal keep through a 175 gal machine credits
    // 175 and leaves 75 kept. Every later load is all fresh.
    const firstLoad = loads[0]?.gallons ?? 0;
    const { credited, remaining } = keptCredit(input.keptGallons, firstLoad);

    for (let i = 0; i < loads.length; i++) {
        const load = loads[i];
        load.keptGallons = i === 0 ? credited : 0;
        load.freshGallons = round2(load.gallons - load.keptGallons);
        load.products = perTank.map((product) => ({
            productId: product.productId,
            unit: product.unit,
            amount: (product.amount * load.freshGallons) / recipeTank,
        }));
    }

    const applied = perTank.map((product) => ({
        productId: product.productId,
        unit: product.unit,
        amount: (product.amount * gallonsSprayed) / recipeTank,
    }));

    return {
        ok: true,
        acres: round2(gallonsSprayed / gallonsPerAcre),
        gallonsMixed: round2(gallonsMixed),
        gallonsSprayed: round2(gallonsSprayed),
        // Speaks for itself: negative means more went out than was mixed, and
        // the screen flags it. Never clamped, never refused.
        leftover: round2(gallonsMixed - gallonsSprayed),
        tankCount,
        loads,
        totals: sumByProduct(applied),
        keptCredited: credited,
        keptRemaining: remaining,
    };
}

/**
 * The numbers the record stores. Same function the screen uses, so typing the
 * gallons actually sprayed in the form recomputes the totals identically.
 */
export function buildRecordTotals(input: RecordTotalsInput): PlanResult {
    return planApplication(input);
}

/** The three numbers the Area Size phrase is built from. */
export interface AreaSizeInput {
    acres?: number | string | null;
    gallonsMixed?: number | string | null;
    gallonsSprayed?: number | string | null;
}

/**
 * The Area Size phrase the record saves:
 * "<acres> acres, <mixed> gal mixed, <sprayed> gal sprayed, <left> gal left".
 *
 * It is built from the same numbers the numeric columns store, so the text can
 * never say 300 gal sprayed while the row says 280. A blank input drops its
 * clause instead of printing NaN, and left is only stated when both gallons are
 * known. A negative left keeps its minus sign: more went out than was mixed.
 */
export function describeAreaSize(input: AreaSizeInput): string {
    const acres = toNumber(input.acres);
    const mixed = toNumber(input.gallonsMixed);
    const sprayed = toNumber(input.gallonsSprayed);

    const parts: string[] = [];
    if (acres !== null) parts.push(`${round2(acres)} acres`);
    if (mixed !== null) parts.push(`${round2(mixed)} gal mixed`);
    if (sprayed !== null) parts.push(`${round2(sprayed)} gal sprayed`);
    if (mixed !== null && sprayed !== null) parts.push(`${round2(mixed - sprayed)} gal left`);
    return parts.join(', ');
}

/**
 * The holes still to do: planned holes that no record has covered yet. Sorted,
 * duplicate-free. Used by "Start next record" after a part of a mix went out.
 */
export function remainingHoles(
    planned: number[] | null | undefined,
    recorded: number[] | null | undefined
): number[] {
    const done = new Set((recorded ?? []).filter((h) => typeof h === 'number' && Number.isFinite(h)));
    const left = (planned ?? []).filter(
        (h) => typeof h === 'number' && Number.isFinite(h) && !done.has(h)
    );
    return [...new Set(left)].sort((a, b) => a - b);
}
