-- Undo 000121. Roll the intelligence and document binaries back first, or the
-- next scan's NULL is refused. The 0.0 is the old code's stand-in for no score.
UPDATE compliance_findings SET confidence = 0 WHERE confidence IS NULL;
ALTER TABLE compliance_findings ALTER COLUMN confidence SET NOT NULL;
