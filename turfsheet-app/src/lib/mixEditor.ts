/**
 * The Mixes tab editor: form state for one saved mix.
 *
 * Three jobs, all pure: read a stored row into the form, build the row the tab
 * writes, and say what stops a save. The reader is mixMath's, so the library and
 * the tab refuse the same bad line, and the editor never says "saved" about a
 * row the calculator cannot read back.
 *
 * The payload sets carrier_rate and area_sqft to null on purpose. Both are
 * leftovers from the old table, and carrier_rate carries a column default of
 * 2.0 that would otherwise land on every new row. retire writes its own column,
 * so it is never in this payload.
 */

import { parseRecipeProduct, perTankAmount } from './mixMath.ts';
import type { SprayMixTemplate } from '../types';

export interface MixDraftLine {
    productId: string;
    amount: string;
    unit: string;
    basis: string;
}

export interface MixDraft {
    id: number | null;
    name: string;
    description: string;
    tankGallons: string;
    gallonsPerAcre: string;
    lines: MixDraftLine[];
    /** Stored lines the reader could not read, so the editor can say so. */
    unreadableCount: number;
}

/** The units a line's amount can be written in. Closed list, like the calculator's. */
export const MIX_LINE_UNITS = ['lbs', 'oz', 'gal', 'qt', 'pt', 'fl oz'] as const;

/** What a line's amount is measured against. */
export const MIX_LINE_BASES = ['per_tank', 'per_acre', 'per_1000sqft'] as const;

/** An empty line. A mix always has at least one row to type in. */
function blankLine(): MixDraftLine {
    return { productId: '', amount: '', unit: 'lbs', basis: 'per_tank' };
}

/** A number from a form field, or null when the field is blank or not a number. */
function numberOf(text: string): number | null {
    const trimmed = typeof text === 'string' ? text.trim() : '';
    if (trimmed === '') return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
}

/** A stored number as the text the form shows, or '' when there is none. */
function textOf(value: number | null | undefined): string {
    return value === null || value === undefined ? '' : String(value);
}

/** The stored product list as an array, or nothing when it is not stored. */
function storedProducts(template: { products?: unknown }): unknown[] {
    return Array.isArray(template?.products) ? template.products : [];
}

/**
 * A new mix. The course's water rate is filled in when it is known, because
 * that is the number a per-acre line cannot be scaled without.
 */
export function blankMixDraft(defaultGallonsPerAcre?: number | null): MixDraft {
    const rate =
        typeof defaultGallonsPerAcre === 'number' && defaultGallonsPerAcre > 0
            ? String(defaultGallonsPerAcre)
            : '';
    return {
        id: null,
        name: '',
        description: '',
        tankGallons: '',
        gallonsPerAcre: rate,
        lines: [blankLine()],
        unreadableCount: 0,
    };
}

/**
 * A saved mix as the form shows it.
 *
 * Edit keeps the row's id and name. Copy drops the id and names the copy
 * `<name> (copy)` so it sorts next to the original, and never writes to the
 * source row. A stored line the reader refuses is left out and counted, so the
 * form can say why it is shorter than the saved mix.
 */
export function draftFromTemplate(
    template: Pick<
        SprayMixTemplate,
        'id' | 'name' | 'description' | 'tank_size_gal' | 'gallons_per_acre' | 'products'
    >,
    mode: 'edit' | 'copy'
): MixDraft {
    const lines: MixDraftLine[] = [];
    let unreadableCount = 0;

    for (const entry of storedProducts(template)) {
        const parsed = parseRecipeProduct(entry);
        if (!parsed.ok) {
            unreadableCount += 1;
            continue;
        }
        lines.push({
            productId: String(parsed.productId),
            amount: String(parsed.amount),
            unit: parsed.unit,
            basis: parsed.basis,
        });
    }

    if (lines.length === 0) lines.push(blankLine());

    return {
        id: mode === 'copy' ? null : template.id,
        name: mode === 'copy' ? `${template.name} (copy)` : template.name,
        description: template.description ?? '',
        tankGallons: textOf(template.tank_size_gal),
        gallonsPerAcre: textOf(template.gallons_per_acre),
        lines,
        unreadableCount,
    };
}

/**
 * What stops a save, in the order the form reads. An empty list means the row
 * can be written. A blank tank or water rate is allowed: a dry mix has no tank,
 * and the calculator asks for the rate itself when it plans.
 */
export function mixEditorErrors(draft: MixDraft): string[] {
    const errors: string[] = [];

    if (draft.name.trim() === '') errors.push('A name is required.');

    const chosen = draft.lines.filter((line) => line.productId.trim() !== '');
    if (chosen.length === 0) errors.push('A mix needs at least one product.');

    const tankText = draft.tankGallons.trim();
    const tank = numberOf(draft.tankGallons);
    if (tankText !== '' && !(tank !== null && tank > 0)) {
        errors.push('Tank size must be blank or greater than 0.');
    }

    const rateText = draft.gallonsPerAcre.trim();
    const rate = numberOf(draft.gallonsPerAcre);
    if (rateText !== '' && !(rate !== null && rate > 0)) {
        errors.push('Water rate must be blank or greater than 0.');
    }

    draft.lines.forEach((line, index) => {
        if (line.productId.trim() === '') return;
        const prefix = `Line ${index + 1}: `;
        const parsed = parseRecipeProduct({
            productId: line.productId,
            amount: line.amount,
            unit: line.unit,
            basis: line.basis,
        });
        if (!parsed.ok) {
            errors.push(prefix + parsed.error);
            return;
        }
        try {
            perTankAmount(parsed, tank ?? 0, rate ?? 0);
        } catch (err) {
            errors.push(prefix + (err instanceof Error ? err.message : String(err)));
        }
    });

    if (draft.unreadableCount > 0) {
        errors.push(
            `${draft.unreadableCount} stored product line(s) could not be read and are not shown. Copy the mix and add them again if you still need them.`
        );
    }

    return errors;
}

/**
 * The row the tab writes. No id, no retired_at: an insert leaves retired_at
 * NULL, and an update must not touch it. A line with no product is dropped.
 */
export function buildMixPayload(draft: MixDraft) {
    return {
        name: draft.name.trim(),
        description: draft.description.trim() === '' ? null : draft.description.trim(),
        tank_size_gal: numberOf(draft.tankGallons),
        gallons_per_acre: numberOf(draft.gallonsPerAcre),
        carrier_rate: null,
        area_sqft: null,
        products: draft.lines
            .filter((line) => line.productId.trim() !== '')
            .map((line) => ({
                productId: Number(line.productId),
                amount: Number(line.amount),
                unit: line.unit,
                basis: line.basis,
            })),
    };
}
