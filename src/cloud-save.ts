import { CloudError, type CloudSnapshot } from "./cloud-api";
import { dayKey, doseKey, doseTimes, type Action, type ClinicState } from "./clinic";
import type { SaveResult } from "./store";

export type QueuedSave = {
  action: Action;
  operationId: string;
  onSaved?: SaveResult;
  stale?: boolean;
};
type SaveQueue = {
  base: { current: CloudSnapshot | null };
  pending: { current: QueuedSave[] };
  live: () => boolean;
  write: (sent: CloudSnapshot, action: Action, operationId: string) => Promise<CloudSnapshot>;
  read: (spaceId: string) => Promise<CloudSnapshot>;
  publish: () => void;
  notify: (message: string) => void;
  wait?: (ms: number) => Promise<unknown>;
};
export const retryDelays = [1000, 3000];
export const conflictMessage =
  "This was changed on another device first. Check the latest details and try again.";
export const unknownMessage =
  "We couldn't confirm whether your change was saved. Check the latest details before trying again.";
export const skippedMessage =
  "This change was not saved because the change before it failed. Check the latest details and try again.";

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
// Without a clear answer the server may or may not have saved.
const isUnknown = (e: unknown) => !(e instanceof CloudError) || e.status >= 500;
const isDenied = (e: unknown) => e instanceof CloudError && [401, 403].includes(e.status);
export const isRevisionConflict = (e: unknown) =>
  e instanceof CloudError && e.status === 409 && e.message.startsWith("Care data changed");

export function newerSnapshot(current: CloudSnapshot | null, read: CloudSnapshot) {
  return current?.spaceId === read.spaceId && current.revision > read.revision ? current : read;
}

/** Keeps only the fields the person changed on screen, so a save never carries old copies of the rest. */
export function changedProfile(action: Action, shown: ClinicState["profile"]): Action {
  if (action.type !== "profile") return action;
  const profile = Object.fromEntries(
    Object.entries(action.profile).filter(
      ([key, value]) => value !== shown[key as keyof typeof shown],
    ),
  );
  return { ...action, profile };
}

function target(action: Action, s: ClinicState) {
  if (action.type === "profile")
    return Object.keys(action.profile).map((key) => s.profile[key as keyof typeof s.profile]);
  if (action.type === "approve") return s.approved.includes(action.providerId);
  if ("visitId" in action) return s.visits.find((v) => v.id === action.visitId);
  if ("medicineId" in action) {
    const medicine = s.medicines.find((m) => m.id === action.medicineId);
    if (!medicine) return null;
    const { logs, ...rest } = medicine;
    if (action.type !== "dose") return rest;
    const time = action.time ?? doseTimes(medicine)[0] ?? "";
    return [rest, logs?.[doseKey(action.date ?? dayKey(), time, medicine)]];
  }
  return null;
}
/** False when someone else changed the very thing this action edits. */
export const stillApplies = (action: Action, before: ClinicState, after: ClinicState) =>
  JSON.stringify(target(action, before)) === JSON.stringify(target(action, after));

function dependsOn(later: QueuedSave, failed: QueuedSave) {
  const subject = ({ action }: QueuedSave) =>
    "visitId" in action ? action.visitId : "medicineId" in action ? action.medicineId : null;
  return (
    (subject(failed) !== null && subject(later) === subject(failed)) ||
    JSON.stringify(later.action).includes(failed.operationId)
  );
}

function adopt(q: SaveQueue, latest: CloudSnapshot) {
  const before = q.base.current;
  if (before)
    for (const entry of q.pending.current)
      if (!stillApplies(entry.action, before.state, latest.state)) entry.stale = true;
  q.base.current = latest;
}

async function send(q: SaveQueue, entry: QueuedSave, first: CloudSnapshot) {
  const conflict = new CloudError(conflictMessage, 409);
  if (entry.stale) throw conflict;
  let sent = first;
  let retries = 0;
  let unsure = false;
  let reread = false;
  for (;;) {
    try {
      // Servers without profile merging need the whole profile; the revision check keeps this copy current.
      const action: Action =
        entry.action.type === "profile"
          ? { ...entry.action, profile: { ...sent.state.profile, ...entry.action.profile } }
          : entry.action;
      const saved = await q.write(sent, action, entry.operationId);
      // A repeat can be answered from a copy read just before the first try landed.
      return saved.revision > sent.revision ? saved : await q.read(sent.spaceId);
    } catch (e) {
      if (!q.live()) throw e;
      if (isUnknown(e)) {
        if (retries >= retryDelays.length) throw e;
        unsure = true;
        await (q.wait ?? pause)(retryDelays[retries++]);
        if (!q.live()) throw e;
      } else if (unsure && e instanceof CloudError && e.status === 409) {
        // Our own earlier try may have caused this; the server recognises a repeat before anything else.
        unsure = false;
      } else if (isRevisionConflict(e)) {
        if (reread) throw conflict;
        reread = true;
        const latest = await q.read(sent.spaceId).catch((failure) => {
          throw isUnknown(failure) ? conflict : failure;
        });
        if (!q.live()) throw e;
        adopt(q, latest);
        if (entry.stale) throw conflict;
        sent = latest;
      } else throw e;
    }
  }
}

/** Sends queued changes in order. Returns the problem that stopped the queue, or "". */
export async function drainSaves(q: SaveQueue): Promise<string> {
  while (q.pending.current.length && q.base.current && q.live()) {
    const entry = q.pending.current[0];
    const sent = q.base.current;
    const drop = () => {
      q.pending.current = q.pending.current.filter((item) => item !== entry);
    };
    let failure: unknown;
    let saved: CloudSnapshot | null = null;
    let latest: CloudSnapshot | null = null;
    try {
      saved = await send(q, entry, sent);
    } catch (e) {
      failure = e;
      if (q.live() && !isDenied(e)) latest = await q.read(sent.spaceId).catch(() => null);
      if (latest && isUnknown(e) && JSON.stringify(latest.state).includes(entry.operationId))
        saved = latest;
    }
    if (!q.live()) return "";
    if (saved) {
      drop();
      if (saved.revision === (q.base.current?.revision ?? 0) + 1) q.base.current = saved;
      else adopt(q, saved);
      q.publish();
      entry.onSaved?.();
      continue;
    }
    drop();
    const skipped = latest
      ? q.pending.current.filter((later) => dependsOn(later, entry))
      : q.pending.current;
    q.pending.current = q.pending.current.filter((later) => !skipped.includes(later));
    if (isDenied(failure)) q.base.current = null;
    else if (latest) adopt(q, latest);
    q.publish();
    const unknown = isUnknown(failure);
    const message = unknown
      ? unknownMessage
      : failure instanceof Error
        ? failure.message
        : "Cloud save failed.";
    for (const later of skipped) later.onSaved?.(isDenied(failure) ? message : skippedMessage);
    const quiet = skipped.some((later) => !later.onSaved);
    if (entry.onSaved) {
      entry.onSaved(message);
      if (quiet) q.notify(skippedMessage);
    } else
      q.notify(
        message +
          (unknown ? "" : " Your change was not saved.") +
          (quiet ? " Changes you made after it were not saved either." : ""),
      );
    if (!latest) return message;
  }
  return "";
}
