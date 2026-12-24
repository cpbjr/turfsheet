import React, { useState } from 'react';
import type { ChemicalProduct, ChemicalProductType, RateUnit, SignalWord } from '../../types';
import type { TankHoldKind } from '../../lib/tankHold';
import { initialFormState } from '../../lib/productFormState';
import type { ProductFormState } from '../../lib/productFormState';

interface ProductFormProps {
    onSubmit: (data: Omit<ChemicalProduct, 'id' | 'created_at' | 'updated_at'>) => void;
    onCancel: () => void;
    initialData?: ChemicalProduct;
    existingNames?: string[];
}

const PRODUCT_TYPES: { value: ChemicalProductType; label: string }[] = [
    { value: 'HERBICIDE', label: 'Herbicide' },
    { value: 'FUNGICIDE', label: 'Fungicide' },
    { value: 'INSECTICIDE', label: 'Insecticide' },
    { value: 'FERTILIZER', label: 'Fertilizer' },
    { value: 'PGR', label: 'Plant Growth Regulator' },
    { value: 'ALGAECIDE', label: 'Algaecide' },
    { value: 'IRON_SUPPLEMENT', label: 'Iron Supplement' },
    { value: 'SURFACTANT', label: 'Surfactant' },
    { value: 'OTHER', label: 'Other' },
];

const RATE_UNITS: { value: RateUnit; label: string }[] = [
    { value: 'oz/1000sqft', label: 'oz / 1,000 sq ft' },
    { value: 'lbs/1000sqft', label: 'lbs / 1,000 sq ft' },
    { value: 'oz/acre', label: 'oz / acre' },
    { value: 'lbs/acre', label: 'lbs / acre' },
];

/**
 * The tank hold kinds, in the words the applicator reads on the label. The
 * value is what the database stores; the label is what a person answers to.
 */
const TANK_HOLD_KINDS: { value: TankHoldKind; label: string }[] = [
    { value: 'not_checked', label: 'Not checked' },
    { value: 'overnight', label: 'Overnight allowed' },
    { value: 'same_day', label: 'Same day only' },
    { value: 'hours', label: 'A number of hours' },
];

export default function ProductForm({ onSubmit, onCancel, initialData, existingNames }: ProductFormProps) {
    const [formData, setFormData] = useState<ProductFormState>(() => initialFormState(initialData));

    const [nameError, setNameError] = useState('');

    const checkDuplicate = (name: string): boolean => {
        if (!existingNames) return false;
        const isDuplicate = existingNames.some(
            n => n.toLowerCase() === name.trim().toLowerCase() &&
            (!initialData || n.toLowerCase() !== initialData.name.toLowerCase())
        );
        if (isDuplicate) {
            setNameError('A product with this name already exists');
            return true;
        }
        setNameError('');
        return false;
    };

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        if (checkDuplicate(formData.name)) return;
        // Blank must not reach the || 0 below, which would silently record a zero REI
        // the label never set. A typed 0 is still explicit and legal.
        if (formData.rei_hours.trim() === '') {
            alert('REI is required. Enter 0 when the label sets no restriction.');
            return;
        }
        // A clock hold with no clock is not an answer. The database refuses it
        // (the two columns move together), so say so here rather than on save.
        if (formData.tank_hold_kind === 'hours') {
            const hours = parseFloat(formData.tank_hold_hours);
            if (!Number.isFinite(hours) || hours <= 0) {
                alert('Enter the number of hours the label allows. It must be more than zero.');
                return;
            }
        }
        onSubmit({
            name: formData.name,
            type: formData.type,
            manufacturer: formData.manufacturer || undefined,
            epa_registration: formData.epa_registration || undefined,
            active_ingredient: formData.active_ingredient || undefined,
            concentration_pct: formData.concentration_pct ? parseFloat(formData.concentration_pct) : undefined,
            analysis: formData.analysis || undefined,
            rei_hours: parseInt(formData.rei_hours) || 0,
            default_rate: formData.default_rate ? parseFloat(formData.default_rate) : undefined,
            rate_unit: formData.rate_unit,
            carrier_volume_gal: parseFloat(formData.carrier_volume_gal) || 2,
            signal_word: (formData.signal_word as SignalWord) || undefined,
            warnings: formData.warnings || undefined,
            max_wind_mph: formData.max_wind_mph ? parseInt(formData.max_wind_mph) : undefined,
            min_temp_f: formData.min_temp_f ? parseInt(formData.min_temp_f) : undefined,
            max_temp_f: formData.max_temp_f ? parseInt(formData.max_temp_f) : undefined,
            rain_delay_hours: formData.rain_delay_hours ? parseInt(formData.rain_delay_hours) : undefined,
            notes: formData.notes || undefined,
            is_active: formData.is_active,
            // The tank hold, read off the label. A kind of hours carries the
            // number; every other kind stores NULL for it, so the two columns
            // can never disagree.
            tank_hold_kind: formData.tank_hold_kind,
            tank_hold_hours:
                formData.tank_hold_kind === 'hours' ? parseFloat(formData.tank_hold_hours) : null,
            tank_hold_wording: formData.tank_hold_wording.trim() || undefined,
            tank_hold_source_url: formData.tank_hold_source_url.trim() || undefined,
            tank_hold_is_recommendation: formData.tank_hold_is_recommendation,
        });
    };

    const inputClasses = "w-full bg-dashboard-bg border border-border-color px-4 py-3 text-sm focus:border-turf-green outline-none transition-colors font-sans";
    const labelClasses = "block text-[0.65rem] font-heading font-black text-text-secondary uppercase tracking-widest mb-2";

    return (
        <form onSubmit={handleSubmit} className="space-y-6">
            {/* Row 1: Name | Type */}
            <div className="grid grid-cols-2 gap-4">
                <div>
                    <label className={labelClasses}>Product Name *</label>
                    <input
                        required
                        type="text"
                        className={`${inputClasses}${nameError ? ' border-red-400' : ''}`}
                        placeholder="e.g. 2,4-D Amine"
                        value={formData.name}
                        onChange={(e) => { setFormData({ ...formData, name: e.target.value }); if (nameError) setNameError(''); }}
                        onBlur={(e) => checkDuplicate(e.target.value)}
                    />
                    {nameError && (
                        <p className="text-red-600 text-xs mt-1">{nameError}</p>
                    )}
                </div>
                <div>
                    <label className={labelClasses}>Product Type *</label>
                    <select
                        required
                        className={inputClasses}
                        value={formData.type}
                        onChange={(e) => setFormData({ ...formData, type: e.target.value as ChemicalProductType })}
                    >
                        {PRODUCT_TYPES.map((t) => (
                            <option key={t.value} value={t.value}>{t.label}</option>
                        ))}
                    </select>
                </div>
            </div>

            {/* Row 2: Manufacturer | EPA Registration */}
            <div className="grid grid-cols-2 gap-4">
                <div>
                    <label className={labelClasses}>Manufacturer</label>
                    <input
                        type="text"
                        className={inputClasses}
                        placeholder="e.g. Alligare, Bayer"
                        value={formData.manufacturer}
                        onChange={(e) => setFormData({ ...formData, manufacturer: e.target.value })}
                    />
                </div>
                <div>
                    <label className={labelClasses}>EPA Registration #</label>
                    <input
                        type="text"
                        className={inputClasses}
                        placeholder="e.g. 81927-23"
                        value={formData.epa_registration}
                        onChange={(e) => setFormData({ ...formData, epa_registration: e.target.value })}
                    />
                </div>
            </div>

            {/* Row 3: Active Ingredient | Concentration */}
            <div className="grid grid-cols-2 gap-4">
                <div>
                    <label className={labelClasses}>Active Ingredient</label>
                    <input
                        type="text"
                        className={inputClasses}
                        placeholder="e.g. 2,4-Dichlorophenoxyacetic acid"
                        value={formData.active_ingredient}
                        onChange={(e) => setFormData({ ...formData, active_ingredient: e.target.value })}
                    />
                </div>
                <div>
                    <label className={labelClasses}>Concentration %</label>
                    <input
                        type="number"
                        step="0.001"
                        min="0"
                        max="100"
                        className={inputClasses}
                        placeholder="e.g. 47.2"
                        value={formData.concentration_pct}
                        onChange={(e) => setFormData({ ...formData, concentration_pct: e.target.value })}
                    />
                </div>
            </div>

            {/* Row 4: Analysis | REI Hours */}
            <div className="grid grid-cols-2 gap-4">
                <div>
                    <label className={labelClasses}>Fertilizer Analysis (N-P-K)</label>
                    <input
                        type="text"
                        className={inputClasses}
                        placeholder="e.g. 20-5-30"
                        value={formData.analysis}
                        onChange={(e) => setFormData({ ...formData, analysis: e.target.value })}
                    />
                </div>
                <div>
                    <label className={labelClasses}>REI (Re-Entry Interval Hours) *</label>
                    <input
                        type="number"
                        min="0"
                        className={inputClasses}
                        placeholder="0"
                        value={formData.rei_hours}
                        onChange={(e) => setFormData({ ...formData, rei_hours: e.target.value })}
                    />
                </div>
            </div>

            {/* Row 5: Default Rate | Rate Unit */}
            <div className="grid grid-cols-2 gap-4">
                <div>
                    <label className={labelClasses}>Label Rate (Default)</label>
                    <input
                        type="number"
                        step="0.0001"
                        min="0"
                        className={inputClasses}
                        placeholder="e.g. 1.5"
                        value={formData.default_rate}
                        onChange={(e) => setFormData({ ...formData, default_rate: e.target.value })}
                    />
                </div>
                <div>
                    <label className={labelClasses}>Rate Unit</label>
                    <select
                        className={inputClasses}
                        value={formData.rate_unit}
                        onChange={(e) => setFormData({ ...formData, rate_unit: e.target.value as RateUnit })}
                    >
                        {RATE_UNITS.map((u) => (
                            <option key={u.value} value={u.value}>{u.label}</option>
                        ))}
                    </select>
                </div>
            </div>

            {/* Row 6: Carrier Volume | Signal Word */}
            <div className="grid grid-cols-2 gap-4">
                <div>
                    <label className={labelClasses}>Carrier Water (gal / 1,000 sq ft)</label>
                    <input
                        type="number"
                        step="0.1"
                        min="0"
                        className={inputClasses}
                        placeholder="2.0"
                        value={formData.carrier_volume_gal}
                        onChange={(e) => setFormData({ ...formData, carrier_volume_gal: e.target.value })}
                    />
                </div>
                <div>
                    <label className={labelClasses}>Signal Word</label>
                    <select
                        className={inputClasses}
                        value={formData.signal_word}
                        onChange={(e) => setFormData({ ...formData, signal_word: e.target.value })}
                    >
                        <option value="">None</option>
                        <option value="CAUTION">CAUTION</option>
                        <option value="WARNING">WARNING</option>
                        <option value="DANGER">DANGER</option>
                    </select>
                </div>
            </div>

            {/* Row 7: Weather Restrictions */}
            <div className="grid grid-cols-4 gap-4">
                <div>
                    <label className={labelClasses}>Max Wind (mph)</label>
                    <input
                        type="number"
                        min="0"
                        className={inputClasses}
                        placeholder="e.g. 15"
                        value={formData.max_wind_mph}
                        onChange={(e) => setFormData({ ...formData, max_wind_mph: e.target.value })}
                    />
                </div>
                <div>
                    <label className={labelClasses}>Min Temp (F)</label>
                    <input
                        type="number"
                        className={inputClasses}
                        placeholder="e.g. 50"
                        value={formData.min_temp_f}
                        onChange={(e) => setFormData({ ...formData, min_temp_f: e.target.value })}
                    />
                </div>
                <div>
                    <label className={labelClasses}>Max Temp (F)</label>
                    <input
                        type="number"
                        className={inputClasses}
                        placeholder="e.g. 85"
                        value={formData.max_temp_f}
                        onChange={(e) => setFormData({ ...formData, max_temp_f: e.target.value })}
                    />
                </div>
                <div>
                    <label className={labelClasses}>Rain Delay (hrs)</label>
                    <input
                        type="number"
                        min="0"
                        className={inputClasses}
                        placeholder="e.g. 24"
                        value={formData.rain_delay_hours}
                        onChange={(e) => setFormData({ ...formData, rain_delay_hours: e.target.value })}
                    />
                </div>
            </div>

            {/* Warnings & Cautions */}
            <div>
                <label className={labelClasses}>Label Warnings & Cautions</label>
                <textarea
                    className={`${inputClasses} min-h-[100px] resize-none`}
                    placeholder="Key warnings from the product label (environmental hazards, PPE requirements, application restrictions...)"
                    value={formData.warnings}
                    onChange={(e) => setFormData({ ...formData, warnings: e.target.value })}
                />
            </div>

            {/* Tank hold: how long the mix may stand, read off this label. */}
            <div className="border border-border-color p-4 space-y-4">
                <div>
                    <p className="text-[0.7rem] font-heading font-black uppercase tracking-widest text-text-primary">
                        Tank hold
                    </p>
                    <p className="text-xs font-sans text-text-secondary mt-1">
                        What the label says about mixing ahead. This warns on the calculator and on the
                        record. It never stops a spray from being recorded, and "not checked" is not the
                        same as safe.
                    </p>
                </div>
                <div className="grid grid-cols-2 gap-4">
                    <div>
                        <label className={labelClasses}>Mix hold</label>
                        <select
                            className={inputClasses}
                            value={formData.tank_hold_kind}
                            onChange={(e) =>
                                setFormData({
                                    ...formData,
                                    tank_hold_kind: e.target.value as TankHoldKind,
                                })
                            }
                        >
                            {TANK_HOLD_KINDS.map((kind) => (
                                <option key={kind.value} value={kind.value}>
                                    {kind.label}
                                </option>
                            ))}
                        </select>
                    </div>
                    {formData.tank_hold_kind === 'hours' && (
                        <div>
                            <label className={labelClasses}>Hours *</label>
                            <input
                                type="number"
                                min="0.01"
                                step="0.01"
                                required
                                className={inputClasses}
                                placeholder="e.g. 24"
                                value={formData.tank_hold_hours}
                                onChange={(e) =>
                                    setFormData({ ...formData, tank_hold_hours: e.target.value })
                                }
                            />
                        </div>
                    )}
                </div>
                <div>
                    <label className={labelClasses}>Label wording</label>
                    <input
                        type="text"
                        className={inputClasses}
                        placeholder="e.g. Mix and apply them the same day"
                        value={formData.tank_hold_wording}
                        onChange={(e) =>
                            setFormData({ ...formData, tank_hold_wording: e.target.value })
                        }
                    />
                </div>
                <div>
                    <label className={labelClasses}>Source link</label>
                    <input
                        type="url"
                        className={inputClasses}
                        placeholder="https://..."
                        value={formData.tank_hold_source_url}
                        onChange={(e) =>
                            setFormData({ ...formData, tank_hold_source_url: e.target.value })
                        }
                    />
                </div>
                <label className="flex items-center gap-3 cursor-pointer">
                    <input
                        type="checkbox"
                        className="w-4 h-4 accent-turf-green"
                        checked={formData.tank_hold_is_recommendation}
                        onChange={(e) =>
                            setFormData({
                                ...formData,
                                tank_hold_is_recommendation: e.target.checked,
                            })
                        }
                    />
                    <span className="text-sm font-sans text-text-primary">
                        Label wording is a recommendation, not a restriction
                    </span>
                </label>
            </div>

            {/* Notes */}
            <div>
                <label className={labelClasses}>Notes</label>
                <textarea
                    className={`${inputClasses} min-h-[80px] resize-none`}
                    placeholder="Application tips, mixing instructions, etc."
                    value={formData.notes}
                    onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                />
            </div>

            {/* Active checkbox */}
            <div>
                <label className="flex items-center gap-3 cursor-pointer">
                    <input
                        type="checkbox"
                        className="w-4 h-4 accent-turf-green"
                        checked={formData.is_active}
                        onChange={(e) => setFormData({ ...formData, is_active: e.target.checked })}
                    />
                    <span className="text-sm font-sans text-text-primary">Active Product</span>
                </label>
            </div>

            {/* Buttons */}
            <div className="pt-4 flex gap-4">
                <button
                    type="button"
                    onClick={onCancel}
                    className="flex-1 px-6 py-4 border border-border-color text-text-secondary font-heading font-black text-[0.7rem] uppercase tracking-[0.2em] hover:bg-dashboard-bg transition-colors"
                >
                    Cancel
                </button>
                <button
                    type="submit"
                    className="flex-1 px-6 py-4 bg-turf-green text-white font-heading font-black text-[0.7rem] uppercase tracking-[0.2em] hover:bg-turf-green-dark transition-colors shadow-sm"
                >
                    {initialData ? 'Update Product' : 'Add Product'}
                </button>
            </div>
        </form>
    );
}
