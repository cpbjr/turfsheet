-- Rollback for card 2d: the D6 Tom/email photo intake door.

DROP FUNCTION turfsheet.receive_license_photo(integer, integer, text, text);

SELECT 'card 2d photo intake function removed' AS note;
