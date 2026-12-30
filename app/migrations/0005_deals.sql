CREATE TABLE deals (
  id TEXT PRIMARY KEY,
  story_id TEXT NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
  writer_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  buyer_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message TEXT NOT NULL DEFAULT '',
  writer_name TEXT NOT NULL DEFAULT '',
  stage TEXT NOT NULL CHECK (stage IN ('requested','accepted','reviewing','declined','closed')),
  closed_by TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (story_id, buyer_id)
);
-- Records kept as evidence. They are not removed when a story is deleted.
CREATE TABLE nda_signatures (
  deal_id TEXT PRIMARY KEY,
  story_id TEXT NOT NULL,
  writer_id TEXT NOT NULL,
  buyer_id TEXT NOT NULL,
  signed_name TEXT NOT NULL,
  version TEXT NOT NULL,
  agreement TEXT NOT NULL,
  signed_at INTEGER NOT NULL
);
CREATE TABLE view_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  deal_id TEXT NOT NULL,
  buyer_id TEXT NOT NULL,
  file_key TEXT NOT NULL,
  at INTEGER NOT NULL
);
