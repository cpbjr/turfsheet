import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Copy, Edit2, Plus, RotateCcw } from 'lucide-react';
import Modal from '../ui/Modal';
import { supabase } from '../../lib/supabase';
import { fetchInventoryOnHand } from '../../lib/pesticideData';
import { parseRecipeProduct, perTankAmount } from '../../lib/mixMath';
import { formatOnHand } from '../../lib/stockMath';
import { oneTankStockCheck } from '../../lib/mixStock';
import type { MixStockResult, MixStockStatus } from '../../lib/mixStock';
import {
    MIX_LINE_BASES,
    MIX_LINE_UNITS,
    blankMixDraft,
    buildMixPayload,
    draftFromTemplate,
    mixEditorErrors,
} from '../../lib/mixEditor';
import type { MixDraft, MixDraftLine } from '../../lib/mixEditor';
import type { ChemicalProduct, CourseSettings, InventoryOnHand, SprayMixTemplate } from '../../types';

interface MixesTabProps {
    products: ChemicalProduct[];
    courseSettings: CourseSettings | null;
}

type EditorMode = 'new' | 'edit' | 'copy';

interface EditorState {
    mode: EditorMode;
    draft: MixDraft;
}

const inputClasses =
    'w-full bg-dashboard-bg border border-border-color px-3 py-2 text-sm font-sans focus:border-turf-green outline-none';
const labelClasses =
    'block text-[0.65rem] font-heading font-black uppercase tracking-widest text-text-secondary mb-1';

/** The basis labels as a person reads them in the editor. */
const BASIS_LABELS: Record<string, string> = {
    per_tank: 'Per tank',
    per_acre: 'Per acre',
    per_1000sqft: 'Per 1,000 sq ft',
};

const STOCK_BADGE: Record<MixStockStatus, { label: string; className: string }> = {
    enough: { label: 'Enough for one tank', className: 'bg-green-100 text-green-800 border-green-300' },
    short: { label: 'Short for one tank', className: 'bg-red-100 text-red-800 border-red-300' },
    not_counted: { label: 'Not counted', className: 'bg-amber-100 text-amber-800 border-amber-300' },
    empty: { label: 'No products', className: 'bg-dashboard-bg text-text-secondary border-border-color' },
};

const EDITOR_TITLE: Record<EditorMode, string> = {
    new: 'New Mix',
    edit: 'Edit Mix',
    copy: 'Copy Mix',
};

/** A number as the screen shows it: whole where it can be, else two places. */
function amountText(value: number): string {
    if (!Number.isFinite(value)) return '0';
    return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(2)));
}

function productName(products: ChemicalProduct[], id: number | null): string {
    if (id === null) return 'Unknown product';
    return products.find((product) => product.id === id)?.name ?? `Product ${id}`;
}

function productUnit(products: ChemicalProduct[], id: number | null): string {
    if (id === null) return 'lbs';
    return products.find((product) => product.id === id)?.stock_unit ?? 'lbs';
}

/**
 * One tank of this mix: the badge, and the one sentence that says why it is not
 * green. A shortage is named with its gap, because a badge alone does not say
 * whether the shed is one bag or one pallet short.
 */
function stockDetail(stock: MixStockResult, products: ChemicalProduct[]): string | null {
    if (stock.status === 'short') {
        return stock.rows
            .filter((row) => !row.notCounted && row.shortBy > 0)
            .map(
                (row) =>
                    `Short by ${amountText(row.shortBy)} ${productUnit(products, row.productId)} ${productName(products, row.productId)}.`
            )
            .join(' ');
    }
    if (stock.status === 'not_counted') {
        const names = stock.rows
            .filter((row) => row.notCounted)
            .map((row) => productName(products, row.productId));
        return `Not counted: ${names.join(', ')}. A line is not counted when the shed has no count or its unit cannot be compared.`;
    }
    return null;
}

/** The tank and water rate summary: `300 gal tank · 40 gal/acre`, or `Dry mix`. */
function mixSummary(mix: SprayMixTemplate): string {
    const tank = Number(mix.tank_size_gal) || 0;
    if (tank === 0) return 'Dry mix';
    const parts = [`${amountText(tank)} gal tank`];
    const rate = Number(mix.gallons_per_acre) || 0;
    if (rate > 0) parts.push(`${amountText(rate)} gal/acre`);
    return parts.join(' · ');
}

/** One product line as the card shows it. */
interface LineView {
    key: string;
    name: string;
    amount: string;
    onHand: string;
    status: 'OK' | 'Short' | 'Not counted';
    statusClass: string;
}

function lineViews(
    mix: SprayMixTemplate,
    stock: MixStockResult,
    products: ChemicalProduct[]
): LineView[] {
    const entries: unknown[] = Array.isArray(mix.products) ? mix.products : [];
    const tank = Number(mix.tank_size_gal) || 0;
    const rate = Number(mix.gallons_per_acre) || 0;

    return entries.map((entry, index) => {
        const row = stock.rows[index];
        const id = row?.productId ?? null;
        const parsed = parseRecipeProduct(entry);

        let amount = 'Not counted';
        if (parsed.ok) {
            try {
                amount = `${amountText(perTankAmount(parsed, tank, rate))} ${parsed.unit}`;
            } catch {
                amount = 'Not counted';
            }
        }

        const status: LineView['status'] = row?.notCounted
            ? 'Not counted'
            : (row?.shortBy ?? 0) > 0
              ? 'Short'
              : 'OK';
        const statusClass =
            status === 'Short'
                ? 'text-red-700'
                : status === 'Not counted'
                  ? 'text-amber-700'
                  : 'text-green-700';

        const product = id === null ? undefined : products.find((p) => p.id === id);
        return {
            key: `${mix.id}-${index}`,
            name: productName(products, id),
            amount,
            onHand: formatOnHand(
                row?.onHand ?? 0,
                product?.package_size ?? null,
                product?.package_name ?? null,
                product?.stock_unit ?? 'lbs'
            ),
            status,
            statusClass,
        };
    });
}

export default function MixesTab({ products, courseSettings }: MixesTabProps) {
    const [templates, setTemplates] = useState<SprayMixTemplate[]>([]);
    const [onHand, setOnHand] = useState<InventoryOnHand[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [showRetired, setShowRetired] = useState(false);
    const [editor, setEditor] = useState<EditorState | null>(null);
    const [saving, setSaving] = useState(false);
    const [saveError, setSaveError] = useState<string | null>(null);
    const [confirmRetireId, setConfirmRetireId] = useState<number | null>(null);
    const [rowError, setRowError] = useState<{ id: number; text: string } | null>(null);

    const load = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            const [templatesResult, rows] = await Promise.all([
                supabase.from('spray_mix_templates').select('*').order('name'),
                fetchInventoryOnHand().catch(() => [] as InventoryOnHand[]),
            ]);
            if (templatesResult.error) throw new Error(templatesResult.error.message);
            setTemplates((templatesResult.data ?? []) as SprayMixTemplate[]);
            setOnHand(rows);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'The saved mixes could not be read.');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        void load();
    }, [load]);

    const retiredCount = templates.filter((mix) => mix.retired_at !== null && mix.retired_at !== undefined).length;
    const visible = showRetired
        ? templates
        : templates.filter((mix) => mix.retired_at === null || mix.retired_at === undefined);

    const stockById = useMemo(() => {
        const map = new Map<number, MixStockResult>();
        for (const mix of templates) {
            map.set(
                mix.id,
                oneTankStockCheck(
                    {
                        tankGallons: mix.tank_size_gal ?? null,
                        gallonsPerAcre: mix.gallons_per_acre ?? null,
                        products: mix.products,
                    },
                    onHand
                )
            );
        }
        return map;
    }, [templates, onHand]);

    const openNew = () => {
        setSaveError(null);
        setEditor({ mode: 'new', draft: blankMixDraft(courseSettings?.water_rate_gal_per_acre ?? null) });
    };

    const openFrom = (mix: SprayMixTemplate, mode: 'edit' | 'copy') => {
        setSaveError(null);
        setConfirmRetireId(null);
        setEditor({ mode, draft: draftFromTemplate(mix, mode) });
    };

    const closeEditor = () => {
        setEditor(null);
        setSaveError(null);
    };

    const patchDraft = (patch: Partial<MixDraft>) => {
        setEditor((prev) => (prev ? { ...prev, draft: { ...prev.draft, ...patch } } : prev));
    };

    const patchLine = (index: number, patch: Partial<MixDraftLine>) => {
        setEditor((prev) => {
            if (!prev) return prev;
            const lines = prev.draft.lines.map((line, i) => (i === index ? { ...line, ...patch } : line));
            return { ...prev, draft: { ...prev.draft, lines } };
        });
    };

    const addLine = () => {
        setEditor((prev) =>
            prev
                ? {
                      ...prev,
                      draft: {
                          ...prev.draft,
                          lines: [
                              ...prev.draft.lines,
                              { productId: '', amount: '', unit: 'lbs', basis: 'per_tank' },
                          ],
                      },
                  }
                : prev
        );
    };

    const removeLine = (index: number) => {
        setEditor((prev) => {
            if (!prev || prev.draft.lines.length <= 1) return prev;
            return {
                ...prev,
                draft: { ...prev.draft, lines: prev.draft.lines.filter((_, i) => i !== index) },
            };
        });
    };

    const saveMix = async () => {
        if (!editor) return;
        if (mixEditorErrors(editor.draft).length > 0) return;
        setSaving(true);
        setSaveError(null);
        const payload = buildMixPayload(editor.draft);
        const result =
            editor.draft.id === null
                ? await supabase.from('spray_mix_templates').insert([payload])
                : await supabase.from('spray_mix_templates').update(payload).eq('id', editor.draft.id);
        setSaving(false);
        if (result.error) {
            setSaveError(`The mix was not saved: ${result.error.message}`);
            return;
        }
        setEditor(null);
        await load();
    };

    const setRetired = async (mix: SprayMixTemplate, retired: boolean) => {
        setRowError(null);
        const { error: writeError } = await supabase
            .from('spray_mix_templates')
            .update({ retired_at: retired ? new Date().toISOString() : null })
            .eq('id', mix.id);
        if (writeError) {
            setRowError({
                id: mix.id,
                text: retired
                    ? `The mix was not retired: ${writeError.message}`
                    : `The mix was not restored: ${writeError.message}`,
            });
            return;
        }
        setConfirmRetireId(null);
        await load();
    };

    const draftErrors = editor ? mixEditorErrors(editor.draft) : [];

    return (
        <div className="border border-border-color bg-panel-white">
            <div className="border-b border-border-color px-6 py-5">
                <h2 className="text-sm font-heading font-black uppercase tracking-[0.2em] text-text-primary">
                    Mixes
                </h2>
                <p className="mt-1 text-sm font-sans text-text-secondary">
                    A mix is the recipe for one full tank. Load one in the Spray Calculator to plan a
                    spray.
                </p>
            </div>

            <div className="flex flex-wrap items-center gap-3 px-6 py-4 border-b border-border-color">
                <button
                    type="button"
                    onClick={openNew}
                    className="bg-turf-green text-white px-5 py-3 shadow-sm flex items-center gap-2 font-heading font-black hover:bg-turf-green-dark transition-all text-[0.7rem] uppercase tracking-[0.15em]"
                >
                    <Plus className="w-3.5 h-3.5" />
                    New Mix
                </button>
                <label className="flex items-center gap-2 text-sm font-sans text-text-secondary">
                    <input
                        type="checkbox"
                        checked={showRetired}
                        onChange={(event) => setShowRetired(event.target.checked)}
                    />
                    Show retired ({retiredCount})
                </label>
            </div>

            {error && (
                <div className="mx-6 mt-4 border border-red-300 bg-red-50 px-4 py-3 flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-red-700 mt-0.5" />
                    <p className="text-sm font-sans text-red-800">{error}</p>
                </div>
            )}

            <div className="p-6">
                {loading ? (
                    <p className="text-sm font-sans text-text-secondary">Reading the saved mixes.</p>
                ) : visible.length === 0 ? (
                    <p className="text-sm font-sans text-text-secondary">
                        No mix saved yet. New Mix writes the first one.
                    </p>
                ) : (
                    <div className="grid gap-4 lg:grid-cols-2">
                        {visible.map((mix) => {
                            const stock =
                                stockById.get(mix.id) ??
                                oneTankStockCheck(
                                    {
                                        tankGallons: mix.tank_size_gal ?? null,
                                        gallonsPerAcre: mix.gallons_per_acre ?? null,
                                        products: mix.products,
                                    },
                                    onHand
                                );
                            const badge = STOCK_BADGE[stock.status];
                            const detail = stockDetail(stock, products);
                            const isRetired = mix.retired_at !== null && mix.retired_at !== undefined;

                            return (
                                <div key={mix.id} className="border border-border-color bg-dashboard-bg/40">
                                    <div className="p-4 border-b border-border-color">
                                        <div className="flex flex-wrap items-center gap-2">
                                            <h3 className="text-sm font-heading font-black text-text-primary">
                                                {mix.name}
                                            </h3>
                                            {isRetired && (
                                                <span className="border border-border-color bg-dashboard-bg px-2 py-0.5 text-[0.6rem] font-heading font-black uppercase tracking-widest text-text-secondary">
                                                    Retired
                                                </span>
                                            )}
                                            <span
                                                className={`ml-auto border px-2 py-0.5 text-[0.6rem] font-heading font-black uppercase tracking-widest ${badge.className}`}
                                            >
                                                {badge.label}
                                            </span>
                                        </div>
                                        <p className="mt-1 text-xs font-sans text-text-secondary">
                                            {mixSummary(mix)}
                                        </p>
                                        {mix.description && (
                                            <p className="mt-1 text-xs font-sans text-text-secondary">
                                                {mix.description}
                                            </p>
                                        )}
                                        {detail && (
                                            <p className="mt-2 text-xs font-sans text-text-secondary">
                                                {detail}
                                            </p>
                                        )}
                                    </div>

                                    <ul className="divide-y divide-border-color">
                                        {lineViews(mix, stock, products).map((line) => (
                                            <li
                                                key={line.key}
                                                className="grid grid-cols-[1fr_auto] gap-1 px-4 py-2 sm:grid-cols-[1fr_auto_auto_auto] sm:items-center"
                                            >
                                                <span className="text-sm font-sans text-text-primary">
                                                    {line.name}
                                                </span>
                                                <span className="text-xs font-sans text-text-secondary sm:px-2">
                                                    {line.amount}
                                                </span>
                                                <span className="text-xs font-sans text-text-secondary sm:px-2">
                                                    {line.onHand}
                                                </span>
                                                <span
                                                    className={`text-[0.6rem] font-heading font-black uppercase tracking-widest sm:px-2 ${line.statusClass}`}
                                                >
                                                    {line.status}
                                                </span>
                                            </li>
                                        ))}
                                    </ul>

                                    {rowError?.id === mix.id && (
                                        <p className="px-4 py-2 text-xs font-sans text-red-800">
                                            {rowError.text}
                                        </p>
                                    )}

                                    {confirmRetireId === mix.id ? (
                                        <div className="border-t border-border-color px-4 py-3">
                                            <p className="text-xs font-sans text-text-secondary">
                                                Retire this mix? It leaves the Spray Calculator&apos;s
                                                saved list.
                                            </p>
                                            <div className="mt-2 flex gap-2">
                                                <button
                                                    type="button"
                                                    onClick={() => void setRetired(mix, true)}
                                                    className="bg-red-700 text-white px-4 py-2 font-heading font-black text-[0.65rem] uppercase tracking-[0.15em] hover:bg-red-800 transition-colors"
                                                >
                                                    Retire mix
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => setConfirmRetireId(null)}
                                                    className="border border-border-color px-4 py-2 font-heading font-black text-[0.65rem] uppercase tracking-[0.15em] text-text-secondary hover:text-text-primary transition-colors"
                                                >
                                                    Cancel
                                                </button>
                                            </div>
                                        </div>
                                    ) : (
                                        <div className="flex flex-wrap gap-2 border-t border-border-color px-4 py-3">
                                            {isRetired ? (
                                                <button
                                                    type="button"
                                                    onClick={() => void setRetired(mix, false)}
                                                    className="border border-border-color bg-panel-white px-4 py-2 flex items-center gap-2 font-heading font-black text-[0.65rem] uppercase tracking-[0.15em] text-text-primary hover:bg-dashboard-bg transition-colors"
                                                >
                                                    <RotateCcw className="w-3.5 h-3.5" />
                                                    Restore
                                                </button>
                                            ) : (
                                                <>
                                                    <button
                                                        type="button"
                                                        onClick={() => openFrom(mix, 'copy')}
                                                        className="border border-border-color bg-panel-white px-4 py-2 flex items-center gap-2 font-heading font-black text-[0.65rem] uppercase tracking-[0.15em] text-text-primary hover:bg-dashboard-bg transition-colors"
                                                    >
                                                        <Copy className="w-3.5 h-3.5" />
                                                        Copy
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => openFrom(mix, 'edit')}
                                                        className="border border-border-color bg-panel-white px-4 py-2 flex items-center gap-2 font-heading font-black text-[0.65rem] uppercase tracking-[0.15em] text-text-primary hover:bg-dashboard-bg transition-colors"
                                                    >
                                                        <Edit2 className="w-3.5 h-3.5" />
                                                        Edit
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            setRowError(null);
                                                            setConfirmRetireId(mix.id);
                                                        }}
                                                        className="border border-border-color bg-panel-white px-4 py-2 font-heading font-black text-[0.65rem] uppercase tracking-[0.15em] text-text-secondary hover:text-red-700 transition-colors"
                                                    >
                                                        Retire
                                                    </button>
                                                </>
                                            )}
                                        </div>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>

            <Modal
                isOpen={editor !== null}
                onClose={closeEditor}
                title={editor ? EDITOR_TITLE[editor.mode] : 'New Mix'}
                size="lg"
            >
                {editor && (
                    <div className="space-y-4">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                            <div>
                                <label className={labelClasses} htmlFor="mix-name">
                                    Name
                                </label>
                                <input
                                    id="mix-name"
                                    className={inputClasses}
                                    value={editor.draft.name}
                                    onChange={(event) => patchDraft({ name: event.target.value })}
                                    placeholder="e.g. Greens weekly"
                                />
                            </div>
                            <div>
                                <label className={labelClasses} htmlFor="mix-description">
                                    Description
                                </label>
                                <input
                                    id="mix-description"
                                    className={inputClasses}
                                    value={editor.draft.description}
                                    onChange={(event) => patchDraft({ description: event.target.value })}
                                    placeholder="Optional notes"
                                />
                            </div>
                            <div>
                                <label className={labelClasses} htmlFor="mix-tank">
                                    Tank size (gal)
                                </label>
                                <input
                                    id="mix-tank"
                                    className={inputClasses}
                                    value={editor.draft.tankGallons}
                                    onChange={(event) => patchDraft({ tankGallons: event.target.value })}
                                    placeholder="300"
                                />
                            </div>
                            <div>
                                <label className={labelClasses} htmlFor="mix-rate">
                                    Water rate (gal/acre)
                                </label>
                                <input
                                    id="mix-rate"
                                    className={inputClasses}
                                    value={editor.draft.gallonsPerAcre}
                                    onChange={(event) =>
                                        patchDraft({ gallonsPerAcre: event.target.value })
                                    }
                                    placeholder="40"
                                />
                            </div>
                        </div>

                        <div className="space-y-3">
                            <p className={labelClasses}>Products</p>
                            {editor.draft.lines.map((line, index) => (
                                <div
                                    key={`line-${index}`}
                                    className="grid grid-cols-2 gap-2 sm:grid-cols-[2fr_1fr_1fr_1fr_auto]"
                                >
                                    <select
                                        className={inputClasses}
                                        value={line.productId}
                                        onChange={(event) =>
                                            patchLine(index, { productId: event.target.value })
                                        }
                                    >
                                        <option value="">Select a product...</option>
                                        {products.map((product) => (
                                            <option key={product.id} value={product.id}>
                                                {product.name}
                                            </option>
                                        ))}
                                    </select>
                                    <input
                                        className={inputClasses}
                                        value={line.amount}
                                        onChange={(event) =>
                                            patchLine(index, { amount: event.target.value })
                                        }
                                        placeholder="Amount"
                                    />
                                    <select
                                        className={inputClasses}
                                        value={line.unit}
                                        onChange={(event) => patchLine(index, { unit: event.target.value })}
                                    >
                                        {MIX_LINE_UNITS.map((unit) => (
                                            <option key={unit} value={unit}>
                                                {unit}
                                            </option>
                                        ))}
                                    </select>
                                    <select
                                        className={inputClasses}
                                        value={line.basis}
                                        onChange={(event) =>
                                            patchLine(index, { basis: event.target.value })
                                        }
                                    >
                                        {MIX_LINE_BASES.map((basis) => (
                                            <option key={basis} value={basis}>
                                                {BASIS_LABELS[basis] ?? basis}
                                            </option>
                                        ))}
                                    </select>
                                    {index === 0 ? (
                                        <span className="hidden sm:block" />
                                    ) : (
                                        <button
                                            type="button"
                                            onClick={() => removeLine(index)}
                                            className="px-3 py-2 border border-border-color text-text-secondary hover:text-red-700 transition-colors text-sm"
                                            title="Remove this line"
                                        >
                                            &times;
                                        </button>
                                    )}
                                </div>
                            ))}
                            <button
                                type="button"
                                onClick={addLine}
                                className="border border-border-color bg-panel-white px-4 py-2 flex items-center gap-2 font-heading font-black text-[0.65rem] uppercase tracking-[0.15em] text-text-primary hover:bg-dashboard-bg transition-colors"
                            >
                                <Plus className="w-3.5 h-3.5" />
                                Add product
                            </button>
                        </div>

                        {draftErrors.length > 0 && (
                            <ul className="border border-amber-300 bg-amber-50 px-4 py-3 space-y-1">
                                {draftErrors.map((message) => (
                                    <li key={message} className="text-xs font-sans text-amber-900">
                                        {message}
                                    </li>
                                ))}
                            </ul>
                        )}

                        {saveError && (
                            <div className="border border-red-300 bg-red-50 px-4 py-3 flex items-start gap-2">
                                <AlertTriangle className="w-4 h-4 text-red-700 mt-0.5" />
                                <p className="text-sm font-sans text-red-800">{saveError}</p>
                            </div>
                        )}

                        <div className="flex gap-3 pt-2">
                            <button
                                type="button"
                                disabled={saving || draftErrors.length > 0}
                                onClick={() => void saveMix()}
                                className="bg-turf-green text-white px-5 py-3 font-heading font-black text-[0.7rem] uppercase tracking-[0.15em] hover:bg-turf-green-dark transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                            >
                                {saving ? 'Saving' : 'Save mix'}
                            </button>
                            <button
                                type="button"
                                onClick={closeEditor}
                                className="border border-border-color px-5 py-3 font-heading font-black text-[0.7rem] uppercase tracking-[0.15em] text-text-secondary hover:text-text-primary transition-colors"
                            >
                                Cancel
                            </button>
                        </div>
                    </div>
                )}
            </Modal>
        </div>
    );
}
