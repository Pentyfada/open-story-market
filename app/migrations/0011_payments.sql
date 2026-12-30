ALTER TABLE orders ADD COLUMN flw_tx_id TEXT;
ALTER TABLE orders ADD COLUMN paid_out_at INTEGER;
ALTER TABLE orders ADD COLUMN payout_ref TEXT;
-- One row for each payment sent back, so the same payment is never refunded twice.
CREATE TABLE refunds (
  tx_id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('sending','sent','failed','done')),
  at INTEGER NOT NULL
);
-- Where to pay a reader. Encrypted with PAYOUT_KEY.
CREATE TABLE payout_accounts (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  sealed TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
