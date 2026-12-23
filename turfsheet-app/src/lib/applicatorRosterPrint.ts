/**
 * The applicator roster, built as a full HTML document and printed.
 *
 * One page a superintendent can hand to the Idaho State Department of
 * Agriculture with a license request: every licensed applicator, the license
 * type and number, the categories, the expiry, and who supervises each
 * apprentice (Phase 1 plan decision D8).
 *
 * No runtime imports and no import of the roster builder: the page computes
 * every value and passes plain rows in, so this module stays importable by a
 * plain `node src/lib/licenses.test.mjs` and cannot drift into a second source
 * of truth for the expiry date.
 *
 * Load-bearing wording rules:
 * - An unrecorded value says "not recorded". Nothing is invented.
 * - An expired license is marked expired, not hidden.
 */

/** The roster row this module prints. Structurally a licenses.RosterRow. */
export interface RosterRowLike {
    name: string;
    role: string;
    licenseType: string;
    licenseNumber: string;
    categories: string;
    expiry: string;
    status: string;
    daysLeft: number | null;
    supervisingProfessional: string;
}

export interface ApplicatorRosterInput {
    courseName?: string | null;
    rows: RosterRowLike[];
    /** When the roster was pulled, already formatted for people. */
    printedLabel?: string | null;
    autoPrint?: boolean;
}

/** Escape every value that reaches the document. Defines its own copy: no imports. */
function escapeHtml(value: unknown): string {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function cell(value: string | null | undefined): string {
    const text = String(value ?? '').trim();
    return text === '' ? 'not recorded' : text;
}

const ROSTER_CSS = `
  * { box-sizing: border-box; }
  body { font-family: Georgia, 'Times New Roman', serif; color: #111; margin: 0; padding: 24px; }
  h1 { font-size: 20px; margin: 0 0 4px 0; }
  .sub { font-size: 12px; color: #444; margin: 0 0 16px 0; }
  table { width: 100%; border-collapse: collapse; font-size: 11px; }
  thead th { text-align: left; background: #eee; border: 1px solid #999; padding: 5px 6px; font-size: 10px; text-transform: uppercase; }
  tbody td { border: 1px solid #999; padding: 5px 6px; vertical-align: top; }
  tbody tr:nth-child(even) td { background: #fafafa; }
  .expired { color: #a11; font-weight: bold; }
  .none { font-size: 12px; font-style: italic; padding: 12px 0; }
  .foot { margin-top: 18px; font-size: 10px; color: #555; }
  @media print { body { padding: 0; } thead { display: table-header-group; } }
`;

/** Full portrait-letter HTML document. */
export function buildApplicatorRosterHtml(input: ApplicatorRosterInput): string {
    const rows = input.rows ?? [];
    const courseName = cell(input.courseName);
    const printed = cell(input.printedLabel);

    const body = rows.length
        ? rows
              .map((row) => {
                  const expired = row.status === 'expired';
                  return (
                      `<tr>` +
                      `<td>${escapeHtml(cell(row.name))}</td>` +
                      `<td>${escapeHtml(cell(row.role))}</td>` +
                      `<td>${escapeHtml(cell(row.licenseType))}</td>` +
                      `<td>${escapeHtml(cell(row.licenseNumber))}</td>` +
                      `<td>${escapeHtml(cell(row.categories))}</td>` +
                      `<td${expired ? ' class="expired"' : ''}>${escapeHtml(cell(row.expiry))}` +
                      `${expired ? ' (expired)' : ''}</td>` +
                      `<td>${escapeHtml(cell(row.supervisingProfessional))}</td>` +
                      `</tr>`
                  );
              })
              .join('')
        : '<tr><td colspan="7" class="none">No licensed applicators on record.</td></tr>';

    const autoPrint = input.autoPrint
        ? `<script>window.onload = function() { setTimeout(function() { window.print(); }, 250); }</script>`
        : '';

    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<title>${escapeHtml(courseName)} applicator roster</title>
<style>${ROSTER_CSS}</style>
${autoPrint}
</head>
<body>
  <h1>${escapeHtml(courseName)} — licensed applicator roster</h1>
  <p class="sub">Pulled ${escapeHtml(printed)} · ${rows.length} license record${rows.length === 1 ? '' : 's'}</p>
  <table>
    <thead>
      <tr>
        <th>Applicator</th>
        <th>Role</th>
        <th>License type</th>
        <th>License number</th>
        <th>Categories</th>
        <th>Expires</th>
        <th>Supervising professional</th>
      </tr>
    </thead>
    <tbody>${body}</tbody>
  </table>
  <p class="foot">Expiry is the last day of the current license period. An apprentice license cannot be renewed.</p>
</body>
</html>`;
}

/** Open a dedicated print window, the same call the pin sheet makes. */
export function openApplicatorRosterPrintWindow(
    input: ApplicatorRosterInput
): { ok: true } | { ok: false; reason: string } {
    const html = buildApplicatorRosterHtml({ ...input, autoPrint: true });
    const w = window.open('', '_blank');
    if (!w) {
        return {
            ok: false,
            reason: 'Pop-up blocked — allow pop-ups for this site, then try Print roster again.',
        };
    }
    w.document.open();
    w.document.write(html);
    w.document.close();
    return { ok: true };
}
