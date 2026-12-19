-- Demo product library: 24 real label facts, loaded from the CSV beside
-- this file. The CSV was copied from the read-only staging export
-- (chemical_products_label_facts.csv, label facts only: no ids, no notes,
-- no timestamps). One cell was edited: the Vigil warnings text named the
-- live course, and now reads "confirm jug for this course's turf uses."
-- Nothing else in the library names a real course or a real person.
--
-- Ids come from the table's sequence, so a fresh build numbers the rows
-- 1 to 24 in the CSV's order. Later files look products up by name, never
-- by id.

\copy turfsheet.chemical_products (name, type, manufacturer, epa_registration, active_ingredient, concentration_pct, analysis, rei_hours, default_rate, rate_unit, carrier_volume_gal, signal_word, warnings, max_wind_mph, min_temp_f, max_temp_f, rain_delay_hours, is_active) FROM '/seed/chemical_products.csv' CSV HEADER

SELECT count(*) AS chemical_products_loaded FROM turfsheet.chemical_products;
