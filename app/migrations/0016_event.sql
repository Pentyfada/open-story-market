CREATE TABLE event_entries (
  n INTEGER PRIMARY KEY AUTOINCREMENT,
  writer_id TEXT NOT NULL,
  story_id TEXT NOT NULL,
  title TEXT NOT NULL,
  format TEXT NOT NULL,
  genre TEXT NOT NULL,
  logline TEXT NOT NULL,
  synopsis TEXT NOT NULL,
  script_key TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('submitted','selected','withdrawn')) DEFAULT 'submitted',
  award TEXT NOT NULL DEFAULT '',
  pitch_at INTEGER,
  at INTEGER NOT NULL
);
CREATE INDEX event_entries_writer ON event_entries(writer_id);
CREATE TABLE judges (user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, agreed_at INTEGER);
CREATE TABLE scores (
  entry_n INTEGER NOT NULL,
  judge_id TEXT NOT NULL,
  score INTEGER NOT NULL CHECK (score BETWEEN 1 AND 10),
  note TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (entry_n, judge_id)
);
CREATE TABLE event_passes (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('attendee','buyer','invited')),
  status TEXT NOT NULL CHECK (status IN ('awaiting_payment','active')),
  price_cents INTEGER NOT NULL,
  flw_tx_id TEXT,
  at INTEGER NOT NULL
);
CREATE INDEX event_passes_user ON event_passes(user_id);
CREATE TABLE event_state (key TEXT PRIMARY KEY, at INTEGER NOT NULL);
CREATE TABLE event_rooms (entry_n INTEGER PRIMARY KEY, meeting_id TEXT NOT NULL);
CREATE TABLE event_room_people (entry_n INTEGER NOT NULL, user_id TEXT NOT NULL, participant_id TEXT NOT NULL, PRIMARY KEY (entry_n, user_id));
