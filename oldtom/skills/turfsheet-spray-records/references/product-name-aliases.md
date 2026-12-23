# Banbury product name aliases (speech / notebook → catalog)

Resolve before insert. Prefer `GET chemical_products` and match case-insensitively; only add a library row when no near-name exists.

| Spoken / written | Catalog `name` | type | Typical id | EPA / notes |
|------------------|----------------|------|------------|-------------|
| citrine, cutrine, cutrine plus, cutrine granular | Cutrine Plus Granular | ALGAECIDE | 1 | 67690-94 SePRO (bag 2026-09-19; was 8959-11 Applied Biochemists); copper ethanolamine; `method=granular` |
| Secor+, secor plus, secor g | SeClear G | ALGAECIDE | 25 | 67690-72; SePRO; copper sulfate pentahydrate; `method=granular` |
| 2,4-D, 24d, 2 4 d amine | 2,4-D Amine or 2,4-D Amine 4 | HERBICIDE | 2 / 12 | Prefer existing; do not create a third 2,4-D |
| sticker, sticker surfactant | Sticker | SURFACTANT | 17 | Brand/EPA often TBD |
| tribune | Tribune | HERBICIDE | 16 | Diquat burn-down |
| glyphosate, roundup (generic) | Glyphosate | HERBICIDE | 15 | Brand/EPA from jug when available |
| 007, spray-007, surfpack | Spray-007 (SurfPack) | SURFACTANT | 10 | |
| DURAPHITE, Duraphite, Durashite (misread), DURA?ITE (half-legible) | DuraPhite 12 | FERTILIZER | 20 | Simplot K+Mn phosphite 0-0-12; was mislogged as DuraShield 2026-08-04. `ilike.*dura*` plus the row's own `notes` resolves it — do not re-ask the user for a word the library already documents |
| KNO3, KNO₃, potassium nitrate | Multi-K GG | FERTILIZER | 6 | Haifa 13-0-46 |
| urea, prilled urea | 46-0-0 Prilled Nitrogen | FERTILIZER | 7 | |
| Rapture | Rapture | OTHER | 21 | Brand/type TBD from bag |
| Rely III, Rely 3 | Rely III | SURFACTANT | 22 | Simplot soil surfactant, not a herbicide; no EPA number on its label |
| Vigil, VIGIL | Vigil | FUNGICIDE | 23 | Innvictis propiconazole EC; EPA 89168-14-89391; REI 12h |
| FeSO4, FeSO₄, ferrous sulfate, iron sulfate | Extreme Green 20 (preferred when bag is Colorpak) or Ferrous Sulfate | IRON_SUPPLEMENT | 5 / 24 | Banbury Colorpak bag = Extreme Green 20; id 24 generic fallback |
| mini eagle, mini eagle perfection, perfection mini eagle | Perfection Mini Eagle 25-0-15 | FERTILIZER | 18 | 25-0-15 mini prill; EPA usually null; catalog default 2.0 lbs/1000sqft |
| tebuconazole, tebu 3.6F, quali-pro tebuconazole | Quali-Pro Tebuconazole 3.6F | FUNGICIDE | 26 | EPA 66222-117; 38.7% tebuconazole; flowable F; specimen REI 12h; upgrade a generic Tebuconazole row instead of duplicating |

## Granular verbal log checklist
1. Resolve alias → catalog row; load EPA, AI, manufacturer, warnings, default_rate.
2. `application_date` = America/Boise today unless user stated another day.
3. `total_amount_used` = spoken total with unit (`17 lbs`).
4. `area_applied` = normalized feature label (`Pond 10`, not “along pond 10”). **PPG → Practice Putting Green** (never store the acronym).
5. `method` = `granular` for dry product.
6. `application_rate` / `rate_unit` = catalog defaults only if user gave no job rate; note “catalog label rate, not measured acres” in reply/notes.
7. Operator only if clearly the applicator (Christopher → staff id 11). Copy `applicator_license` from staff. Supervisor is always Darryl.
8. Weather from Open-Meteo Banbury as strings; pond toss equipment `By Hand` unless stated. Lot null unless the bag literally shows a lot.
9. Reply with name resolution + UUID + still-blank list.

## Session anchors
- 2026-07-28: Cutrine Plus Granular 7.5 lbs, Pond 8 East, granular, operator 11
- 2026-07-29: “citrine” 17 lbs → Cutrine Plus Granular, Pond 10, UUID `94742352-4ace-474e-8523-a749ce2bbd2a`
- 2026-09-02: Mini Eagle Perfection 9.5 lbs → id 18, Practice Putting Green, Lesco 80# SS walk-behind, header `a7336f9a-624a-4301-8ca9-f2e7309ac929`
