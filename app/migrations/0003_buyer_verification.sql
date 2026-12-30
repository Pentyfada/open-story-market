CREATE TABLE buyer_applications (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL,
  company TEXT NOT NULL DEFAULT '',
  country TEXT NOT NULL,
  work_email TEXT NOT NULL DEFAULT '',
  work_email_token_hash TEXT,
  work_email_token_expires INTEGER,
  work_email_confirmed_at INTEGER,
  mails_sent INTEGER NOT NULL DEFAULT 0,
  mails_since INTEGER NOT NULL DEFAULT 0,
  registration_number TEXT NOT NULL DEFAULT '',
  proof_type TEXT NOT NULL DEFAULT '',
  proof_details TEXT NOT NULL DEFAULT '',
  project_plan TEXT NOT NULL DEFAULT '',
  reference_name TEXT NOT NULL DEFAULT '',
  reference_contact TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('draft','pending','approved','declined')),
  decision_note TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL
);
CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id TEXT NOT NULL,
  action TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  at INTEGER NOT NULL
);
CREATE TABLE admin_mfa (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  secret_enc TEXT NOT NULL,
  confirmed_at INTEGER,
  last_step INTEGER NOT NULL DEFAULT 0,
  tries INTEGER NOT NULL DEFAULT 0,
  tries_since INTEGER NOT NULL DEFAULT 0
);
ALTER TABLE sessions ADD COLUMN mfa_at INTEGER;
