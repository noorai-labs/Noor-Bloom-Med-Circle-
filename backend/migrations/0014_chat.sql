CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  space_id TEXT NOT NULL REFERENCES care_spaces(id),
  request_id TEXT NOT NULL,
  language TEXT NOT NULL,
  consent_version TEXT,
  next_seq INTEGER NOT NULL DEFAULT 1 CHECK(next_seq >= 1),
  reply_request_id TEXT,
  reply_attempt TEXT,
  reply_expires_ms INTEGER NOT NULL DEFAULT 0,
  created_ms INTEGER NOT NULL,
  last_active_ms INTEGER NOT NULL,
  expires_ms INTEGER NOT NULL,
  UNIQUE (user_id, space_id, request_id)
);
CREATE INDEX IF NOT EXISTS conversations_recent
  ON conversations(user_id, space_id, last_active_ms);
CREATE INDEX IF NOT EXISTS conversations_expiry
  ON conversations(expires_ms);

CREATE TABLE IF NOT EXISTS conversation_messages (
  conversation_id TEXT NOT NULL REFERENCES conversations(id),
  seq INTEGER NOT NULL CHECK(seq >= 1),
  request_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('user','assistant')),
  channel TEXT NOT NULL CHECK(channel IN ('chat','voice')),
  text TEXT NOT NULL,
  interrupted INTEGER NOT NULL DEFAULT 0 CHECK(interrupted IN (0,1)),
  actions TEXT NOT NULL DEFAULT '[]',
  created_ms INTEGER NOT NULL,
  PRIMARY KEY (conversation_id, seq),
  UNIQUE (conversation_id, request_id, role)
);

CREATE TABLE IF NOT EXISTS chat_usage (
  id INTEGER PRIMARY KEY,
  request_id TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  input_tokens INTEGER NOT NULL CHECK(input_tokens >= 0),
  output_tokens INTEGER NOT NULL CHECK(output_tokens >= 0),
  outcome TEXT NOT NULL,
  created_ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS chat_usage_created
  ON chat_usage(created_ms, provider, model);

ALTER TABLE voice_sessions ADD COLUMN conversation_id TEXT;
ALTER TABLE voice_sessions ADD COLUMN save_text INTEGER NOT NULL DEFAULT 0 CHECK(save_text IN (0,1));
ALTER TABLE voice_sessions ADD COLUMN text_consent_version TEXT;
CREATE INDEX IF NOT EXISTS voice_sessions_conversation
  ON voice_sessions(conversation_id) WHERE conversation_id IS NOT NULL;
