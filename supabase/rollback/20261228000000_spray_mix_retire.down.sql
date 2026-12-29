-- 20261228000000_spray_mix_retire (down)
--
-- Undoes the retire column. The trigger goes first, then the column. Nothing
-- else is touched: no mix row is changed, because retirement only ever wrote
-- this column. A retired mix reads as active again once the column is gone.
--
-- No refusal guard is needed: the column is the only thing lost.

DROP TRIGGER IF EXISTS set_spray_mix_templates_updated_at ON turfsheet.spray_mix_templates;

ALTER TABLE turfsheet.spray_mix_templates
    DROP COLUMN IF EXISTS retired_at;

NOTIFY pgrst, 'reload schema';
