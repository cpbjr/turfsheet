# Pesticide log — Print + Download PDF

UI lives on TurfSheet **Application Log** tab (`/pesticide`).

## Buttons (header, applications tab only)
- **Print Log** — `window.open` + write full HTML + `window.print()` (landscape letter). Pop-ups must be allowed.
- **Download PDF** — client-side real PDF via `jspdf` + `jspdf-autotable` (no popup).

Both use the **current filtered** set (search + From/To dates). Same empty/loading/error guards and status banner messages.

## Shared source of truth
| Piece | Path |
|-------|------|
| Export helpers | `turfsheet-app/src/lib/pesticideLogExport.ts` |
| Page wiring | `turfsheet-app/src/pages/PesticidePage.tsx` |
| Legacy print-only React view | `ApplicationPrintView.tsx` (narrower columns; print path uses the HTML builder, not this component) |

Do **not** re-list the 24 compliance columns in the page. Extend `PESTICIDE_LOG_COLUMNS` + `applicationToLogRow()` so Print HTML and PDF stay aligned.

## Columns (compliance landscape)
Date, Time, Product, EPA Reg #, Active Ingr., Manufacturer, EPA Lot #, Rate, Total Used, Amt/Tank, Area, Size, Target, Method, Equipment, Applicator, License #, Rec. By, WPS, REI, Temp, Wind, Wind Dir, Conditions.

## PDF details
- Orientation: landscape letter (`jsPDF` pt).
- Filename helpers: `buildPesticideLogFilename(dateFrom?, dateTo?)`
  - no filters → `Banbury-Pesticide-Log_YYYY-MM-DD.pdf`
  - both dates → `Banbury-Pesticide-Log_{from}_to_{to}.pdf`
- Footer + signature lines drawn in `didDrawPage`.
- Idaho compliance blurb in subtitle (Title 22 / IDAPA) — keep when editing layout.

## Deps
```json
"jspdf": "^4.x",
"jspdf-autotable": "^5.x"
```
Import pattern used in app:
```ts
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
```

## Pitfalls
1. **Print “0 rows”** is still about in-memory filters/load — not PDF generation. Prove DB separately (`application-log-accuracy.md`).
2. Changing only Print HTML or only PDF will drift — always edit shared row mapper.
3. Bundle size: jspdf pulls html2canvas-related chunks; acceptable for compliance export. Prefer code-split later if main bundle becomes painful; do not screenshot-DOM with html2canvas for the log table if avoidable (text PDF is clearer for regulators).
4. Feature work stays on a **feature branch**; ship only when Christopher asks (`turfsheet-release`).
