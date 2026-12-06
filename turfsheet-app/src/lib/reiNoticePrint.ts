/**
 * One-page restricted-entry notice, built as a full HTML document.
 *
 * No runtime imports and no imports of the app's clock/export helpers: the page
 * computes every value and passes a plain object in, so this module stays
 * importable by a plain `node src/lib/reiNoticePrint.test.mjs` and cannot drift
 * into a second source of truth for the clear time.
 *
 * Load-bearing wording rules:
 * - Never claim the sign satisfies a posting rule. It is a courtesy notice.
 * - Never invent a clear time or an REI. Missing values say "not recorded".
 */

export interface ReiNoticeProductInput {
    name?: string | null;
    epaReg?: string | null;
    reiHours?: number | null;
}

export interface ReiNoticeInput {
    courseName?: string | null;
    courseLocation?: string | null;
    area?: string | null;
    /** When the mix was applied, already formatted for people. */
    sprayedLabel?: string | null;
    /** When the area reopens, already formatted in course time. */
    clearLabel?: string | null;
    /** Longest REI in the mix, in hours. */
    hours: number;
    timeEstimated?: boolean;
    products: ReiNoticeProductInput[];
    appliedBy?: string | null;
    printedLabel?: string | null;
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

function reiCell(hours: number | null | undefined): string {
    return typeof hours === 'number' && Number.isFinite(hours)
        ? `${hours} hours`
        : 'not recorded';
}

/** Full portrait-letter HTML document that prints itself once on load. */
export function buildReiNoticeHtml(input: ReiNoticeInput): string {
    const products = input.products ?? [];

    const productRows = products
        .map((product) => {
            const name = String(product.name ?? '').trim() || 'not recorded';
            const epaReg = String(product.epaReg ?? '').trim() || 'not recorded';
            return `<tr><td>${escapeHtml(name)}</td><td>${escapeHtml(epaReg)}</td>` +
                `<td>${escapeHtml(reiCell(product.reiHours))}</td></tr>`;
        })
        .join('\n            ');

    const courseName = String(input.courseName ?? '').trim();
    const courseLocation = String(input.courseLocation ?? '').trim();
    const area = String(input.area ?? '').trim() || 'Area not recorded';
    const appliedBy = String(input.appliedBy ?? '').trim();

    const estimatedNote = input.timeEstimated
        ? '<div class="estimated">(spray time not recorded, estimated)</div>'
        : '';

    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="utf-8">
    <title>Restricted Entry Notice</title>
    <style>
        @page { size: letter portrait; margin: 0.5in; }
        * { box-sizing: border-box; }
        html, body { margin: 0; padding: 0; }
        body {
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Helvetica Neue", Arial, sans-serif;
            color: #000;
            font-size: 10pt;
            line-height: 1.25;
        }
        .banner {
            background: #ffd21e;
            border: 4px solid #000;
            padding: 10px 12px 12px;
            text-align: center;
        }
        .banner .top { font-size: 34pt; font-weight: 900; line-height: 1; letter-spacing: 1px; }
        .banner .bottom { font-size: 24pt; font-weight: 900; line-height: 1.05; margin-top: 6px; }
        .area-label { margin-top: 14px; font-size: 8.5pt; font-weight: 700; text-transform: uppercase; letter-spacing: 0.12em; }
        .area { font-size: 22pt; font-weight: 900; line-height: 1.1; overflow-wrap: anywhere; }
        .clear { margin-top: 12px; border-top: 2px solid #000; padding-top: 8px; }
        .clear .label { font-size: 12pt; font-weight: 700; }
        .clear .when { font-size: 26pt; font-weight: 900; line-height: 1.05; overflow-wrap: anywhere; }
        .estimated { font-size: 9pt; font-style: italic; margin-top: 2px; }
        .meta { margin-top: 12px; font-size: 10pt; }
        .meta .row { margin-top: 2px; }
        .meta .strong { font-weight: 700; }
        .course { margin-top: 12px; font-size: 9.5pt; }
        .course div { margin-top: 1px; }
        table.products { width: 100%; border-collapse: collapse; margin-top: 12px; table-layout: fixed; }
        table.products th {
            font-size: 7.5pt;
            text-transform: uppercase;
            letter-spacing: 0.08em;
            text-align: left;
            border: 1px solid #000;
            background: #eee;
            padding: 4px 6px;
        }
        table.products td {
            border: 1px solid #000;
            padding: 3px 6px;
            font-size: 9pt;
            vertical-align: top;
            overflow-wrap: anywhere;
        }
        table.products th:nth-child(1), table.products td:nth-child(1) { width: 52%; }
        table.products th:nth-child(2), table.products td:nth-child(2) { width: 30%; }
        table.products th:nth-child(3), table.products td:nth-child(3) { width: 18%; }
        .applied { margin-top: 12px; font-size: 10pt; }
        .applied .blank-line {
            display: inline-block;
            min-width: 3in;
            border-bottom: 1px solid #000;
            height: 1em;
        }
        .footer {
            margin-top: 14px;
            border-top: 1px solid #000;
            padding-top: 5px;
            font-size: 7.5pt;
            color: #333;
        }
        @media print {
            body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        }
    </style>
</head>
<body>
    <div class="banner">
        <div class="top">RESTRICTED ENTRY</div>
        <div class="bottom">DO NOT ENTER</div>
    </div>

    <div class="area-label">Area applied</div>
    <div class="area">${escapeHtml(area)}</div>

    <div class="clear">
        <div class="label">Do not enter until</div>
        <div class="when">${escapeHtml(input.clearLabel)}</div>
        ${estimatedNote}
    </div>

    <div class="meta">
        <div class="row"><span class="strong">Sprayed</span> ${escapeHtml(input.sprayedLabel)}</div>
        <div class="row"><span class="strong">Restricted-entry interval: ${escapeHtml(input.hours)} hours</span></div>
    </div>

    ${
        courseName
            ? `<div class="course"><div>${escapeHtml(courseName)}</div>${
                  courseLocation ? `<div>${escapeHtml(courseLocation)}</div>` : ''
              }</div>`
            : courseLocation
              ? `<div class="course"><div>${escapeHtml(courseLocation)}</div></div>`
              : ''
    }

    <table class="products">
        <thead>
        <tr><th>Product</th><th>EPA Reg #</th><th>REI</th></tr>
        </thead>
        <tbody>
            ${productRows}
        </tbody>
    </table>

    <div class="applied">
        <span class="strong">Applied by:</span>
        ${
            appliedBy
                ? `<span class="name">${escapeHtml(appliedBy)}</span>`
                : '<span class="blank-line">&nbsp;</span>'
        }
    </div>

    <div class="footer">
        Courtesy notice printed from TurfSheet. This is not a WPS posting.<br>
        Printed ${escapeHtml(input.printedLabel)}
    </div>
    <script>window.onload = function() { window.print(); }</script>
</body>
</html>`;
}
