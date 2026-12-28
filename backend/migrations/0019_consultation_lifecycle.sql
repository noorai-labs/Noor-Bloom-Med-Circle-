-- Times are milliseconds. They survive leaving and rejoining, and reset when the visit gets a new time.
ALTER TABLE consultation_calls ADD COLUMN started_at INTEGER;
ALTER TABLE consultation_calls ADD COLUMN ended_at INTEGER;
ALTER TABLE consultation_calls ADD COLUMN ended_by TEXT;
ALTER TABLE consultation_calls ADD COLUMN patient_joined_at INTEGER;
ALTER TABLE consultation_calls ADD COLUMN doctor_joined_at INTEGER;
-- Who LiveKit last reported in the room, and when it was last asked.
ALTER TABLE consultation_calls ADD COLUMN patient_present INTEGER NOT NULL DEFAULT 0;
ALTER TABLE consultation_calls ADD COLUMN doctor_present INTEGER NOT NULL DEFAULT 0;
ALTER TABLE consultation_calls ADD COLUMN presence_at INTEGER NOT NULL DEFAULT 0;
