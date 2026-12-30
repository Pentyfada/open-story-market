ALTER TABLE stories ADD COLUMN contest_entered_at INTEGER;
ALTER TABLE stories ADD COLUMN contest_removed INTEGER NOT NULL DEFAULT 0;
CREATE TABLE votes (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  story_id TEXT NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
  month TEXT NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (user_id, story_id, month)
);
CREATE INDEX votes_by_month ON votes (month, story_id);
CREATE TABLE follows (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  story_id TEXT NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
  at INTEGER NOT NULL,
  PRIMARY KEY (user_id, story_id)
);
-- One row a month, fixed once the month has ended. An empty story_id means nobody won.
CREATE TABLE winners (month TEXT PRIMARY KEY, story_id TEXT NOT NULL, votes INTEGER NOT NULL);
CREATE TABLE story_updates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  story_id TEXT NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  at INTEGER NOT NULL
);
-- Update emails waiting to go out with the daily run.
CREATE TABLE outbox (
  update_id INTEGER NOT NULL REFERENCES story_updates(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  PRIMARY KEY (update_id, user_id)
);
-- Counts only: who searched is never stored.
CREATE TABLE search_counts (day TEXT NOT NULL, genre TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (day, genre));
