CREATE TABLE premium_passes (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('awaiting_payment','active')),
  price_cents INTEGER NOT NULL,
  flw_tx_id TEXT,
  ends_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX premium_passes_user ON premium_passes(user_id);
CREATE TABLE ai_checks (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  story_id TEXT NOT NULL,
  title TEXT NOT NULL,
  kind TEXT NOT NULL,
  scope TEXT NOT NULL CHECK (scope IN ('short','full')),
  pass_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('running','done','failed')),
  result TEXT NOT NULL DEFAULT '',
  at INTEGER NOT NULL
);
CREATE INDEX ai_checks_user ON ai_checks(user_id);
CREATE INDEX ai_checks_at ON ai_checks(at);
