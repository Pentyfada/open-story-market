CREATE TABLE gig_profiles (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  bio TEXT NOT NULL,
  formats TEXT NOT NULL,
  genres TEXT NOT NULL,
  languages TEXT NOT NULL,
  min_budget_cents INTEGER NOT NULL,
  min_days INTEGER NOT NULL,
  available INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE gigs (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL,
  writer_id TEXT,
  format TEXT NOT NULL,
  genre TEXT NOT NULL,
  language TEXT NOT NULL,
  pitch TEXT NOT NULL,
  details TEXT NOT NULL,
  budget_cents INTEGER NOT NULL,
  deadline INTEGER NOT NULL,
  fee_cents INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('awaiting_fee','matching','invited','accepted','active','no_match','cancelled')),
  flw_tx_id TEXT,
  paid_at INTEGER,
  fee_review INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX gigs_client ON gigs(client_id);
CREATE INDEX gigs_writer ON gigs(writer_id);
CREATE TABLE gig_declines (gig_id TEXT NOT NULL, writer_id TEXT NOT NULL, PRIMARY KEY (gig_id, writer_id));
-- Signed agreements are kept as evidence.
CREATE TABLE gig_signatures (
  gig_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  signed_name TEXT NOT NULL,
  version TEXT NOT NULL,
  agreement TEXT NOT NULL,
  signed_at INTEGER NOT NULL,
  PRIMARY KEY (gig_id, user_id)
);
