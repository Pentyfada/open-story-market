ALTER TABLE gigs ADD COLUMN problem TEXT NOT NULL DEFAULT '';
ALTER TABLE gigs ADD COLUMN rating INTEGER;
CREATE TABLE gig_stages (
  id TEXT PRIMARY KEY,
  gig_id TEXT NOT NULL,
  n INTEGER NOT NULL,
  name TEXT NOT NULL,
  price_cents INTEGER NOT NULL,
  writer_cents INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('awaiting_payment','funded','submitted','approved','refunded')),
  file_key TEXT,
  file_name TEXT,
  note TEXT NOT NULL DEFAULT '',
  flw_tx_id TEXT,
  paid_at INTEGER,
  approved_at INTEGER,
  paid_out_at INTEGER,
  payout_ref TEXT,
  UNIQUE (gig_id, n)
);
