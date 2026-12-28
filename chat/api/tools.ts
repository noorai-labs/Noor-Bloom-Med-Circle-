import { doseKey, doseTimes, nextVisit, providerFor, upcomingVisit, visibleVisits, type ClinicState, type Visit } from "../../src/clinic";
import { verificationDay } from "../../src/verification-types";
import { D1Adapter } from "../../backend/db/adapter";
import { HttpError } from "../../backend/http-error";
import { D1VoiceRepository } from "../../backend/voice-agent/d1-repository";
import { readLimits } from "../../backend/voice-agent/policy";
import { canChat, checkOffer, fail, findSlots, type VoiceAgentDeps, type VoiceAgentEnv } from "../../backend/voice-agent/routes";
import { chatSettings } from "./policy";
import { signOffer, type ChatOffer, type PassClaims } from "./security";

export type ChatEnv = VoiceAgentEnv & Record<string, unknown> & { CHAT_WORKER?: Fetcher };
export type Snapshot = { state: ClinicState; recordsAccess: boolean };
export type ChatDeps = VoiceAgentDeps & { snapshot(user: string, space: string): Promise<Snapshot> };
export type Action =
  | { type: "open_screen"; screen: string }
  | { type: "sos" }
  | { type: "offer"; offer: ChatOffer };

const SCREENS = ["home", "appointments", "medicines", "records", "discover", "profile", "support"];

export async function chatAccess(deps: ChatDeps, user: string, space: string) {
  const snapshot = await deps.snapshot(user, space);
  if (!canChat(snapshot.state)) fail(403, "Bloom chat is available to patients and family members.");
  return snapshot;
}

const visitView = (v: Visit) => ({ date: v.date, time: v.time, service: v.service, providerName: providerFor(v).name, status: v.status });

export async function runTool(
  name: string,
  args: Record<string, unknown>,
  pass: PassClaims,
  { state, recordsAccess }: Snapshot,
  env: ChatEnv,
  deps: ChatDeps,
): Promise<{ result: unknown; action?: Action }> {
  const repo = new D1VoiceRepository(new D1Adapter(env.DB));
  const limits = readLimits(env);
  const recordRead = () => deps.audit(pass.user, pass.space, "chat.tool.read", name);

  if (name === "get_medicines") {
    await recordRead();
    if (!recordsAccess) return { result: { error: "The patient has not shared medicines and records with this person." } };
    const date = verificationDay();
    const medicines = state.medicines.filter((m) => m.active).map((m) => ({
      name: m.name,
      dosage: m.dosage,
      frequency: m.frequency,
      today: doseTimes(m).map((time) => ({ time, status: m.logs?.[doseKey(date, time, m)] ?? "Due" })),
    }));
    return { result: { date, medicines } };
  }
  if (name === "get_visits") {
    await recordRead();
    const now = new Date();
    const visits = visibleVisits(state);
    const next = nextVisit(visits, now, state.joinWindow);
    const upcoming = visits.filter((v) => upcomingVisit(v, now, state.joinWindow)).slice(0, 5).map(visitView);
    return {
      result: {
        next: next ? visitView(next) : null,
        upcoming,
        recent: visits.filter((v) => !upcomingVisit(v, now, state.joinWindow)).reverse().slice(0, 5).map((v) => ({ ...visitView(v), over: true })),
      },
    };
  }
  if (name === "get_records") {
    await recordRead();
    const records = recordsAccess ? state.records.slice(0, 20).map((r) => ({ name: r.name, category: r.category, date: r.date })) : [];
    return { result: { access: recordsAccess, records } };
  }
  try {
    if (name === "find_slots") {
      const options = await findSlots(repo, limits, args);
      return {
        result: {
          options: options.map((o) => ({
            providerId: o.providerId, name: o.name, kind: o.kind, specialty: o.specialty, date: o.date, times: o.times,
            services: o.services, feeMinor: o.feeMinor, currency: o.currency,
          })),
        },
      };
    }
    if (name === "offer_visit") {
      const { p, date, time, service } = await checkOffer(env, repo, deps, pass.user, pass.space, args);
      const offer = await signOffer(chatSettings(env).passSecret, pass.conversation, {
        providerId: p.id, providerName: p.name, kind: p.kind, specialty: p.specialty, service, date, time,
        feeMinor: p.feeMinor, currency: limits.currency, expiresAt: Date.now() + limits.offerTtlMs,
      });
      return { result: { offered: true }, action: { type: "offer", offer } };
    }
  } catch (e) {
    if (e instanceof HttpError && [400, 404, 409].includes(e.status)) return { result: { error: e.message } };
    throw e;
  }
  return fail(404, "Unknown chat tool.");
}

export async function checkAction(raw: unknown, secret: string, conversationId: string): Promise<Action> {
  const a = raw as { type?: unknown; screen?: unknown; offer?: ChatOffer } | null;
  if (a?.type === "sos") return { type: "sos" };
  if (a?.type === "open_screen" && typeof a.screen === "string" && SCREENS.includes(a.screen)) return { type: "open_screen", screen: a.screen };
  if (a?.type === "offer" && a.offer && typeof a.offer === "object") {
    const offer = await signOffer(secret, conversationId, a.offer);
    if (offer.id === a.offer.id) return { type: "offer", offer };
  }
  return fail(400, "Invalid action.");
}
