CREATE TABLE verification_applications_new (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('Patient','Doctor','Nurse','Caregiver')),
  status TEXT NOT NULL CHECK(status IN ('Submitted','Needs information','Approved','Rejected','Suspended')),
  revision INTEGER NOT NULL DEFAULT 1,
  details TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  valid_until TEXT NOT NULL DEFAULT '',
  submitted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(user_id,kind)
);

INSERT INTO verification_applications_new
  SELECT id, user_id, kind, status, revision, details, reason, valid_until, submitted_at, updated_at
  FROM verification_applications;

CREATE TABLE verification_submission_documents_new (
 application_id TEXT NOT NULL REFERENCES verification_applications_new(id),
 submission_revision INTEGER NOT NULL,
 document_id TEXT NOT NULL REFERENCES verification_documents(id),
 PRIMARY KEY(application_id,submission_revision,document_id)
);
CREATE TABLE verification_events_new (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 application_id TEXT NOT NULL REFERENCES verification_applications_new(id),
 revision INTEGER NOT NULL,
 actor_id TEXT NOT NULL,
 action TEXT NOT NULL,
 reason TEXT NOT NULL,
 identity_reference TEXT NOT NULL DEFAULT '',
 registration_reference TEXT NOT NULL DEFAULT '',
 details TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(application_id,revision)
);

INSERT INTO verification_submission_documents_new SELECT * FROM verification_submission_documents;
INSERT INTO verification_events_new SELECT * FROM verification_events;
INSERT INTO sqlite_sequence(name, seq)
  SELECT 'verification_events_new', seq FROM sqlite_sequence
  WHERE name = 'verification_events'
    AND NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'verification_events_new');
UPDATE sqlite_sequence
  SET seq = MAX(seq, COALESCE((SELECT seq FROM sqlite_sequence WHERE name = 'verification_events'), 0))
  WHERE name = 'verification_events_new';

DROP TABLE verification_submission_documents;
DROP TABLE verification_events;
DROP TABLE verification_applications;
ALTER TABLE verification_applications_new RENAME TO verification_applications;
CREATE INDEX verification_review_queue ON verification_applications(status,updated_at,id);

ALTER TABLE verification_submission_documents_new RENAME TO verification_submission_documents;
ALTER TABLE verification_events_new RENAME TO verification_events;

CREATE TABLE IF NOT EXISTS family_invites (
  id TEXT PRIMARY KEY,
  patient_user_id TEXT NOT NULL,
  space_id TEXT NOT NULL REFERENCES care_spaces(id),
  invite_code TEXT NOT NULL UNIQUE,
  family_email TEXT NOT NULL DEFAULT '',
  family_user_id TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK(status IN ('Pending','Accepted','Revoked','Expired')),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS family_invites_patient ON family_invites(patient_user_id, status);
CREATE INDEX IF NOT EXISTS family_invites_family ON family_invites(family_user_id, status);

ALTER TABLE memberships ADD COLUMN family_invite_id TEXT REFERENCES family_invites(id);
