import { useEffect, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import type { Sprayer } from '../../types';

interface SprayerManagerProps {
    open: boolean;
    onClose: () => void;
    sprayers: Sprayer[];
    onSaved: () => Promise<void> | void;
}

interface SprayerDraft {
    id: number | null;
    name: string;
    tank_gallons: string;
    gallons_per_acre: string;
    active: boolean;
}

const blank = (): SprayerDraft => ({
    id: null,
    name: '',
    tank_gallons: '',
    gallons_per_acre: '',
    active: true,
});

const toDraft = (sprayer: Sprayer): SprayerDraft => ({
    id: sprayer.id,
    name: sprayer.name,
    tank_gallons: String(sprayer.tank_gallons),
    gallons_per_acre: sprayer.gallons_per_acre != null ? String(sprayer.gallons_per_acre) : '',
    active: sprayer.active,
});

/**
 * The course's sprayers. Tank sizes and water rates are course data: this is
 * where they are entered, and nothing in the calculator hardcodes them.
 */
export default function SprayerManager({ open, onClose, sprayers, onSaved }: SprayerManagerProps) {
    const [draft, setDraft] = useState<SprayerDraft>(blank);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (!open) return;
        setDraft(blank());
        setError(null);
    }, [open]);

    const save = async () => {
        setSaving(true);
        setError(null);
        try {
            const name = draft.name.trim();
            const tank = Number(draft.tank_gallons);
            if (name === '') throw new Error('Give the sprayer a name.');
            if (!Number.isFinite(tank) || tank <= 0) {
                throw new Error('Tank gallons must be a number greater than 0.');
            }
            const rate = draft.gallons_per_acre.trim() === '' ? null : Number(draft.gallons_per_acre);
            if (rate !== null && (!Number.isFinite(rate) || rate <= 0)) {
                throw new Error('Gallons per acre must be greater than 0, or left blank.');
            }

            const row = {
                name,
                tank_gallons: tank,
                gallons_per_acre: rate,
                active: draft.active,
            };

            const { error: saveError } = draft.id
                ? await supabase.from('sprayers').update(row).eq('id', draft.id)
                : await supabase.from('sprayers').insert([row]);
            if (saveError) throw saveError;

            await onSaved();
            setDraft(blank());
        } catch (err) {
            setError(err instanceof Error ? err.message : 'The sprayer was not saved.');
        } finally {
            setSaving(false);
        }
    };

    if (!open) return null;

    const inputClasses =
        'w-full bg-dashboard-bg border border-border-color px-3 py-2 text-sm focus:border-turf-green outline-none transition-colors font-sans';

    return (
        <div className="fixed inset-0 bg-black/30 z-50 flex items-center justify-center p-4">
            <div className="bg-panel-white w-full max-w-2xl shadow-xl max-h-[90vh] flex flex-col">
                <div className="flex items-center justify-between px-6 py-4 border-b border-border-color">
                    <div>
                        <h3 className="text-sm font-heading font-black uppercase tracking-widest">
                            Sprayers
                        </h3>
                        <p className="text-xs text-text-secondary font-sans mt-1">
                            Course data. The calculator fills its tank size and water rate from here.
                        </p>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        className="text-text-secondary hover:text-red-500 transition-colors"
                        aria-label="Close"
                    >
                        <X className="w-5 h-5" />
                    </button>
                </div>

                <div className="overflow-auto px-6 py-4 space-y-4">
                    {sprayers.length === 0 && (
                        <p className="text-sm text-text-secondary font-sans">
                            No sprayers yet. Add the machine the course runs.
                        </p>
                    )}
                    {sprayers.map((sprayer) => (
                        <div
                            key={sprayer.id}
                            className="flex flex-wrap items-center gap-3 border border-border-color p-3"
                        >
                            <div className="flex-1 min-w-[160px]">
                                <p className="text-sm font-sans font-medium text-text-primary">
                                    {sprayer.name}
                                </p>
                                <p className="text-xs text-text-secondary font-sans">
                                    {sprayer.tank_gallons} gal
                                    {sprayer.gallons_per_acre != null
                                        ? ` · ${sprayer.gallons_per_acre} gal/acre`
                                        : ' · no water rate'}
                                    {sprayer.active ? '' : ' · inactive'}
                                </p>
                            </div>
                            <button
                                type="button"
                                onClick={() => {
                                    setDraft(toDraft(sprayer));
                                    setError(null);
                                }}
                                className="text-[0.7rem] font-heading font-black uppercase tracking-wider text-turf-green hover:text-turf-green-dark"
                            >
                                Edit
                            </button>
                        </div>
                    ))}

                    <div className="border-t border-border-color pt-4 space-y-3">
                        <p className="text-[0.65rem] font-heading font-black uppercase tracking-widest text-text-secondary">
                            {draft.id ? 'Edit sprayer' : 'Add a sprayer'}
                        </p>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                            <div className="sm:col-span-3">
                                <input
                                    className={inputClasses}
                                    placeholder="Name, e.g. Toro Multi Pro 5800"
                                    value={draft.name}
                                    onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                                />
                            </div>
                            <input
                                type="number"
                                min="0"
                                step="0.01"
                                className={inputClasses}
                                placeholder="Tank gallons"
                                value={draft.tank_gallons}
                                onChange={(e) => setDraft({ ...draft, tank_gallons: e.target.value })}
                            />
                            <input
                                type="number"
                                min="0"
                                step="0.1"
                                className={inputClasses}
                                placeholder="Gal/acre (optional)"
                                value={draft.gallons_per_acre}
                                onChange={(e) =>
                                    setDraft({ ...draft, gallons_per_acre: e.target.value })
                                }
                            />
                            <label className="flex items-center gap-2 text-xs font-sans text-text-secondary">
                                <input
                                    type="checkbox"
                                    checked={draft.active}
                                    onChange={(e) => setDraft({ ...draft, active: e.target.checked })}
                                />
                                Active
                            </label>
                        </div>
                        {error && <p className="text-sm text-red-700 font-sans">{error}</p>}
                    </div>
                </div>

                <div className="flex justify-between gap-3 px-6 py-4 border-t border-border-color">
                    <button
                        type="button"
                        onClick={() => setDraft(blank())}
                        className="px-4 py-3 border border-border-color text-text-secondary font-heading font-black text-[0.7rem] uppercase tracking-[0.2em] hover:bg-dashboard-bg transition-colors flex items-center gap-2"
                    >
                        <Plus className="w-3.5 h-3.5" /> New
                    </button>
                    <div className="flex gap-3">
                        <button
                            type="button"
                            onClick={onClose}
                            className="px-6 py-3 border border-border-color text-text-secondary font-heading font-black text-[0.7rem] uppercase tracking-[0.2em] hover:bg-dashboard-bg transition-colors"
                        >
                            Close
                        </button>
                        <button
                            type="button"
                            disabled={saving}
                            onClick={save}
                            className="px-6 py-3 bg-turf-green text-white font-heading font-black text-[0.7rem] uppercase tracking-[0.2em] hover:bg-turf-green-dark transition-colors shadow-sm disabled:opacity-50"
                        >
                            {saving ? 'Saving...' : 'Save Sprayer'}
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
}
