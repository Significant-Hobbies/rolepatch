-- Keep only provider ID and totals needed to check a signed full refund.
CREATE TABLE pack_reviews (
  payment_id TEXT PRIMARY KEY NOT NULL,
  first_seen INTEGER NOT NULL DEFAULT (unixepoch()),
  amount_minor INTEGER,
  currency TEXT,
  refunded_at INTEGER
) WITHOUT ROWID;

CREATE INDEX open_pack_reviews ON pack_reviews(first_seen, payment_id) WHERE refunded_at IS NULL;

-- A delayed session registration can allow a subsequent delivery to settle.
CREATE VIEW pending_pack_reviews AS
SELECT r.payment_id, r.first_seen
FROM pack_reviews r
WHERE r.refunded_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.id = r.payment_id);

-- Serialize against a concurrent refund even after the claim lookup.
CREATE TRIGGER prevent_refunded_pack_credit BEFORE INSERT ON payments
WHEN EXISTS (SELECT 1 FROM pack_reviews WHERE payment_id = NEW.id AND refunded_at IS NOT NULL)
BEGIN
  SELECT RAISE(ABORT, 'Pack payment already refunded');
END;
