-- Only server-created live sessions may settle automatically. Never store
-- the bearer checkout URL. A consumed session stays consumed after refunds.
CREATE TABLE live_checkout_sessions (
  session_id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id),
  product_id TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
) WITHOUT ROWID;

CREATE TABLE live_checkout_claims (
  session_id TEXT PRIMARY KEY NOT NULL REFERENCES live_checkout_sessions(session_id),
  payment_id TEXT NOT NULL UNIQUE REFERENCES payments(id)
) WITHOUT ROWID;
