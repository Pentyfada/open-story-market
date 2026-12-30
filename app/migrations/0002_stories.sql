CREATE TABLE stories (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  format TEXT NOT NULL,
  genre TEXT NOT NULL,
  language TEXT NOT NULL DEFAULT '',
  country TEXT NOT NULL DEFAULT '',
  logline TEXT NOT NULL DEFAULT '',
  logline_public INTEGER NOT NULL DEFAULT 0,
  synopsis TEXT NOT NULL DEFAULT '',
  budget TEXT NOT NULL DEFAULT '',
  team TEXT NOT NULL DEFAULT '',
  teaser_provider TEXT CHECK (teaser_provider IN ('youtube','vimeo')),
  teaser_id TEXT,
  script_key TEXT,
  script_name TEXT,
  rights_confirmed_at INTEGER,
  published_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX stories_owner ON stories(owner_id);
CREATE INDEX stories_published ON stories(published_at);
-- Filled by the checks built in stage 3. Until then nobody is a verified buyer.
CREATE TABLE buyer_verifications (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  verified_at INTEGER NOT NULL
);
