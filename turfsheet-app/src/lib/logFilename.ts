/**
 * The exported log's filename and its compliance footer.
 *
 * Both strings are printed on a regulator document, so they live here, away
 * from jsPDF: `pesticideLogExport.ts` imports jsPDF and cannot load under node,
 * and these two must be tested. That module re-exports both from this file, so
 * there is one copy of each.
 */

/** The fallback when the course setting is missing. */
export const DEFAULT_RETENTION_YEARS = 3;

/**
 * A course name as a filename fragment: lower case, letters and digits, single
 * hyphens, nothing on either end. An empty or punctuation-only name becomes
 * `course`, never an empty string, so the file always has a name.
 */
export function slugifyCourseName(name: unknown): string {
  const slug = String(name ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug === '' ? 'course' : slug;
}

/**
 * `<slug>-pesticide-log_<dates>.<ext>`. The date shapes are the ones the export
 * has always produced, so a saved file keeps sorting the same way.
 */
export function buildPesticideLogFilename(
  courseName: unknown,
  dateFrom?: string,
  dateTo?: string,
  ext = 'pdf'
): string {
  const base = `${slugifyCourseName(courseName)}-pesticide-log`;
  const iso = (s: string) => s.replace(/[^\d-]/g, '');

  if (dateFrom && dateTo) {
    return `${base}_${iso(dateFrom)}_to_${iso(dateTo)}.${ext}`;
  }
  if (dateFrom) {
    return `${base}_from_${iso(dateFrom)}.${ext}`;
  }
  if (dateTo) {
    return `${base}_to_${iso(dateTo)}.${ext}`;
  }

  const today = new Date();
  const y = today.getFullYear();
  const m = String(today.getMonth() + 1).padStart(2, '0');
  const d = String(today.getDate()).padStart(2, '0');
  return `${base}_${y}-${m}-${d}.${ext}`;
}

/**
 * The citation line, with the retention the course is set to. The singular is
 * used only for one year: the setting cannot be saved below two, but a wrong
 * sentence on a printed document is worse than the branch.
 */
export function complianceFooter(retentionYears: number): string {
  const years =
    Number.isFinite(retentionYears) && retentionYears > 0
      ? Math.trunc(retentionYears)
      : DEFAULT_RETENTION_YEARS;
  const unit = years === 1 ? 'year' : 'years';
  return (
    'Records maintained per IDAPA 02.03.03.101 (authority: Idaho Code § 22-3421)' +
    ` | Retain minimum ${years} ${unit}`
  );
}
