ALTER TABLE stories ADD COLUMN taken_down INTEGER NOT NULL DEFAULT 0;
CREATE TABLE reports (
  id TEXT PRIMARY KEY,
  story_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  details TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('open','removed','dismissed','restored')),
  at INTEGER NOT NULL
);
CREATE INDEX reports_story ON reports(story_id);
CREATE TABLE alerts (kind TEXT PRIMARY KEY, at INTEGER NOT NULL);
