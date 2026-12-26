import { b64url, fromB64, hmacHex, signWorkerRequest } from "../../backend/voice-agent/security";

export type PassClaims = {
  user: string;
  session: string;
  space: string;
  conversation: string;
  request: string;
  attempt: string;
  exp: number;
};

const enc = new TextEncoder();

const passKey = async (secret: string) =>
  crypto.subtle.importKey("raw", await crypto.subtle.digest("SHA-256", enc.encode(secret)), "AES-GCM", false, ["encrypt", "decrypt"]);

export async function sealPass(secret: string, claims: PassClaims) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await passKey(secret), enc.encode(JSON.stringify(claims)));
  return `${b64url(iv)}.${b64url(data)}`;
}

export async function openPass(secret: string, pass: string, nowMs: number): Promise<PassClaims | null> {
  try {
    const [iv, data] = pass.split(".");
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromB64(iv) }, await passKey(secret), fromB64(data));
    const claims = JSON.parse(new TextDecoder().decode(plain)) as PassClaims;
    return claims.exp > nowMs ? claims : null;
  } catch {
    return null;
  }
}

export async function signedHeaders(secret: string, method: string, path: string, body: string) {
  const ts = String(Date.now());
  return {
    "Content-Type": "application/json",
    "X-Chat-Timestamp": ts,
    "X-Chat-Signature": await signWorkerRequest(secret, method, path, ts, body),
  };
}

export type ChatOffer = {
  id: string;
  providerId: string;
  providerName: string;
  kind: "Doctor" | "Nurse";
  specialty: string;
  service: string;
  date: string;
  time: string;
  feeMinor: number | null;
  currency: string;
  expiresAt: number;
};

export async function signOffer(secret: string, conversationId: string, o: Omit<ChatOffer, "id">): Promise<ChatOffer> {
  const payload = [conversationId, o.providerId, o.providerName, o.kind, o.specialty, o.service, o.date, o.time, o.feeMinor, o.currency, o.expiresAt];
  const mac = await hmacHex(secret, JSON.stringify(payload));
  return {
    id: "co_" + mac.slice(0, 32),
    providerId: o.providerId,
    providerName: o.providerName,
    kind: o.kind,
    specialty: o.specialty,
    service: o.service,
    date: o.date,
    time: o.time,
    feeMinor: o.feeMinor,
    currency: o.currency,
    expiresAt: o.expiresAt,
  };
}
