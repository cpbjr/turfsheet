import { useMemo, useState } from 'react';
import { Check } from 'lucide-react';
import { saveHolePars } from '../lib/pesticideData';
import {
  parTotal,
  parsSetCount,
  visibleHoleNumbers,
} from '../lib/holeSurfaces';
import type { CourseHole } from '../types';

/**
 * Per-hole par on the Settings page.
 *
 * One select per hole the course plays today (1..hole_count). Rows above the
 * hole count stay in turfsheet.holes and stay hidden here: a hole-count typo
 * never loses a par. The total sits beside the heading so the superintendent
 * can check the card at a glance. Blank is a real answer: it changes nothing
 * on any screen.
 */

const PAR_OPTIONS = [3, 4, 5, 6];

interface HoleParEditorProps {
  /** course_settings.hole_count, saved. */
  holeCount: number;
  /** Every row from turfsheet.holes, including hidden ones. */
  holes: CourseHole[];
  onSaved: () => Promise<void> | void;
}

type SaveState = 'idle' | 'saving' | 'saved' | 'error';

const inputClasses =
  'w-full px-2 py-1.5 border border-border-color rounded font-sans focus:outline-none focus:border-turf-green';
const labelClasses = 'block text-xs font-sans font-medium text-text-secondary mb-1';

export default function HoleParEditor({ holeCount, holes, onSaved }: HoleParEditorProps) {
  const visible = useMemo(() => visibleHoleNumbers(holeCount), [holeCount]);

  /** The pars as the database holds them, for the visible holes. */
  const baseValues = useMemo(() => {
    const byHole = new Map(holes.map((row) => [row.hole_number, row.par]));
    const next: Record<number, string> = {};
    for (const hole of visible) {
      const par = byHole.get(hole);
      next[hole] = par === null || par === undefined ? '' : String(par);
    }
    return next;
  }, [holes, visible]);

  /** What the superintendent changed since the read. Empty after a save. */
  const [edits, setEdits] = useState<Record<number, string>>({});
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [error, setError] = useState<string | null>(null);

  const valueFor = (hole: number) => edits[hole] ?? baseValues[hole] ?? '';

  const parByHole = useMemo(() => {
    const out: Record<number, number | null> = {};
    for (const hole of visible) {
      const raw = edits[hole] ?? baseValues[hole] ?? '';
      out[hole] = raw === '' ? null : Number(raw);
    }
    return out;
  }, [visible, edits, baseValues]);

  const total = parTotal(parByHole, holeCount);
  const setCount = parsSetCount(parByHole, holeCount);

  const setPar = (hole: number, value: string) => {
    setEdits((prev) => ({ ...prev, [hole]: value }));
    setSaveState('idle');
    setError(null);
  };

  const saveErrorMessage = (err: unknown): string => {
    const e = (err ?? {}) as { code?: string; message?: string };
    const message = typeof e.message === 'string' ? e.message.trim() : '';
    if (
      e.code === '42501' ||
      e.code === 'PGRST116' ||
      /row-level security|permission denied/i.test(message)
    ) {
      return 'Only an Administrator or Superintendent can change the hole pars. Nothing was saved.';
    }
    if (message !== '') return `Hole pars could not be saved: ${message}`;
    return 'Hole pars could not be saved. Try again.';
  };

  const handleSave = async () => {
    setError(null);
    const rows = visible.map((hole) => {
      const raw = valueFor(hole);
      return { hole_number: hole, par: raw === '' ? null : Number(raw) };
    });
    setSaveState('saving');
    try {
      await saveHolePars(rows);
      await onSaved();
      setEdits({});
      setSaveState('saved');
      window.setTimeout(
        () => setSaveState((current) => (current === 'saved' ? 'idle' : current)),
        2500
      );
    } catch (err) {
      setError(saveErrorMessage(err));
      setSaveState('error');
    }
  };

  return (
    <div>
      <div className="flex items-baseline gap-3 flex-wrap mb-4">
        <h2 className="text-lg font-heading font-bold text-text-primary">Hole Par</h2>
        <span className="text-sm font-sans font-medium text-text-primary">
          Par total {setCount > 0 ? total : '—'}
          {setCount > 0 && setCount < holeCount ? ` (${setCount} of ${holeCount} holes set)` : ''}
        </span>
      </div>

      <p className="text-sm text-text-secondary mb-4">
        Set the par for each hole the course plays. Blank is fine and changes nothing. A par 3
        leaves the fairway cell out of the acreage editor and Fairways is not offered for it in
        the calculator. A real par 3 can still carry a fairway: clear its par if yours does.
      </p>

      <div className="grid grid-cols-3 sm:grid-cols-6 gap-3 mb-4">
        {visible.map((hole) => (
          <div key={hole}>
            <label className={labelClasses} htmlFor={`hole-par-${hole}`}>
              Hole {hole}
            </label>
            <select
              id={`hole-par-${hole}`}
              value={valueFor(hole)}
              onChange={(e) => setPar(hole, e.target.value)}
              className={inputClasses}
            >
              <option value="">—</option>
              {PAR_OPTIONS.map((par) => (
                <option key={par} value={par}>
                  {par}
                </option>
              ))}
            </select>
          </div>
        ))}
      </div>

      {error && (
        <div className="border border-red-300 bg-red-50 rounded p-3 mb-4">
          <p className="text-sm font-sans text-red-700">{error}</p>
        </div>
      )}

      <div className="flex items-center gap-4">
        <button
          onClick={handleSave}
          disabled={saveState === 'saving'}
          className="bg-turf-green text-white px-6 py-2 rounded font-sans font-medium hover:bg-turf-green-dark disabled:opacity-60"
        >
          {saveState === 'saving' ? 'Saving...' : 'Save Hole Pars'}
        </button>
        {saveState === 'saved' && (
          <span className="flex items-center gap-2 text-turf-green font-sans text-sm">
            <Check className="w-4 h-4" />
            Saved
          </span>
        )}
      </div>

      <p className="text-xs font-sans text-text-secondary mt-2">
        Holes above the course&apos;s hole count stay stored and hidden, so shrinking the count
        loses no par and no acreage. An Administrator or a Superintendent can change the pars.
      </p>
    </div>
  );
}
