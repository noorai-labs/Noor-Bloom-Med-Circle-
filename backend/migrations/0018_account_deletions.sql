-- One row per deleted account. It blocks the id and lets an unfinished deletion be retried.
CREATE TABLE IF NOT EXISTS account_deletions (
  user_id TEXT PRIMARY KEY,
  requested_ms INTEGER NOT NULL,
  attempted_ms INTEGER NOT NULL,
  completed_ms INTEGER
);
CREATE INDEX IF NOT EXISTS voice_reservations_session ON voice_reservations(session_id);
CREATE INDEX IF NOT EXISTS voice_tickets_session ON voice_tickets(session_id);
