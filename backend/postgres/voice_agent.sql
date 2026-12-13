-- Live voice agent control plane: PostgreSQL production target.
-- Mirrors backend/migrations/0013_voice_agent.sql (D1 prototype) table for table,
-- so the repository interface in backend/voice-agent/repository.ts maps 1:1.
-- Times stay epoch milliseconds (BIGINT) to keep both adapters identical; use
-- (extract(epoch from clock_timestamp())*1000)::bigint as database time.
-- Money is BIGINT micro-units: exact integers, same as D1. Not applied automatically:
-- review, then add to backend/postgres/apply.sql during the cutover (voice/docs/postgres-migration.md).

BEGIN;

CREATE TABLE IF NOT EXISTS voice_workers (
  id TEXT PRIMARY KEY,
  state TEXT NOT NULL CHECK (state IN ('ready','draining','stopped')),
  max_calls INTEGER NOT NULL CHECK (max_calls >= 0),
  active_calls INTEGER NOT NULL DEFAULT 0 CHECK (active_calls >= 0),
  p95_first_audio_ms INTEGER,
  cpu_pct INTEGER,
  queue_pressure INTEGER,
  build TEXT NOT NULL DEFAULT '',
  last_seen_ms BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS voice_route_versions (
  version INTEGER PRIMARY KEY,
  config JSONB NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active','superseded')),
  created_by TEXT NOT NULL,
  created_ms BIGINT NOT NULL,
  rollback_of INTEGER REFERENCES voice_route_versions(version)
);
CREATE UNIQUE INDEX IF NOT EXISTS voice_route_one_active ON voice_route_versions(status) WHERE status = 'active';

CREATE TABLE IF NOT EXISTS voice_rate_cards (
  price_version INTEGER NOT NULL,
  provider TEXT NOT NULL,
  stage TEXT NOT NULL CHECK (stage IN ('asr','llm_input','llm_output','tts')),
  model TEXT NOT NULL,
  unit TEXT NOT NULL CHECK (unit IN ('audio_ms','token','character')),
  unit_block BIGINT NOT NULL CHECK (unit_block > 0),
  price_micros BIGINT NOT NULL CHECK (price_micros >= 0),
  minimum_units BIGINT NOT NULL DEFAULT 0 CHECK (minimum_units >= 0),
  currency CHAR(3) NOT NULL,
  region TEXT NOT NULL DEFAULT '',
  effective_from_ms BIGINT NOT NULL,
  PRIMARY KEY (price_version, provider, stage, model, region)
);
CREATE OR REPLACE FUNCTION voice_rate_cards_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Rate cards are immutable. Publish a new price_version.';
END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS voice_rate_cards_immutable ON voice_rate_cards;
CREATE TRIGGER voice_rate_cards_immutable BEFORE UPDATE OR DELETE ON voice_rate_cards
  FOR EACH ROW EXECUTE FUNCTION voice_rate_cards_immutable();

CREATE TABLE IF NOT EXISTS voice_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  auth_session_id TEXT NOT NULL,
  space_id TEXT NOT NULL REFERENCES care_spaces(id),
  language TEXT NOT NULL,
  consent_version TEXT NOT NULL,
  request_id TEXT NOT NULL,
  worker_id TEXT NOT NULL REFERENCES voice_workers(id),
  generation INTEGER NOT NULL CHECK (generation >= 1),
  state TEXT NOT NULL CHECK (state IN ('pending','active','released','ended','revoked')),
  lease_expires_ms BIGINT NOT NULL,
  deadline_ms BIGINT NOT NULL,
  created_ms BIGINT NOT NULL,
  route_version INTEGER NOT NULL REFERENCES voice_route_versions(version),
  price_version INTEGER NOT NULL,
  asr_provider TEXT NOT NULL,
  llm_provider TEXT NOT NULL,
  tts_provider TEXT NOT NULL,
  checkpoint_seq INTEGER NOT NULL DEFAULT 0,
  grant_hash TEXT,
  end_reason TEXT,
  UNIQUE (user_id, request_id)
);
CREATE INDEX IF NOT EXISTS voice_sessions_live ON voice_sessions(state, lease_expires_ms);
CREATE INDEX IF NOT EXISTS voice_sessions_worker ON voice_sessions(worker_id, state);
CREATE INDEX IF NOT EXISTS voice_sessions_user ON voice_sessions(user_id, auth_session_id);

-- Capacity counters for row locking. D1 derives counts from live leases instead;
-- PostgreSQL locks these rows in a fixed order (global, providers by name, worker).
CREATE TABLE IF NOT EXISTS voice_capacity (
  scope TEXT PRIMARY KEY,  -- 'global' | 'provider:<name>' | 'worker:<id>'
  cap INTEGER NOT NULL CHECK (cap >= 0)
);

CREATE TABLE IF NOT EXISTS voice_tickets (
  nonce TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES voice_sessions(id) ON DELETE CASCADE,
  generation INTEGER NOT NULL,
  expires_ms BIGINT NOT NULL,
  consumed_ms BIGINT
);

CREATE TABLE IF NOT EXISTS voice_budgets (
  session_id TEXT PRIMARY KEY REFERENCES voice_sessions(id),
  currency CHAR(3) NOT NULL,
  cap_micros BIGINT NOT NULL CHECK (cap_micros >= 0),
  reserved_micros BIGINT NOT NULL DEFAULT 0 CHECK (reserved_micros >= 0),
  settled_micros BIGINT NOT NULL DEFAULT 0 CHECK (settled_micros >= 0)
);

CREATE TABLE IF NOT EXISTS voice_daily_spend (
  day DATE NOT NULL,
  currency CHAR(3) NOT NULL,
  reserved_micros BIGINT NOT NULL DEFAULT 0 CHECK (reserved_micros >= 0),
  settled_micros BIGINT NOT NULL DEFAULT 0 CHECK (settled_micros >= 0),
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
  amount_micros BIGINT NOT NULL CHECK (amount_micros >= 0),
  day DATE NOT NULL,
  currency CHAR(3) NOT NULL,
  retry BOOLEAN NOT NULL DEFAULT false,
  fallback BOOLEAN NOT NULL DEFAULT false,
  state TEXT NOT NULL CHECK (state IN ('reserved','settled','released')),
  created_ms BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS voice_reservations_open ON voice_reservations(state, created_ms);

CREATE TABLE IF NOT EXISTS voice_usage_events (
  attempt_id TEXT PRIMARY KEY REFERENCES voice_reservations(attempt_id),
  session_id TEXT NOT NULL,
  generation INTEGER NOT NULL,
  turn INTEGER NOT NULL,
  stage TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  units BIGINT NOT NULL CHECK (units >= 0),
  price_version INTEGER NOT NULL,
  amount_micros BIGINT NOT NULL CHECK (amount_micros >= 0),
  currency CHAR(3) NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('ok','failed','interrupted','reconciled')),
  retry BOOLEAN NOT NULL DEFAULT false,
  fallback BOOLEAN NOT NULL DEFAULT false,
  day DATE NOT NULL,
  created_ms BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS voice_usage_day ON voice_usage_events(day, provider, stage);

CREATE TABLE IF NOT EXISTS voice_offers (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES voice_sessions(id),
  generation INTEGER NOT NULL,
  space_id TEXT NOT NULL REFERENCES care_spaces(id),
  provider_id TEXT NOT NULL,
  provider_kind TEXT NOT NULL CHECK (provider_kind IN ('Doctor','Nurse')),
  provider_name TEXT NOT NULL,
  service TEXT NOT NULL,
  date DATE NOT NULL,
  time TEXT NOT NULL,
  time_zone TEXT NOT NULL,
  fee_minor BIGINT,
  currency CHAR(3) NOT NULL,
  payload_hash TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('open','consumed','invalidated')),
  expires_ms BIGINT NOT NULL,
  created_ms BIGINT NOT NULL
);
-- PostgreSQL can enforce the one-open-offer rule directly.
CREATE UNIQUE INDEX IF NOT EXISTS voice_offers_one_open ON voice_offers(session_id) WHERE state = 'open';

CREATE TABLE IF NOT EXISTS voice_booking_results (
  operation_id UUID PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES voice_sessions(id),
  offer_id TEXT NOT NULL UNIQUE REFERENCES voice_offers(id),
  payload_hash TEXT NOT NULL,
  visit_id TEXT NOT NULL,
  status TEXT NOT NULL,
  created_ms BIGINT NOT NULL
);

COMMIT;
