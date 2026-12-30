CREATE TABLE readers (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  experience TEXT NOT NULL,
  genres TEXT NOT NULL,
  languages TEXT NOT NULL,
  sample_one TEXT NOT NULL,
  sample_two TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('applied','test','submitted','offered','active','declined','suspended')),
  decision_note TEXT NOT NULL DEFAULT '',
  test_report TEXT,
  test_sent_at INTEGER,
  test_done_at INTEGER,
  scores TEXT,
  updated_at INTEGER NOT NULL
);
-- Signed agreements are kept as evidence, even if the profile is removed.
CREATE TABLE reader_agreements (
  user_id TEXT NOT NULL,
  version TEXT NOT NULL,
  signed_name TEXT NOT NULL,
  agreement TEXT NOT NULL,
  signed_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, version)
);
