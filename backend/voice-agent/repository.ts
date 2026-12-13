// Database-independent contract for the voice control plane.
// Business logic (routes.ts) depends only on this; SQL lives in the adapters.
// D1 adapter: d1-repository.ts. PostgreSQL: see backend/postgres/voice_agent.sql
// and docs in voice/docs/postgres-migration.md for the matching transactions.
import type { RateCard, RateStage, RouteConfig } from "./policy";

export type VoiceSession = {
  id: string;
  user_id: string;
  auth_session_id: string;
  space_id: string;
  language: string;
  consent_version: string;
  worker_id: string;
  generation: number;
  state: "pending" | "active" | "released" | "ended" | "revoked";
  lease_expires_ms: number;
  deadline_ms: number;
  created_ms: number;
  route_version: number;
  price_version: number;
  asr_provider: string;
  llm_provider: string;
  tts_provider: string;
  checkpoint_seq: number;
  grant_hash: string | null;
};

export type WorkerHeartbeat = {
  id: string;
  state: "ready" | "draining" | "stopped";
  maxCalls: number;
  activeCalls: number;
  p95FirstAudioMs: number | null;
  cpuPct: number | null;
  queuePressure: number | null;
  build: string;
};

export type Capacity = {
  sessionCap: number;
  heartbeatStaleMs: number;
  providerCaps: Record<string, number>;
};

export type AdmitInput = {
  id: string;
  userId: string;
  authSessionId: string;
  spaceId: string;
  language: string;
  consentVersion: string;
  requestId: string;
  workerId: string;
  ticketTtlMs: number;
  maxSessionMs: number;
  routeVersion: number;
  priceVersion: number;
  providers: { asr: string; llm: string; tts: string };
  currency: string;
  budgetMicros: number;
};

export type ReserveInput = {
  attemptId: string;
  sessionId: string;
  generation: number;
  workerId: string;
  turn: number;
  stage: RateStage;
  provider: string;
  model: string;
  amountMicros: number;
  day: string;
  currency: string;
  dailyCapMicros: number;
  retry: boolean;
  fallback: boolean;
};

export type SettleInput = {
  attemptId: string;
  sessionId: string;
  units: number;
  amountMicros: number;
  priceVersion: number;
  outcome: "ok" | "failed" | "interrupted" | "reconciled";
};

export type Offer = {
  id: string;
  session_id: string;
  generation: number;
  space_id: string;
  provider_id: string;
  provider_kind: "Doctor" | "Nurse";
  provider_name: string;
  service: string;
  date: string;
  time: string;
  time_zone: string;
  fee_minor: number | null;
  currency: string;
  payload_hash: string;
  state: "open" | "consumed" | "invalidated";
  expires_ms: number;
};

export type BookingResult = {
  operation_id: string;
  offer_id: string;
  payload_hash: string;
  visit_id: string;
  status: string;
};

export type ReserveOutcome =
  | { ok: true; replay: boolean }
  | { ok: false; reason: "budget" | "session" };

export interface VoiceRepository {
  now(): Promise<number>;

  activeRoute(): Promise<{ version: number; config: RouteConfig } | null>;
  publishRoute(config: RouteConfig, by: string, rollbackOf: number | null): Promise<number>;
  routeVersion(version: number): Promise<RouteConfig | null>;

  currentPriceVersion(): Promise<number | null>;
  rateCard(priceVersion: number, provider: string, stage: RateStage, model: string): Promise<RateCard | null>;

  heartbeat(beat: WorkerHeartbeat): Promise<void>;
  pickWorker(cap: Capacity): Promise<string | null>;

  getSession(id: string): Promise<VoiceSession | null>;
  sessionByRequest(userId: string, requestId: string): Promise<VoiceSession | null>;
  /** Atomically reserves global, provider and worker capacity. False when full. */
  admit(input: AdmitInput, cap: Capacity): Promise<boolean>;
  /** Moves a released or expired session to a new worker with generation+1. */
  takeOver(id: string, userId: string, fromGeneration: number, workerId: string, ticketTtlMs: number, resumeWindowMs: number, cap: Capacity): Promise<boolean>;
  issueTicket(sessionId: string, generation: number, nonce: string, ttlMs: number): Promise<number>;
  redeem(nonce: string, sessionId: string, generation: number, workerId: string, grantHash: string, leaseTtlMs: number): Promise<boolean>;
  renewLease(id: string, generation: number, workerId: string, leaseTtlMs: number): Promise<{ lease_expires_ms: number; deadline_ms: number } | null>;
  release(id: string, generation: number, workerId: string): Promise<boolean>;
  end(id: string, by: { workerId: string; generation: number } | { userId: string }, reason: string, revoke: boolean): Promise<boolean>;
  checkpoint(id: string, generation: number, workerId: string, seq: number): Promise<boolean>;

  reserve(input: ReserveInput): Promise<ReserveOutcome>;
  settle(input: SettleInput): Promise<"settled" | "already" | "unknown">;
  staleReservations(olderThanMs: number, limit: number): Promise<{ attempt_id: string; session_id: string; amount_micros: number; price_version: number }[]>;

  createOffer(offer: Omit<Offer, "state">, workerId: string): Promise<boolean>;
  getOffer(id: string, sessionId: string): Promise<Offer | null>;
  bookingResult(operationId: string): Promise<BookingResult | null>;
  recordBooking(result: BookingResult, sessionId: string): Promise<void>;

  getReservation(attemptId: string): Promise<{ session_id: string; stage: RateStage; provider: string; model: string; state: string } | null>;
  insertRateCards(cards: (RateCard & { price_version: number; provider: string; stage: RateStage; model: string; unit: string; effective_from_ms: number })[]): Promise<void>;
  bookableProviders(today: string, providerId?: string): Promise<{ user_id: string; kind: "Doctor" | "Nurse"; details: string; schedule: string | null }[]>;
  takenSlots(providerIds: string[], from: string, to: string): Promise<{ provider_id: string; date: string; time: string }[]>;

  metrics(day: string): Promise<unknown>;
}
