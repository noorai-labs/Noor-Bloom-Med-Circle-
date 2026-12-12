// Crypto for the voice control plane. WebCrypto only, so it runs in Workers and Node.
const enc = new TextEncoder();

export const b64url = (bytes: ArrayBuffer | Uint8Array) => {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = "";
  for (const b of view) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const fromB64 = (s: string) => {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};
const hex = (buf: ArrayBuffer) =>
  [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

export const sha256Hex = async (text: string) =>
  hex(await crypto.subtle.digest("SHA-256", enc.encode(text)));

export const randomToken = (bytes = 32) =>
  b64url(crypto.getRandomValues(new Uint8Array(bytes)));

// Constant-time compare for equal-length strings.
export function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// RFC 4122 UUIDv5 (SHA-1). Must match voice/worker/internal/tools/opid.go.
export const VOICE_BOOKING_NAMESPACE = "6f0c1d2e-8b7a-5c4d-9e3f-2a1b0c9d8e7f";
export async function uuidv5(name: string, namespace = VOICE_BOOKING_NAMESPACE) {
  const ns = Uint8Array.from(namespace.replace(/-/g, "").match(/../g)!, (h) => parseInt(h, 16));
  const data = new Uint8Array(ns.length + enc.encode(name).length);
  data.set(ns);
  data.set(enc.encode(name), ns.length);
  const h = new Uint8Array(await crypto.subtle.digest("SHA-1", data)).slice(0, 16);
  h[6] = (h[6] & 0x0f) | 0x50;
  h[8] = (h[8] & 0x3f) | 0x80;
  const x = [...h].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

export const bookingOperationId = (sessionId: string, offerId: string) =>
  uuidv5(`${sessionId}:${offerId}`);

// ---- Single-use tickets (Ed25519). The worker verifies with the public key only.
export type TicketClaims = {
  aud: "bloom-voice-worker";
  sid: string; // voice session id
  gen: number;
  wid: string; // assigned worker
  uid: string;
  space: string;
  lang: string;
  nonce: string;
  exp: number; // epoch ms
};

async function ticketKey(pkcs8B64: string) {
  return crypto.subtle.importKey("pkcs8", fromB64(pkcs8B64), { name: "Ed25519" }, false, ["sign"]);
}

export async function signTicket(claims: TicketClaims, privateKeyB64: string) {
  const body = b64url(enc.encode(JSON.stringify(claims)));
  const sig = await crypto.subtle.sign("Ed25519", await ticketKey(privateKeyB64), enc.encode(body));
  return `${body}.${b64url(sig)}`;
}

export function readTicket(ticket: string): TicketClaims | null {
  try {
    return JSON.parse(new TextDecoder().decode(fromB64(ticket.split(".")[0])));
  } catch {
    return null;
  }
}

export async function verifyTicket(ticket: string, publicKeyB64: string) {
  const [body, sig] = ticket.split(".");
  if (!body || !sig) return null;
  const key = await crypto.subtle.importKey("spki", fromB64(publicKeyB64), { name: "Ed25519" }, false, ["verify"]);
  const ok = await crypto.subtle.verify("Ed25519", key, fromB64(sig), enc.encode(body));
  return ok ? readTicket(ticket) : null;
}

// ---- Worker request signing (HMAC-SHA256 over method, path, timestamp, body hash).
export const WORKER_CLOCK_SKEW_MS = 30_000;

async function hmacHex(secret: string, message: string) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, enc.encode(message)));
}

export const workerSigningString = (method: string, path: string, ts: string, bodyHash: string) =>
  `${method.toUpperCase()}\n${path}\n${ts}\n${bodyHash}`;

export async function signWorkerRequest(secret: string, method: string, path: string, ts: string, body: string) {
  return hmacHex(secret, workerSigningString(method, path, ts, await sha256Hex(body)));
}

/** Returns true when any of the worker's current secrets (rotation) signed the request. */
export async function verifyWorkerSignature(
  secrets: string[],
  method: string,
  path: string,
  ts: string,
  body: string,
  signature: string,
  nowMs: number,
) {
  const t = Number(ts);
  if (!Number.isFinite(t) || Math.abs(nowMs - t) > WORKER_CLOCK_SKEW_MS) return false;
  for (const secret of secrets) {
    if (safeEqual(await signWorkerRequest(secret, method, path, ts, body), signature)) return true;
  }
  return false;
}

// ---- coturn REST-API credentials (static-auth-secret). Never long-lived.
export async function turnCredentials(sharedSecret: string, label: string, ttlSec: number, nowMs: number) {
  const username = `${Math.floor(nowMs / 1000) + ttlSec}:${label}`;
  const key = await crypto.subtle.importKey("raw", enc.encode(sharedSecret), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const credential = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(username)))));
  return { username, credential };
}
