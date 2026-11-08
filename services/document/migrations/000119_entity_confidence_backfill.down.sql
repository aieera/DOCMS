-- Nothing to undo here: which rows held the constant is not recorded, and
-- 000115's down migration puts 0.9 back on every NULL before it restores
-- NOT NULL.
SELECT 1;
