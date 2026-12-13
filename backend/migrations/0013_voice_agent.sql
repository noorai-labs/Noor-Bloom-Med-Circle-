-- Bloom live voice agent control plane (prototype on D1).
-- PostgreSQL equivalent: backend/postgres/voice_agent.sql. Keep both in step.
-- All times are integer epoch milliseconds taken from database time
-- (CAST(unixepoch('subsec')*1000 AS INTEGER)). Money is integer micro-units
-- (1/1,000,000 of the currency's main unit), never floating point.

CREATE TABLE IF NOT EXISTS voice_workers (
  id TEXT PRIMARY KEY,
  state TEXT NOT NULL CHECK(state IN ('ready','draining','stopped')),
  max_calls INTEGER NOT NULL CHECK(max_calls >= 0),
  active_calls INTEGER NOT NULL DEFAULT 0 CHECK(active_calls >= 0),
  p95_first_audio_ms INTEGER,
  cpu_pct INTEGER,
  queue_pressure INTEGER,
  build TEXT NOT NULL DEFAULT '',
  last_seen_ms INTEGER NOT NULL
);

-- Versioned provider routing map. Never holds secrets.
CREATE TABLE IF NOT EXISTS voice_route_versions (
  version INTEGER PRIMARY KEY,
  config TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('active','superseded')),
  created_by TEXT NOT NULL,
  created_ms INTEGER NOT NULL,
  rollback_of INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS voice_route_one_active
  ON voice_route_versions(status) WHERE status = 'active';

-- Immutable rate cards. A price change is a new price_version.
CREATE TABLE IF NOT EXISTS voice_rate_cards (
  price_version INTEGER NOT NULL,
  provider TEXT NOT NULL,
  stage TEXT NOT NULL CHECK(stage IN ('asr','llm_input','llm_output','tts')),
  model TEXT NOT NULL,
  unit TEXT NOT NULL CHECK(unit IN ('audio_ms','token','character')),
  unit_block INTEGER NOT NULL CHECK(unit_block > 0),
  price_micros INTEGER NOT NULL CHECK(price_micros >= 0),
  minimum_units INTEGER NOT NULL DEFAULT 0 CHECK(minimum_units >= 0),
  currency TEXT NOT NULL CHECK(length(currency) = 3),
  region TEXT NOT NULL DEFAULT '',
  effective_from_ms INTEGER NOT NULL,
  PRIMARY KEY (price_version, provider, stage, model, region)
);
-- Immutability: the API only INSERTs rate cards and the primary key rejects a
-- re-published price_version. PostgreSQL also adds a trigger (voice_agent.sql).
-- No trigger here: some migration runners split statements on semicolons.

CREATE TABLE IF NOT EXISTS voice_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  auth_session_id TEXT NOT NULL,
  space_id TEXT NOT NULL,
  language TEXT NOT NULL,
  consent_version TEXT NOT NULL,
  request_id TEXT NOT NULL,
  worker_id TEXT NOT NULL,
  generation INTEGER NOT NULL CHECK(generation >= 1),
  state TEXT NOT NULL CHECK(state IN ('pending','active','released','ended','revoked')),
  lease_expires_ms INTEGER NOT NULL,
  deadline_ms INTEGER NOT NULL,
  created_ms INTEGER NOT NULL,
  route_version INTEGER NOT NULL,
  price_version INTEGER NOT NULL,
  asr_provider TEXT NOT NULL,
  llm_provider TEXT NOT NULL,
  tts_provider TEXT NOT NULL,
  checkpoint_seq INTEGER NOT NULL DEFAULT 0,
  grant_hash TEXT,
  end_reason TEXT,
  UNIQUE (user_id, request_id)
);
CREATE INDEX IF NOT EXISTS voice_sessions_live
  ON voice_sessions(state, lease_expires_ms);
CREATE INDEX IF NOT EXISTS voice_sessions_worker
  ON voice_sessions(worker_id, state);
CREATE INDEX IF NOT EXISTS voice_sessions_user
  ON voice_sessions(user_id, auth_session_id);

CREATE TABLE IF NOT EXISTS voice_tickets (
  nonce TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES voice_sessions(id),
  generation INTEGER NOT NULL,
  expires_ms INTEGER NOT NULL,
  consumed_ms INTEGER
);

CREATE TABLE IF NOT EXISTS voice_budgets (
  session_id TEXT PRIMARY KEY REFERENCES voice_sessions(id),
  currency TEXT NOT NULL CHECK(length(currency) = 3),
  cap_micros INTEGER NOT NULL CHECK(cap_micros >= 0),
  reserved_micros INTEGER NOT NULL DEFAULT 0 CHECK(reserved_micros >= 0),
  settled_micros INTEGER NOT NULL DEFAULT 0 CHECK(settled_micros >= 0)
);

CREATE TABLE IF NOT EXISTS voice_daily_spend (
  day TEXT NOT NULL,
  currency TEXT NOT NULL,
  reserved_micros INTEGER NOT NULL DEFAULT 0 CHECK(reserved_micros >= 0),
  settled_micros INTEGER NOT NULL DEFAULT 0 CHECK(settled_micros >= 0),
  PRIMARY KEY (day, currency)
);

CREATE TABLE IF NOT EXISTS voice_reservations (
  attempt_id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES voice_sessions(id),
  generation INTEGER NOT NULL,
  turn INTEGER NOT NULL,
  stage TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  amount_micros INTEGER NOT NULL CHECK(amount_micros >= 0),
  day TEXT NOT NULL,
  currency TEXT NOT NULL,
  retry INTEGER NOT NULL DEFAULT 0,
  fallback INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL CHECK(state IN ('reserved','settled','released')),
  created_ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS voice_reservations_open
  ON voice_reservations(state, created_ms);

-- One row per billable attempt. Never holds transcripts or audio.
CREATE TABLE IF NOT EXISTS voice_usage_events (
  attempt_id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  generation INTEGER NOT NULL,
  turn INTEGER NOT NULL,
  stage TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  units INTEGER NOT NULL CHECK(units >= 0),
  price_version INTEGER NOT NULL,
  amount_micros INTEGER NOT NULL CHECK(amount_micros >= 0),
  currency TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK(outcome IN ('ok','failed','interrupted','reconciled')),
  retry INTEGER NOT NULL DEFAULT 0,
  fallback INTEGER NOT NULL DEFAULT 0,
  day TEXT NOT NULL,
  created_ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS voice_usage_day
  ON voice_usage_events(day, provider, stage);

-- A spoken "yes" binds to exactly one current offer.
CREATE TABLE IF NOT EXISTS voice_offers (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES voice_sessions(id),
  generation INTEGER NOT NULL,
  space_id TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  provider_kind TEXT NOT NULL CHECK(provider_kind IN ('Doctor','Nurse')),
  provider_name TEXT NOT NULL,
  service TEXT NOT NULL,
  date TEXT NOT NULL,
  time TEXT NOT NULL,
  time_zone TEXT NOT NULL,
  fee_minor INTEGER,
  currency TEXT NOT NULL,
  payload_hash TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('open','consumed','invalidated')),
  expires_ms INTEGER NOT NULL,
  created_ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS voice_offers_session
  ON voice_offers(session_id, state);

CREATE TABLE IF NOT EXISTS voice_booking_results (
  operation_id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  offer_id TEXT NOT NULL UNIQUE,
  payload_hash TEXT NOT NULL,
  visit_id TEXT NOT NULL,
  status TEXT NOT NULL,
  created_ms INTEGER NOT NULL
);
