import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ArrowDownToLine, ClipboardCheck, Package, RefreshCw, ChevronRight, ChevronDown } from 'lucide-react';
import {
    fetchInventoryOnHand,
    fetchStaffByLoginEmail,
    fetchStockMoves,
    insertStockMove,
    stockMoveErrorMessage,
    updateProductPackage,
} from '../../lib/pesticideData';
import { useAuth } from '../../contexts/useAuth';
import { inventorySettings } from '../../lib/courseSettings';
import { todayInCourseTimeZone } from '../../lib/courseDate';
import { useCourseTimeZone } from '../../lib/useCourseTimeZone';
import { convertAmount, formatOnHand, roleAllowed, unitGroup } from '../../lib/stockMath';
import type { ChemicalProduct, CourseSettings, InventoryOnHand, Staff, StockMove, StockMoveKind, StockUnit } from '../../types';

/**
 * The Inventory tab: what the shed holds, one row per product.
 *
 * On hand is read from turfsheet.inventory_on_hand, never added up here, so the
 * screen cannot drift from the ledger. Every action writes exactly one
 * stock_moves row and then re-reads the view.
 *
 * The Receive and Shed count buttons are hidden when the signed-in role is not
 * in the course's list. That is a courtesy, not the rule: the database policy
 * refuses the row anyway, which is why a refusal is shown in plain words.
 */

interface InventoryTabProps {
    products: ChemicalProduct[];
    courseSettings: CourseSettings | null;
    /** The crew, for naming who made a move. A missing staff row reads as Old Tom. */
    staff?: Staff[];
    /** Called after a product edit so the page's product list stays current. */
    onProductsChanged?: () => void | Promise<void>;
}

/** The units a product's stock unit can convert to: its own group, nothing else. */
function convertibleUnits(stockUnit: StockUnit): StockUnit[] {
    return unitGroup(stockUnit) === 'volume'
        ? ['fl oz', 'pt', 'qt', 'gal']
        : ['oz', 'lbs'];
}

const KIND_LABEL: Record<StockMoveKind, string> = {
    received: 'Received',
    sprayed: 'Sprayed',
    corrected: 'Shed count',
    reversal: 'Reversed',
};

const KIND_CLASS: Record<StockMoveKind, string> = {
    received: 'text-green-700',
    sprayed: 'text-text-secondary',
    corrected: 'text-blue-700',
    reversal: 'text-amber-700',
};

/** A signed amount with its sign kept: a spray reads as -100 lbs. */
function signed(amount: number, unit: string): string {
    const value = Number(amount);
    const shown = Number.isInteger(value) ? String(value) : String(Number(value.toFixed(3)));
    return `${shown} ${unit}`;
}

export default function InventoryTab({ products, courseSettings, staff, onProductsChanged }: InventoryTabProps) {
    const { session } = useAuth();
    const signedInEmail = session?.user?.email ?? null;
    /** The course's day, not the browser's: a stock move defaults to it. */
    const timeZone = useCourseTimeZone();
    const today = todayInCourseTimeZone(timeZone);
    const [onHand, setOnHand] = useState<InventoryOnHand[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const [role, setRole] = useState<string | null>(null);
    const [staffName, setStaffName] = useState<string | null>(null);
    const [filter, setFilter] = useState('');

    // The one action form that is open. Never two at once: one row per change.
    const [mode, setMode] = useState<'received' | 'corrected' | null>(null);
    const [formProduct, setFormProduct] = useState('');
    const [formAmount, setFormAmount] = useState('');
    const [formUnit, setFormUnit] = useState<StockUnit>('lbs');
    const [formDate, setFormDate] = useState(today);
    const [formNote, setFormNote] = useState('');
    const [saving, setSaving] = useState(false);

    const settings = inventorySettings(courseSettings ?? null);
    const canReceive = roleAllowed(role, settings.receiveRoles);
    const canCorrect = roleAllowed(role, settings.correctRoles);

    const load = useCallback(async () => {
        try {
            setLoading(true);
            setError(null);
            const rows = await fetchInventoryOnHand();
            setOnHand(rows);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'The stock ledger could not be read.');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        void load();
    }, [load]);

    useEffect(() => {
        let cancelled = false;
        void (async () => {
            // The permission read is one small query. Two tries, because a cold
            // stack can refuse the first one, and then the screen says nothing
            // was permitted. The database refuses the row anyway, so a miss here
            // costs a disabled button, never a wrong write.
            for (let attempt = 0; attempt < 2; attempt++) {
                try {
                    const staffRow = await fetchStaffByLoginEmail(signedInEmail);
                    if (cancelled) return;
                    if (staffRow) {
                        setRole(staffRow.role);
                        setStaffName(staffRow.name);
                        return;
                    }
                } catch {
                    // fall through to the retry
                }
                if (cancelled) return;
                await new Promise((resolve) => setTimeout(resolve, 600));
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [signedInEmail]);

    const productById = useMemo(() => {
        const map = new Map<number, ChemicalProduct>();
        for (const product of products) map.set(product.id, product);
        return map;
    }, [products]);

    const selectedProduct = formProduct === '' ? null : productById.get(Number(formProduct)) ?? null;
    const selectedStockUnit: StockUnit = selectedProduct?.stock_unit ?? 'lbs';

    const openForm = (next: 'received' | 'corrected') => {
        setMode(next);
        setError(null);
        setNotice(null);
        setFormProduct('');
        setFormAmount('');
        setFormUnit('lbs');
        setFormDate(today);
        setFormNote('');
    };

    const closeForm = () => {
        setMode(null);
        setFormAmount('');
        setFormNote('');
    };

    const chooseProduct = (value: string) => {
        setFormProduct(value);
        const product = value === '' ? null : productById.get(Number(value)) ?? null;
        setFormUnit(product?.stock_unit ?? 'lbs');
    };

    const submit = async () => {
        if (mode === null || selectedProduct === null) return;
        setError(null);
        setNotice(null);

        const entered = Number(formAmount);
        if (!Number.isFinite(entered)) {
            setError('Type the amount as a number.');
            return;
        }
        if (mode === 'received' && !(entered > 0)) {
            setError('A received amount must be more than zero.');
            return;
        }
        if (mode === 'corrected' && entered < 0) {
            setError('A counted quantity cannot be below zero.');
            return;
        }

        // A delivery may be typed in any unit in the product's own group. A count
        // is already in the unit the shelf is counted in.
        let amount = entered;
        if (mode === 'received' && formUnit !== selectedStockUnit) {
            const converted = convertAmount(entered, formUnit, selectedStockUnit);
            if (!converted.ok) {
                setError(converted.error);
                return;
            }
            amount = converted.value;
        }

        try {
            setSaving(true);
            await insertStockMove({
                product_id: selectedProduct.id,
                occurred_on: formDate || today,
                kind: mode,
                amount,
                note: formNote,
            });
            await load();
            setNotice(
                mode === 'received'
                    ? `Received ${signed(amount, selectedStockUnit)} of ${selectedProduct.name}.`
                    : `Counted ${selectedProduct.name} at ${signed(amount, selectedStockUnit)} on the shelf.`
            );
            closeForm();
        } catch (err) {
            setError(stockMoveErrorMessage(err, mode));
        } finally {
            setSaving(false);
        }
    };

    const filtered = useMemo(() => {
        const query = filter.trim().toLowerCase();
        const pairs = onHand
            .map((row) => ({ row, product: productById.get(row.product_id) }))
            .filter(({ row }) => (query === '' ? true : row.product_name.toLowerCase().includes(query)));
        pairs.sort((a, b) => a.row.product_name.localeCompare(b.row.product_name));
        return pairs;
    }, [onHand, productById, filter]);

    const shortRows = onHand.filter((row) => Number(row.on_hand) < 0);

    const staffNameById = useMemo(() => {
        const map = new Map<string, string>();
        for (const person of staff ?? []) map.set(String(person.id), person.name);
        return map;
    }, [staff]);

    return (
        <div className="space-y-6">
            <div className="bg-panel-white border border-border-color shadow-sm">
                <div className="bg-turf-green px-6 py-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                        <Package className="w-5 h-5 text-white" />
                        <h3 className="text-white font-heading font-black text-sm uppercase tracking-[0.15em]">
                            Shed stock
                        </h3>
                    </div>
                    <div className="flex flex-wrap gap-2">
                        <button
                            type="button"
                            onClick={() => openForm('received')}
                            disabled={!canReceive}
                            title={
                                canReceive
                                    ? 'Record a delivery'
                                    : `Your role may not receive product at this course`
                            }
                            className="bg-white/10 border border-white/30 text-white px-4 py-2 flex items-center gap-2 font-heading font-black text-[0.65rem] uppercase tracking-[0.15em] hover:bg-white/20 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                            <ArrowDownToLine className="w-3.5 h-3.5" />
                            Receive product
                        </button>
                        <button
                            type="button"
                            onClick={() => openForm('corrected')}
                            disabled={!canCorrect}
                            title={
                                canCorrect
                                    ? 'Record a shed count'
                                    : 'Only the roles the course lists may correct a count'
                            }
                            className="bg-white/10 border border-white/30 text-white px-4 py-2 flex items-center gap-2 font-heading font-black text-[0.65rem] uppercase tracking-[0.15em] hover:bg-white/20 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                        >
                            <ClipboardCheck className="w-3.5 h-3.5" />
                            Shed count / Correct
                        </button>
                        <button
                            type="button"
                            onClick={() => void load()}
                            title="Re-read on hand"
                            className="bg-white/10 border border-white/30 text-white px-4 py-2 flex items-center gap-2 font-heading font-black text-[0.65rem] uppercase tracking-[0.15em] hover:bg-white/20 transition-colors"
                        >
                            <RefreshCw className="w-3.5 h-3.5" />
                            Refresh
                        </button>
                    </div>
                </div>

                <div className="px-6 py-4 border-b border-border-color bg-dashboard-bg">
                    <p className="text-sm font-sans text-text-primary">
                        {staffName ? `${staffName}` : 'Signed in'}
                        {role ? ` (${role})` : ''}
                        {canReceive ? ' may receive product' : ' may not receive product'}
                        {canCorrect ? ' and may correct a count.' : ' and may not correct a count.'}
                    </p>
                    <p className="text-xs font-sans text-text-secondary mt-1">
                        Who may do what is the course&apos;s setting, and the database refuses a move the role
                        may not write. The last shed count is the baseline: a spray dated before it changes
                        nothing, because the count already saw it.
                    </p>
                </div>

                {mode !== null && (
                    <div className="px-6 py-5 border-b border-border-color space-y-4">
                        <h4 className="font-heading font-black text-[0.7rem] uppercase tracking-[0.15em] text-text-primary">
                            {mode === 'received' ? 'Receive product' : 'Shed count'}
                        </h4>
                        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
                            <label className="block">
                                <span className="block text-[0.6rem] font-heading font-black uppercase tracking-widest text-text-secondary mb-2">
                                    Product
                                </span>
                                <select
                                    value={formProduct}
                                    onChange={(e) => chooseProduct(e.target.value)}
                                    className="w-full bg-dashboard-bg border border-border-color px-3 py-2 text-sm font-sans focus:border-turf-green outline-none"
                                >
                                    <option value="">Pick a product</option>
                                    {products.map((product) => (
                                        <option key={product.id} value={product.id}>
                                            {product.name}
                                        </option>
                                    ))}
                                </select>
                            </label>

                            <label className="block">
                                <span className="block text-[0.6rem] font-heading font-black uppercase tracking-widest text-text-secondary mb-2">
                                    {mode === 'received' ? 'Amount' : 'Counted quantity'}
                                </span>
                                <input
                                    type="number"
                                    step="0.001"
                                    min="0"
                                    value={formAmount}
                                    onChange={(e) => setFormAmount(e.target.value)}
                                    className="w-full bg-dashboard-bg border border-border-color px-3 py-2 text-sm font-sans focus:border-turf-green outline-none"
                                    placeholder={selectedStockUnit}
                                />
                            </label>

                            <label className="block">
                                <span className="block text-[0.6rem] font-heading font-black uppercase tracking-widest text-text-secondary mb-2">
                                    Unit
                                </span>
                                {mode === 'received' ? (
                                    <select
                                        value={formUnit}
                                        onChange={(e) => setFormUnit(e.target.value as StockUnit)}
                                        className="w-full bg-dashboard-bg border border-border-color px-3 py-2 text-sm font-sans focus:border-turf-green outline-none"
                                    >
                                        {convertibleUnits(selectedStockUnit).map((unit) => (
                                            <option key={unit} value={unit}>
                                                {unit}
                                            </option>
                                        ))}
                                    </select>
                                ) : (
                                    <input
                                        readOnly
                                        value={selectedStockUnit}
                                        className="w-full bg-dashboard-bg border border-border-color px-3 py-2 text-sm font-sans text-text-secondary"
                                    />
                                )}
                            </label>

                            <label className="block">
                                <span className="block text-[0.6rem] font-heading font-black uppercase tracking-widest text-text-secondary mb-2">
                                    Date
                                </span>
                                <input
                                    type="date"
                                    value={formDate}
                                    onChange={(e) => setFormDate(e.target.value)}
                                    className="w-full bg-dashboard-bg border border-border-color px-3 py-2 text-sm font-sans focus:border-turf-green outline-none"
                                />
                            </label>

                            <label className="block">
                                <span className="block text-[0.6rem] font-heading font-black uppercase tracking-widest text-text-secondary mb-2">
                                    Note
                                </span>
                                <input
                                    type="text"
                                    value={formNote}
                                    onChange={(e) => setFormNote(e.target.value)}
                                    className="w-full bg-dashboard-bg border border-border-color px-3 py-2 text-sm font-sans focus:border-turf-green outline-none"
                                    placeholder={mode === 'received' ? 'Delivery, pallet, lot' : 'Shed walk, shelf'}
                                />
                            </label>
                        </div>
                        <div className="flex flex-wrap gap-3">
                            <button
                                type="button"
                                onClick={() => void submit()}
                                disabled={saving || selectedProduct === null}
                                className="bg-turf-green text-white px-5 py-2.5 font-heading font-black text-[0.65rem] uppercase tracking-[0.15em] hover:bg-turf-green-dark transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                            >
                                {saving
                                    ? 'Saving'
                                    : mode === 'received'
                                      ? 'Record delivery'
                                      : 'Record count'}
                            </button>
                            <button
                                type="button"
                                onClick={closeForm}
                                className="border border-border-color px-5 py-2.5 font-heading font-black text-[0.65rem] uppercase tracking-[0.15em] text-text-secondary hover:text-text-primary transition-colors"
                            >
                                Cancel
                            </button>
                        </div>
                        {mode === 'corrected' && (
                            <p className="text-xs font-sans text-text-secondary">
                                A count is the whole shelf, not a change. It becomes the baseline, and every
                                move dated after it adds or subtracts.
                            </p>
                        )}
                    </div>
                )}

                {error && (
                    <div className="mx-6 mt-4 border border-red-300 bg-red-50 px-4 py-3 flex items-start gap-2">
                        <AlertTriangle className="w-4 h-4 text-red-700 mt-0.5" />
                        <p className="text-sm font-sans text-red-800">{error}</p>
                    </div>
                )}
                {notice && (
                    <div className="mx-6 mt-4 border border-green-300 bg-green-50 px-4 py-3">
                        <p className="text-sm font-sans text-green-800">{notice}</p>
                    </div>
                )}
                {shortRows.length > 0 && (
                    <div className="mx-6 mt-4 border border-amber-300 bg-amber-50 px-4 py-3">
                        <p className="text-sm font-sans text-amber-800">
                            {shortRows.length} product{shortRows.length === 1 ? '' : 's'} on hand below zero.
                            The sprays happened: a count sets it right.
                        </p>
                    </div>
                )}

                <div className="p-6">
                    <div className="mb-4">
                        <input
                            type="text"
                            value={filter}
                            onChange={(e) => setFilter(e.target.value)}
                            placeholder="Find a product"
                            className="w-full sm:w-72 bg-dashboard-bg border border-border-color px-3 py-2 text-sm font-sans focus:border-turf-green outline-none"
                        />
                    </div>

                    {loading ? (
                        <p className="text-sm font-sans text-text-secondary">Reading the shed.</p>
                    ) : filtered.length === 0 ? (
                        <p className="text-sm font-sans text-text-secondary">
                            No product matches. The library and the shed are the same list.
                        </p>
                    ) : (
                        <div className="overflow-x-auto custom-scrollbar border border-border-color">
                            <table className="w-full min-w-[860px]">
                                <thead>
                                    <tr className="bg-dashboard-bg text-[0.6rem] font-heading font-black uppercase tracking-widest text-text-secondary">
                                        <th className="text-left px-4 py-2 w-10" />
                                        <th className="text-left px-4 py-2">Product</th>
                                        <th className="text-left px-4 py-2">On hand</th>
                                        <th className="text-left px-4 py-2">Package</th>
                                        <th className="text-left px-4 py-2">Last change</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {filtered.map(({ row, product }) => (
                                        <InventoryRow
                                            key={row.product_id}
                                            row={row}
                                            product={product}
                                            stockUnit={row.stock_unit ?? product?.stock_unit ?? 'lbs'}
                                            staffNameById={staffNameById}
                                            onPackageSaved={async () => {
                                                await load();
                                                await onProductsChanged?.();
                                            }}
                                        />
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}

interface InventoryRowProps {
    row: InventoryOnHand;
    product: ChemicalProduct | undefined;
    stockUnit: StockUnit;
    staffNameById: Map<string, string>;
    onPackageSaved: () => Promise<void>;
}

function InventoryRow({ row, product, stockUnit, staffNameById, onPackageSaved }: InventoryRowProps) {
    const [expanded, setExpanded] = useState(false);
    const [moves, setMoves] = useState<StockMove[]>([]);
    const [movesLoading, setMovesLoading] = useState(false);
    const [movesError, setMovesError] = useState<string | null>(null);

    const [packageSize, setPackageSize] = useState(
        row.package_size == null ? '' : String(row.package_size)
    );
    const [packageName, setPackageName] = useState(row.package_name ?? '');
    const [packageSaving, setPackageSaving] = useState(false);
    const [packageError, setPackageError] = useState<string | null>(null);
    const [packageSaved, setPackageSaved] = useState(false);

    useEffect(() => {
        setPackageSize(row.package_size == null ? '' : String(row.package_size));
        setPackageName(row.package_name ?? '');
    }, [row.package_size, row.package_name]);

    const onHand = Number(row.on_hand);
    const counted = Number(row.move_count) > 0;

    const openMoves = async () => {
        const next = !expanded;
        setExpanded(next);
        if (!next || moves.length > 0) return;
        try {
            setMovesLoading(true);
            setMovesError(null);
            setMoves(await fetchStockMoves(row.product_id));
        } catch (err) {
            setMovesError(err instanceof Error ? err.message : 'The moves could not be read.');
        } finally {
            setMovesLoading(false);
        }
    };

    const savePackage = async () => {
        setPackageError(null);
        setPackageSaved(false);
        const size = packageSize.trim() === '' ? null : Number(packageSize);
        if (size !== null && (!Number.isFinite(size) || size <= 0)) {
            setPackageError('Package size must be more than zero, or blank.');
            return;
        }
        try {
            setPackageSaving(true);
            await updateProductPackage(row.product_id, size, packageName.trim() === '' ? null : packageName);
            setPackageSaved(true);
            await onPackageSaved();
        } catch (err) {
            setPackageError(err instanceof Error ? err.message : 'The package was not saved.');
        } finally {
            setPackageSaving(false);
        }
    };

    return (
        <>
            <tr className="border-t border-border-color align-top">
                <td className="px-2 py-3">
                    <button
                        type="button"
                        onClick={() => void openMoves()}
                        title={expanded ? 'Hide the moves' : 'Show the moves'}
                        className="text-text-secondary hover:text-turf-green transition-colors"
                    >
                        {expanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                    </button>
                </td>
                <td className="px-4 py-3">
                    <p className="text-sm font-sans font-medium text-text-primary">{row.product_name}</p>
                    <p className="text-xs font-sans text-text-secondary">
                        {product?.liquid_or_dry ? `${product.liquid_or_dry}, ` : ''}
                        counted in {stockUnit}
                        {counted ? '' : ' · not counted yet'}
                    </p>
                </td>
                <td className="px-4 py-3">
                    <p
                        className={`text-sm font-heading font-black ${
                            onHand < 0 ? 'text-red-700' : 'text-text-primary'
                        }`}
                    >
                        {formatOnHand(onHand, row.package_size, row.package_name, stockUnit)}
                    </p>
                    {!counted && (
                        <p className="text-xs font-sans text-amber-700">No count yet</p>
                    )}
                </td>
                <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                        <input
                            type="number"
                            step="0.001"
                            min="0"
                            value={packageSize}
                            onChange={(e) => {
                                setPackageSize(e.target.value);
                                setPackageSaved(false);
                            }}
                            className="w-20 bg-dashboard-bg border border-border-color px-2 py-1 text-sm font-sans focus:border-turf-green outline-none"
                            aria-label={`Package size for ${row.product_name}`}
                        />
                        <input
                            type="text"
                            value={packageName}
                            onChange={(e) => {
                                setPackageName(e.target.value);
                                setPackageSaved(false);
                            }}
                            className="w-24 bg-dashboard-bg border border-border-color px-2 py-1 text-sm font-sans focus:border-turf-green outline-none"
                            placeholder="bag"
                            aria-label={`Package name for ${row.product_name}`}
                        />
                        <button
                            type="button"
                            onClick={() => void savePackage()}
                            disabled={packageSaving}
                            className="text-[0.6rem] font-heading font-black uppercase tracking-[0.15em] text-turf-green hover:text-turf-green-dark disabled:opacity-40"
                        >
                            {packageSaving ? 'Saving' : 'Save'}
                        </button>
                    </div>
                    {packageError && <p className="text-xs font-sans text-red-700 mt-1">{packageError}</p>}
                    {packageSaved && !packageError && (
                        <p className="text-xs font-sans text-green-700 mt-1">Saved.</p>
                    )}
                </td>
                <td className="px-4 py-3">
                    {row.last_change_on ? (
                        <>
                            <p className="text-sm font-sans text-text-primary">
                                {row.last_change_on}
                                {row.last_kind ? ` · ${KIND_LABEL[row.last_kind]}` : ''}
                            </p>
                            <p className="text-xs font-sans text-text-secondary">
                                {row.last_staff_name ?? 'Old Tom'}
                                {row.last_note ? ` · ${row.last_note}` : ''}
                            </p>
                        </>
                    ) : (
                        <p className="text-sm font-sans text-text-secondary">Nothing recorded.</p>
                    )}
                </td>
            </tr>
            {expanded && (
                <tr className="bg-dashboard-bg border-t border-border-color">
                    <td />
                    <td colSpan={4} className="px-4 py-4">
                        <h4 className="text-[0.6rem] font-heading font-black uppercase tracking-widest text-text-secondary mb-3">
                            Every change, newest first
                        </h4>
                        {movesLoading && <p className="text-sm font-sans text-text-secondary">Reading the moves.</p>}
                        {movesError && <p className="text-sm font-sans text-red-700">{movesError}</p>}
                        {!movesLoading && !movesError && moves.length === 0 && (
                            <p className="text-sm font-sans text-text-secondary">
                                No moves yet. A received delivery, a spray or a count will appear here.
                            </p>
                        )}
                        {moves.length > 0 && (
                            <ul className="divide-y divide-border-color border border-border-color bg-panel-white">
                                {moves.map((move) => (
                                    <li key={move.id} className="px-4 py-2 flex flex-wrap items-baseline gap-x-4 gap-y-1">
                                        <span className="text-sm font-sans text-text-primary w-24">
                                            {move.occurred_on}
                                        </span>
                                        <span
                                            className={`text-[0.65rem] font-heading font-black uppercase tracking-[0.1em] w-28 ${
                                                KIND_CLASS[move.kind]
                                            }`}
                                        >
                                            {KIND_LABEL[move.kind]}
                                        </span>
                                        <span className="text-sm font-sans font-medium text-text-primary w-28">
                                            {signed(Number(move.amount), stockUnit)}
                                        </span>
                                        <span className="text-xs font-sans text-text-primary w-32">
                                            {move.staff_id == null
                                                ? 'Old Tom'
                                                : staffNameById.get(String(move.staff_id)) ??
                                                  `Staff ${move.staff_id}`}
                                        </span>
                                        {move.note && (
                                            <span className="text-xs font-sans text-text-secondary">{move.note}</span>
                                        )}
                                    </li>
                                ))}
                            </ul>
                        )}
                    </td>
                </tr>
            )}
        </>
    );
}
