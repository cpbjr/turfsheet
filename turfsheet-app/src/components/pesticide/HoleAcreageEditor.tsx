import { useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { surfacesForHole } from '../../lib/holeSurfaces';
import type { CourseFeatureAcreage, SpraySurface } from '../../types';

interface HoleAcreageEditorProps {
    open: boolean;
    onClose: () => void;
    /** Holes to show, from course_settings.hole_count. */
    holeCount: number;
    /** The course_features rows that carry acreage today. */
    acreage: CourseFeatureAcreage[];
    /** Par per hole from turfsheet.holes. Empty leaves every cell as it is. */
    parByHole?: Record<number, number | null>;
    /** Re-read the acreage after a save. */
    onSaved: () => Promise<void> | void;
}

const SURFACES: { key: SpraySurface; label: string }[] = [
    { key: 'fairway', label: 'Fairway' },
    { key: 'approach', label: 'Approach' },
    { key: 'tee', label: 'Tee' },
    { key: 'green', label: 'Green' },
    { key: 'collar', label: 'Collar' },
];

const SQFT_PER_ACRE = 43560;

const cellKey = (hole: number, surface: string) => `${hole}|${surface}`;

/**
 * Acreage per hole and surface, typed by hand.
 *
 * The store is turfsheet.course_features: one row per hole and surface, with
 * area_sq_ft and no geometry. A cell with nothing in it stays blank: blank is
 * not zero, and a hole with no acreage never blocks a plan.
 */
export default function HoleAcreageEditor({
    open,
    onClose,
    holeCount,
    acreage,
    parByHole = {},
    onSaved,
}: HoleAcreageEditorProps) {
    const [values, setValues] = useState<Record<string, string>>({});
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);

    /** The row each cell came from, so a save updates instead of duplicating. */
    const existingRows = useMemo(() => {
        const map: Record<string, CourseFeatureAcreage> = {};
        for (const row of acreage) {
            if (row.hole_number == null || row.area_sq_ft == null) continue;
            map[cellKey(row.hole_number, row.feature_type)] = row;
        }
        return map;
    }, [acreage]);

    useEffect(() => {
        if (!open) return;
        const next: Record<string, string> = {};
        for (const [key, row] of Object.entries(existingRows)) {
            if (row.area_sq_ft == null) continue;
            next[key] = String(Math.round((row.area_sq_ft / SQFT_PER_ACRE) * 100) / 100);
        }
        setValues(next);
        setError(null);
    }, [open, existingRows]);

    const holes = Array.from({ length: holeCount > 0 ? holeCount : 18 }, (_, i) => i + 1);

    const save = async () => {
        setSaving(true);
        setError(null);
        try {
            for (const hole of holes) {
                const allowed = surfacesForHole(parByHole[hole]);
                for (const surface of SURFACES) {
                    // A par 3 has no fairway cell. Leave whatever row is stored
                    // alone: a real par 3 can carry a fairway.
                    if (!allowed.includes(surface.key)) continue;
                    const key = cellKey(hole, surface.key);
                    const typed = (values[key] ?? '').trim();
                    const existing = existingRows[key];

                    if (typed === '') {
                        // Cleared: remove the row that carried it. A blank cell
                        // is not a zero-acre row.
                        if (existing) {
                            const { error: deleteError } = await supabase
                                .from('course_features')
                                .delete()
                                .eq('id', existing.id);
                            if (deleteError) throw deleteError;
                        }
                        continue;
                    }

                    const acres = Number(typed);
                    if (!Number.isFinite(acres) || acres < 0) {
                        throw new Error(`${surface.label} ${hole}: enter acres as a number of 0 or more.`);
                    }
                    if (acres === 0) {
                        throw new Error(
                            `${surface.label} ${hole}: 0 acres is not an acreage. Leave the cell blank instead.`
                        );
                    }

                    const areaSqFt = Math.round(acres * SQFT_PER_ACRE * 100) / 100;
                    const name = `${surface.label} ${hole}`;

                    if (existing) {
                        if (existing.area_sq_ft === areaSqFt) continue;
                        const { error: updateError } = await supabase
                            .from('course_features')
                            .update({ area_sq_ft: areaSqFt, name, source: 'manual' })
                            .eq('id', existing.id);
                        if (updateError) throw updateError;
                    } else {
                        const { error: insertError } = await supabase.from('course_features').insert([
                            {
                                name,
                                feature_type: surface.key,
                                hole_number: hole,
                                area_sq_ft: areaSqFt,
                                source: 'manual',
                                confidence: 'low',
                                notes: 'Acreage typed by hand. Not surveyed.',
                            },
                        ]);
                        if (insertError) throw insertError;
                    }
                }
            }
            await onSaved();
            onClose();
        } catch (err) {
            setError(err instanceof Error ? err.message : 'The acreage was not saved.');
        } finally {
            setSaving(false);
        }
    };

    if (!open) return null;

    return (
        <div className="fixed inset-0 bg-black/30 z-50 flex items-center justify-center p-4">
            <div className="bg-panel-white w-full max-w-5xl shadow-xl max-h-[90vh] flex flex-col">
                <div className="flex items-center justify-between px-6 py-4 border-b border-border-color">
                    <div>
                        <h3 className="text-sm font-heading font-black uppercase tracking-widest">
                            Hole Acreage
                        </h3>
                        <p className="text-xs text-text-secondary font-sans mt-1">
                            Acres per hole and surface. A blank cell is blank, not zero. A hole with no
                            acreage still plans: type the gallons or tanks instead. A par 3 hole
                            leaves out its fairway cell; a real par 3 with a fairway keeps the
                            acreage it already has.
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

                <div className="overflow-auto px-6 py-4">
                    <table className="w-full border-collapse">
                        <thead>
                            <tr>
                                <th className="sticky left-0 bg-panel-white text-left text-[0.6rem] font-heading font-black uppercase tracking-widest text-text-secondary px-2 py-2">
                                    Hole
                                </th>
                                {SURFACES.map((surface) => (
                                    <th
                                        key={surface.key}
                                        className="text-left text-[0.6rem] font-heading font-black uppercase tracking-widest text-text-secondary px-2 py-2"
                                    >
                                        {surface.label}
                                    </th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {holes.map((hole) => {
                                const allowed = surfacesForHole(parByHole[hole]);
                                return (
                                <tr key={hole} className="border-t border-border-color">
                                    <td className="sticky left-0 bg-panel-white px-2 py-1 text-xs font-heading font-black">
                                        {hole}
                                    </td>
                                    {SURFACES.map((surface) => {
                                        if (!allowed.includes(surface.key)) {
                                            return (
                                                <td key={surface.key} className="px-2 py-1">
                                                    <span
                                                        className="inline-block w-20 text-xs font-sans text-text-secondary/60"
                                                        title={`Par 3: no ${surface.label.toLowerCase()}`}
                                                    >
                                                        no {surface.label.toLowerCase()}
                                                    </span>
                                                </td>
                                            );
                                        }
                                        const key = cellKey(hole, surface.key);
                                        return (
                                            <td key={surface.key} className="px-2 py-1">
                                                <input
                                                    type="number"
                                                    min="0"
                                                    step="0.01"
                                                    inputMode="decimal"
                                                    className="w-20 bg-dashboard-bg border border-border-color px-2 py-1 text-xs font-sans focus:border-turf-green outline-none"
                                                    value={values[key] ?? ''}
                                                    placeholder="—"
                                                    onChange={(e) =>
                                                        setValues((prev) => ({
                                                            ...prev,
                                                            [key]: e.target.value,
                                                        }))
                                                    }
                                                />
                                            </td>
                                        );
                                    })}
                                </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>

                {error && <p className="px-6 pb-2 text-sm text-red-700 font-sans">{error}</p>}

                <div className="flex justify-end gap-3 px-6 py-4 border-t border-border-color">
                    <button
                        type="button"
                        onClick={onClose}
                        className="px-6 py-3 border border-border-color text-text-secondary font-heading font-black text-[0.7rem] uppercase tracking-[0.2em] hover:bg-dashboard-bg transition-colors"
                    >
                        Cancel
                    </button>
                    <button
                        type="button"
                        disabled={saving}
                        onClick={save}
                        className="px-6 py-3 bg-turf-green text-white font-heading font-black text-[0.7rem] uppercase tracking-[0.2em] hover:bg-turf-green-dark transition-colors shadow-sm disabled:opacity-50"
                    >
                        {saving ? 'Saving...' : 'Save Acreage'}
                    </button>
                </div>
            </div>
        </div>
    );
}
