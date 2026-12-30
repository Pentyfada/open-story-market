-- More deal stages. SQLite cannot change a CHECK rule, so the table is rebuilt.
CREATE TABLE deals_new (
  id TEXT PRIMARY KEY,
  story_id TEXT NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
  writer_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  buyer_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message TEXT NOT NULL DEFAULT '',
  writer_name TEXT NOT NULL DEFAULT '',
  stage TEXT NOT NULL CHECK (stage IN ('requested','accepted','reviewing','meeting','terms','offer','agreed','declined','closed')),
  closed_by TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  writer_ok INTEGER NOT NULL DEFAULT 0,
  buyer_ok INTEGER NOT NULL DEFAULT 0,
  reminders INTEGER NOT NULL DEFAULT 0,
  reminded_at INTEGER NOT NULL DEFAULT 0,
  UNIQUE (story_id, buyer_id)
);
INSERT INTO deals_new (id, story_id, writer_id, buyer_id, message, writer_name, stage, closed_by, created_at, updated_at)
  SELECT id, story_id, writer_id, buyer_id, message, writer_name, stage, closed_by, created_at, updated_at FROM deals;
DROP TABLE deals;
ALTER TABLE deals_new RENAME TO deals;
CREATE TABLE messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  deal_id TEXT NOT NULL REFERENCES deals(id) ON DELETE CASCADE,
  sender_id TEXT NOT NULL,
  body TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX messages_by_deal ON messages (deal_id, id);
