-- Orders do not cascade: they are payment records and outlive a deleted story.
CREATE TABLE orders (
  id TEXT PRIMARY KEY,
  writer_id TEXT NOT NULL,
  reader_id TEXT NOT NULL,
  story_id TEXT NOT NULL,
  title TEXT NOT NULL,
  format TEXT NOT NULL,
  genre TEXT NOT NULL,
  logline TEXT NOT NULL,
  synopsis TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('quick','short','full')),
  pages INTEGER NOT NULL,
  price_cents INTEGER NOT NULL,
  reader_cents INTEGER NOT NULL,
  script_key TEXT,
  status TEXT NOT NULL CHECK (status IN ('awaiting_payment','paid','conflict','accepted','submitted','delivered','declined','cancelled')),
  conflicts TEXT NOT NULL DEFAULT '',
  report TEXT,
  staff_note TEXT NOT NULL DEFAULT '',
  rating INTEGER,
  rating_comment TEXT NOT NULL DEFAULT '',
  complaint TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  paid_at INTEGER,
  due_at INTEGER,
  first_read_at INTEGER,
  delivered_at INTEGER
);
CREATE INDEX orders_writer ON orders(writer_id);
CREATE INDEX orders_reader ON orders(reader_id);
