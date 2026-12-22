-- Demo product library: 24 label facts, loaded from the CSV beside this
-- file. The CSV was copied from the read-only staging export
-- (chemical_products_label_facts.csv, label facts only: no ids, no notes,
-- no timestamps). One cell was edited: the Vigil warnings text named the
-- live course, and now reads "confirm jug for this course's turf uses."
-- Nothing else in the library names a real course or a real person.
--
-- EPA registration numbers in this library are INVENTED. The export carried
-- real numbers, and three of them belonged to other products: 81927-23 is
-- Alligare Imazapyr 2 SL and 100-937 is Primo MAXX. Christopher ruled
-- 2026-12-22 that a demonstration does not need real registrations, so the
-- eight rows that carried a number now carry 99999-01 to 99999-08. A demo
-- record prints them in element (f) and nothing here is a claim about a real
-- product. Never copy them into the live library.
--
-- The REI column is not trustworthy as it stands. Twenty of these twenty-four
-- rows carried rei_hours 0, and this app prints a 0 as "no restricted-entry
-- interval for this mix" on a legal record. Either the export dropped the
-- column or those rows were never filled. Only Chlorothalonil 720 SFT has been
-- checked against its own label so far (53883-310, 03/06/2024, 12 hours). Do
-- not copy an REI across from a sister product: 2,4-D was set to 48 hours on
-- that habit and Christopher corrected it, because 2,4-D is not a 48 hour REI.
-- Sourcing is running. See 2026-12-21-brief-chemical-label-values.md in the
-- vault project folder.
--
-- Ids come from the table's sequence, so a fresh build numbers the rows
-- 1 to 24 in the CSV's order. Later files look products up by name, never
-- by id.

\copy turfsheet.chemical_products (name, type, manufacturer, epa_registration, active_ingredient, concentration_pct, analysis, rei_hours, default_rate, rate_unit, carrier_volume_gal, signal_word, warnings, max_wind_mph, min_temp_f, max_temp_f, rain_delay_hours, is_active) FROM '/seed/chemical_products.csv' CSV HEADER

SELECT count(*) AS chemical_products_loaded FROM turfsheet.chemical_products;
