-- No checkout URL, buyer metadata or webhook body. Review the provider payment
-- before setting reviewed_at. A retry must never reopen a resolved review.
CREATE TABLE pack_reviews (
  payment_id TEXT PRIMARY KEY NOT NULL,
  first_seen INTEGER NOT NULL DEFAULT (unixepoch()),
  reviewed_at INTEGER
) WITHOUT ROWID;

CREATE INDEX open_pack_reviews ON pack_reviews(first_seen, payment_id) WHERE reviewed_at IS NULL;

-- A delayed session registration can allow a subsequent delivery to settle.
CREATE VIEW pending_pack_reviews AS
SELECT r.payment_id, r.first_seen
FROM pack_reviews r
WHERE r.reviewed_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.id = r.payment_id);
