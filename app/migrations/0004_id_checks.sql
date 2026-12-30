-- The result of each buyer's ID check. Photos and ID numbers stay with the ID service.
CREATE TABLE id_checks (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL,
  name_on_id TEXT NOT NULL DEFAULT '',
  attempts INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL
);
