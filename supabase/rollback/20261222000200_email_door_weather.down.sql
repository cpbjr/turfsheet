-- Rollback for card 2c: the email door on the demo Tom plus close-out weather.

ALTER TABLE turfsheet.spray_plans DROP COLUMN weather_at_spray;
DROP TABLE turfsheet.email_intake;

SELECT 'card 2c migration objects removed' AS note;
