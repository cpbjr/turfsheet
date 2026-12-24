/**
 * The tank hold a product carries, and the two numbers the kept-mix credit is
 * built from.
 *
 * A tank hold is course data read off the product's label: overnight allowed,
 * same day only, a number of hours, or not checked. Nothing here is a rule the
 * code invents. A mix shows the strictest hold among its products, and "not
 * checked" is never the same as safe: it is the gray panel, never a green tick,
 * and it never outranks a value somebody actually read.
 *
 * Nothing here blocks a record. Every function returns a value, a sentence or
 * null. There is no refusal in this file, by design.
 *
 * Nothing here imports anything at runtime. The .mjs test imports this file
 * directly, and node 22 strips the type syntax on the way in.
 */

/** The four values a product's tank hold can take. */
export type TankHoldKind = 'not_checked' | 'overnight' | 'same_day' | 'hours';

/** Neutral is the gray panel. Caution is the amber one. Never green. */
export type TankHoldTone = 'neutral' | 'caution';

/** One tank hold, as the screen and the warnings read it. */
export interface TankHold {
    kind: TankHoldKind;
    /** Set only when kind is hours. */
    hours: number | null;
    /** The label's own words, quoted back to the user. */
    wording: string | null;
    /** Where that wording was read, so it can be checked again. */
    sourceUrl: string | null;
    /** True when the label recommends the same-day use rather than requiring it. */
    isRecommendation: boolean;
}

/** A hold that belongs to a named product, for a mix's strictest-hold line. */
export interface ProductTankHold extends TankHold {
    productId: number;
    productName: string;
}

/**
 * A product row as the database hands it over. Every hold column is optional:
 * a row written before this card has none of them, and a select may skip them.
 */
export interface TankHoldRow {
    tank_hold_kind?: string | null;
    tank_hold_hours?: number | string | null;
    tank_hold_wording?: string | null;
    tank_hold_source_url?: string | null;
    tank_hold_is_recommendation?: boolean | null;
    productId?: number;
    productName?: string;
}

/** What a hold reads as: a label, a tone for the panel, and a sentence. */
export interface TankHoldDescription {
    label: string;
    tone: TankHoldTone;
    detail: string;
}

/** The sentence every unchecked hold carries. It is exact on purpose. */
export const NOT_CHECKED_DETAIL = 'Not checked is not the same as safe.';

/**
 * The panel classes. Neutral is the gray panel the rest of the app uses for a
 * fact nobody has entered yet; caution is amber. There is no green here and no
 * check mark: an unread label is not a passed test.
 */
export const TANK_HOLD_TONE_CLASS: Record<TankHoldTone, string> = {
    neutral: 'text-text-secondary bg-dashboard-bg border-border-color',
    caution: 'text-amber-800 bg-amber-50 border-amber-200',
};

const KINDS: readonly TankHoldKind[] = ['not_checked', 'overnight', 'same_day', 'hours'];

const SQFT_PER_ACRE = 43560;

/** Two decimals, the precision the screen and the record compare at. */
function round2(value: number): number {
    if (!Number.isFinite(value)) return value;
    return Math.round((value + Number.EPSILON) * 100) / 100;
}

/** Four decimals: enough to keep float noise out of a mix key. */
function round4(value: number): number {
    if (!Number.isFinite(value)) return value;
    return Math.round(value * 10000) / 10000;
}

function positiveNumber(value: unknown): number | null {
    if (typeof value === 'number') {
        return Number.isFinite(value) && value > 0 ? value : null;
    }
    if (typeof value === 'string' && value.trim() !== '') {
        const parsed = Number(value.trim());
        return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
    }
    return null;
}

function textOrNull(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    return trimmed === '' ? null : trimmed;
}

/**
 * Read a product row's hold.
 *
 * A missing column, a null and an unknown word all read `not_checked`: the one
 * thing a hold must never do is turn into "safe" because nobody filled it in.
 * A clock with no usable number is unknown too, for the same reason.
 */
export function readTankHold(row: TankHoldRow | null | undefined): TankHold {
    const rawKind = textOrNull(row?.tank_hold_kind)?.toLowerCase() ?? '';
    const known = KINDS.find((kind) => kind === rawKind) ?? null;
    const kind: TankHoldKind = known ?? 'not_checked';

    const hours = kind === 'hours' ? positiveNumber(row?.tank_hold_hours) : null;

    return {
        // A clock with no number is not a clock. Read it as unknown, which is
        // the safe direction: it can never outrank a value that was read.
        kind: kind === 'hours' && hours === null ? 'not_checked' : kind,
        hours,
        wording: textOrNull(row?.tank_hold_wording),
        sourceUrl: textOrNull(row?.tank_hold_source_url),
        isRecommendation: Boolean(row?.tank_hold_is_recommendation),
    };
}

/**
 * How strict a hold is, strictest first:
 *   1. hours under 24 (a short clock; smaller hours stricter)
 *   2. same_day
 *   3. hours of 24 or more (a longer clock; smaller hours stricter)
 *   4. overnight
 *   5. not_checked
 */
function strictRank(hold: TankHold): { tier: number; hours: number } {
    switch (hold.kind) {
        case 'hours': {
            const hours = hold.hours ?? 0;
            return hours > 0 && hours < 24 ? { tier: 1, hours } : { tier: 3, hours };
        }
        case 'same_day':
            return { tier: 2, hours: 0 };
        case 'overnight':
            return { tier: 4, hours: 0 };
        default:
            return { tier: 5, hours: 0 };
    }
}

function isStricter(a: TankHold, b: TankHold): boolean {
    const ra = strictRank(a);
    const rb = strictRank(b);
    if (ra.tier !== rb.tier) return ra.tier < rb.tier;
    return ra.hours < rb.hours;
}

/** The strictest checked hold among the products, or null when none is checked. */
export function strictestTankHold(items: ProductTankHold[]): ProductTankHold | null {
    let best: ProductTankHold | null = null;
    for (const item of items ?? []) {
        if (item.kind === 'not_checked') continue;
        if (best === null || isStricter(item, best)) best = item;
    }
    return best;
}

/** True when the hold allows the mix to stand overnight. */
export function allowsOvernight(hold: TankHold | null | undefined): boolean {
    if (!hold) return false;
    if (hold.kind === 'overnight') return true;
    if (hold.kind === 'hours') return (hold.hours ?? 0) >= 24;
    return false;
}

/** The label the panel shows for a hold. */
function holdLabel(hold: TankHold): string {
    switch (hold.kind) {
        case 'same_day':
            return 'Same day only';
        case 'hours':
            return `Use within ${hold.hours ?? 0} hours`;
        case 'overnight':
            return 'Overnight allowed';
        default:
            return 'Not checked';
    }
}

/** The tone the panel shows for a hold. Not checked is neutral, never green. */
function holdTone(hold: TankHold): TankHoldTone {
    return hold.kind === 'same_day' || hold.kind === 'hours' ? 'caution' : 'neutral';
}

/**
 * A hold as one line: its label, its tone, and a detail that names the product
 * and quotes the label when that is known.
 */
export function describeTankHold(
    hold: (TankHold & { productName?: string | null }) | null | undefined,
    productName?: string | null
): TankHoldDescription {
    if (!hold || hold.kind === 'not_checked') {
        return { label: 'Not checked', tone: 'neutral', detail: NOT_CHECKED_DETAIL };
    }

    const label = holdLabel(hold);
    const name = textOrNull(productName ?? hold.productName ?? '') ?? '';
    const pieces: string[] = [];
    if (name !== '') pieces.push(`${name}:`);
    if (hold.wording !== null) pieces.push(`"${hold.wording}"`);
    else pieces.push(label.toLowerCase());
    if (hold.isRecommendation) pieces.push('(label recommendation)');

    return { label, tone: holdTone(hold), detail: `${pieces.join(' ')}.` };
}

/**
 * The hold for a whole mix.
 *
 * `unchecked` names the products nobody has read a hold for, so the missing
 * fact is visible rather than implied. The rule that matters: an unchecked
 * product beside a checked value that allows overnight keeps the mix at
 * "Not checked", because the mix as a whole is unknown. A stricter checked
 * value still wins, because it is a limit somebody actually read.
 */
export interface MixTankHold {
    kind: TankHoldKind;
    label: string;
    tone: TankHoldTone;
    detail: string;
    source: ProductTankHold | null;
    unchecked: string[];
}

export function mixTankHold(items: ProductTankHold[]): MixTankHold {
    const list = items ?? [];
    const unchecked = list.filter((item) => item.kind === 'not_checked').map((item) => item.productName);
    const strictest = strictestTankHold(list);

    if (strictest === null) {
        const detail =
            unchecked.length > 0
                ? `Not checked for: ${unchecked.join(', ')}. ${NOT_CHECKED_DETAIL}`
                : NOT_CHECKED_DETAIL;
        return {
            kind: 'not_checked',
            label: 'Not checked',
            tone: 'neutral',
            detail,
            source: null,
            unchecked,
        };
    }

    // The checked value allows overnight, but another product in the same tank
    // was never read. The mix cannot be called safe on half the label.
    if (unchecked.length > 0 && allowsOvernight(strictest)) {
        const described = describeTankHold(strictest);
        const checked = strictest.wording !== null
            ? `${strictest.productName} is checked as ${described.label}: "${strictest.wording}".`
            : `${strictest.productName} is checked as ${described.label}.`;
        return {
            kind: 'not_checked',
            label: 'Not checked',
            tone: 'neutral',
            detail: `Not checked for: ${unchecked.join(', ')}. ${checked} ${NOT_CHECKED_DETAIL}`,
            source: strictest,
            unchecked,
        };
    }

    const described = describeTankHold(strictest);
    const detail =
        unchecked.length > 0
            ? `${described.detail} Not checked for: ${unchecked.join(', ')}.`
            : described.detail;

    return {
        kind: strictest.kind,
        label: described.label,
        tone: described.tone,
        detail,
        source: strictest,
        unchecked,
    };
}

/**
 * The caution sentence a mix carries, or null when there is nothing to warn
 * about. It never says a record cannot be made.
 */
export function tankHoldWarning(mix: MixTankHold): string | null {
    if (!mix || mix.tone !== 'caution') return null;
    const wording = mix.source?.wording ?? null;
    const sourceLine = wording !== null ? ` The label says "${wording}".` : '';
    return `Tank hold: ${mix.label}.${sourceLine} The record still saves; check the label before you mix.`;
}

/**
 * The sentence for keeping a mix overnight that its hold does not allow.
 * Null when there is nothing to say, and never a refusal when there is.
 */
export function keepOvernightWarning(mix: MixTankHold, gallons: number): string | null {
    if (!(typeof gallons === 'number' && Number.isFinite(gallons) && gallons > 0)) return null;
    if (!mix || mix.kind === 'not_checked') return null;
    const source = mix.source;
    if (allowsOvernight(source)) return null;

    const wording = source?.wording ?? null;
    const sourceLine = wording !== null ? ` The label says "${wording}".` : '';
    return (
        `Keeping ${round2(gallons)} gal overnight runs past the ${mix.label} tank hold.` +
        `${sourceLine} The record still saves; check the mix before it goes out.`
    );
}

/** Whole days between two yyyy-mm-dd dates, counted on the date parts. */
function daysBetween(from: string, to: string): number | null {
    const parse = (value: string): number | null => {
        const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value ?? '').trim());
        if (!match) return null;
        const stamp = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
        return Number.isFinite(stamp) ? stamp : null;
    };
    const start = parse(from);
    const end = parse(to);
    if (start === null || end === null) return null;
    return Math.round((end - start) / 86400000);
}

/**
 * The sentence for a kept mix that is older than its own tank hold. Mix time of
 * day is not stored, so this counts whole days. Null when the hold says nothing
 * or the mix is inside it, and never a refusal either way.
 */
export function keptMixWarning(
    hold: TankHold | null | undefined,
    keptOn: string,
    sprayDate: string
): string | null {
    if (!hold || hold.kind === 'not_checked') return null;
    const days = daysBetween(keptOn, sprayDate);
    if (days === null) return null;

    let past = false;
    if (hold.kind === 'same_day') past = days > 0;
    else if (hold.kind === 'overnight') past = days > 1;
    else if (hold.kind === 'hours') past = days * 24 > (hold.hours ?? 0);
    if (!past) return null;

    const label = holdLabel(hold);
    const sourceLine = hold.wording !== null ? ` The label says "${hold.wording}".` : '';
    const dayWord = days === 1 ? 'day' : 'days';
    return (
        `Kept ${keptOn} is ${days} ${dayWord} old against a ${label} tank hold.` +
        `${sourceLine} The record still saves; check the mix before it goes out.`
    );
}

/** One recipe row, as the calculator holds it. */
export interface MixKeyProduct {
    productId: number;
    amount: number | string;
    unit: string;
    basis: string;
}

/**
 * The key that identifies a mix: its concentration per gallon of mix.
 *
 * A template mix and the same products typed by hand produce the same key. A
 * changed amount, rate, unit or product produces a different one, so kept
 * gallons can never credit a different dose. Null means "no key": a dry mix, no
 * product, or a basis this cannot convert.
 */
export function mixKeyFor(
    products: MixKeyProduct[],
    tankGallons: number,
    gallonsPerAcre: number
): string | null {
    if (!(tankGallons > 0) || !(gallonsPerAcre > 0)) return null;
    if (!Array.isArray(products) || products.length === 0) return null;

    const parts: { productId: number; text: string }[] = [];
    for (const product of products) {
        const productId = Number(product?.productId);
        if (!Number.isFinite(productId)) return null;

        const amount = typeof product.amount === 'number' ? product.amount : Number(product.amount);
        if (!Number.isFinite(amount) || amount <= 0) return null;

        let perGallon: number;
        switch (product.basis) {
            case 'per_tank':
                perGallon = amount / tankGallons;
                break;
            case 'per_acre':
                perGallon = amount / gallonsPerAcre;
                break;
            case 'per_1000sqft':
                perGallon = (amount * (SQFT_PER_ACRE / 1000)) / gallonsPerAcre;
                break;
            default:
                return null;
        }

        parts.push({ productId, text: `${productId}:${round4(perGallon)}:${product.unit}` });
    }

    parts.sort((a, b) => a.productId - b.productId);
    return `mix:${parts.map((part) => part.text).join('|')}`;
}

/**
 * How much of a kept mix the first load can use, and how much stays kept. The
 * cap is the first load only, because the credit applies to the first load only.
 */
export function keptCredit(
    keptGallons: number | null | undefined,
    firstLoadGallons: number | null | undefined
): { credited: number; remaining: number } {
    const kept =
        typeof keptGallons === 'number' && Number.isFinite(keptGallons) && keptGallons > 0
            ? keptGallons
            : 0;
    const firstLoad =
        typeof firstLoadGallons === 'number' && Number.isFinite(firstLoadGallons) && firstLoadGallons > 0
            ? firstLoadGallons
            : 0;

    const credited = round2(Math.min(kept, firstLoad));
    return { credited, remaining: round2(Math.max(0, kept - credited)) };
}

/**
 * Today's date as yyyy-mm-dd from the LOCAL calendar parts.
 *
 * Never toISOString: at 5 pm Mountain the UTC date is already tomorrow, and a
 * kept mix would read as a day older than it is.
 */
export function localDateString(date: Date = new Date()): string {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}
