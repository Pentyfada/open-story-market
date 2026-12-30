CREATE TABLE call_rooms (
  deal_id TEXT PRIMARY KEY REFERENCES deals(id) ON DELETE CASCADE,
  meeting_id TEXT NOT NULL
);
CREATE TABLE call_participants (
  deal_id TEXT NOT NULL REFERENCES deals(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  participant_id TEXT NOT NULL,
  PRIMARY KEY (deal_id, user_id)
);
CREATE TABLE bookings (
  deal_id TEXT PRIMARY KEY REFERENCES deals(id) ON DELETE CASCADE,
  at INTEGER NOT NULL,
  proposed_by TEXT NOT NULL,
  confirmed INTEGER NOT NULL DEFAULT 0,
  reminded INTEGER NOT NULL DEFAULT 0
);
