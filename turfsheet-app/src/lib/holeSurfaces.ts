/**
 * The per-hole rules behind the course definition: which surfaces a hole
 * carries, the par total, and what a hole-count change does to the hole rows.
 * Pure: imported by the Settings par editor, the acreage editor and the
 * calculator, so the three screens cannot drift apart about a par 3.
 *
 * Nothing here refuses a save or deletes a row. A par 3 simply does not offer
 * a fairway; a blank par leaves the screen exactly as it is today; and
 * shrinking the hole count hides extra holes instead of removing their rows.
 */

import type { SpraySurface } from '../types';

/** The five surfaces the calculator plans by, in screen order. */
export const SPRAY_SURFACES: SpraySurface[] = ['fairway', 'approach', 'tee', 'green', 'collar'];

/** The pars the holes table accepts (CHECK par BETWEEN 3 AND 6). */
export const MIN_PAR = 3;
export const MAX_PAR = 6;

/** The hole counts the course_settings check accepts. */
export const HOLE_COUNT_OPTIONS = [9, 18, 27] as const;

/** A par the holes table accepts: a whole number from 3 to 6. */
export function isValidPar(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= MIN_PAR && value <= MAX_PAR;
}

/**
 * The surfaces a hole carries, given its par. A par 3 carries no fairway. A
 * blank par (null, undefined or anything not 3) changes nothing: all five.
 */
export function surfacesForHole(par: number | null | undefined): SpraySurface[] {
  if (par === 3) return SPRAY_SURFACES.filter((surface) => surface !== 'fairway');
  return [...SPRAY_SURFACES];
}

/**
 * The surfaces offered for a selected set of holes: a surface is offered when
 * at least one selected hole can carry it. No holes selected offers every
 * surface, which is what the screen shows today.
 */
export function surfacesForHoles(
  holes: number[],
  parByHole: Record<number, number | null | undefined>
): SpraySurface[] {
  if (holes.length === 0) return [...SPRAY_SURFACES];
  const offered = new Set<SpraySurface>();
  for (const hole of holes) {
    for (const surface of surfacesForHole(parByHole[hole])) offered.add(surface);
  }
  return SPRAY_SURFACES.filter((surface) => offered.has(surface));
}

/** The sum of the pars that are set, among holes 1..holeCount. Blank adds nothing. */
export function parTotal(
  parByHole: Record<number, number | null | undefined>,
  holeCount?: number
): number {
  let total = 0;
  for (const [key, value] of Object.entries(parByHole)) {
    const hole = Number(key);
    if (holeCount != null && (hole < 1 || hole > holeCount)) continue;
    if (isValidPar(value)) total += value;
  }
  return total;
}

/** How many of holes 1..holeCount have a par set. */
export function parsSetCount(
  parByHole: Record<number, number | null | undefined>,
  holeCount: number
): number {
  let count = 0;
  for (let hole = 1; hole <= holeCount; hole += 1) {
    if (isValidPar(parByHole[hole])) count += 1;
  }
  return count;
}

/** The hole numbers a course plays today: 1..holeCount. */
export function visibleHoleNumbers(holeCount: number): number[] {
  const count = Number.isFinite(holeCount) && holeCount > 0 ? Math.trunc(holeCount) : 0;
  return Array.from({ length: count }, (_, index) => index + 1);
}

export interface HoleCountChange {
  /** Missing rows to add for 1..newHoleCount, par null. */
  add: number[];
  /** Existing rows above newHoleCount. Hidden, never deleted. */
  hide: number[];
}

/**
 * What a new hole_count does to turfsheet.holes.
 *
 * Growing it adds the missing hole rows. Shrinking it hides the extra holes.
 * Neither path deletes anything: a hole row above the count stays in the
 * table, and so does every course_features acreage row for it, so a course
 * that fixes a typo loses nothing. There is deliberately no remove list here.
 */
export function holeCountChange(newHoleCount: number, existingHoleNumbers: number[]): HoleCountChange {
  const existing = new Set(existingHoleNumbers);
  const add: number[] = [];
  for (const hole of visibleHoleNumbers(newHoleCount)) {
    if (!existing.has(hole)) add.push(hole);
  }
  const hide = [...existing].filter((hole) => hole > newHoleCount).sort((a, b) => a - b);
  return { add, hide };
}
