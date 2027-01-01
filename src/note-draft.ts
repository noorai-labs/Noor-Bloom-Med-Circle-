import type { SaveResult, Store } from "./store";

// Unsaved visit notes, kept outside the screen so a refresh, failed save or closed screen cannot lose them.
const drafts = new Map<string, { text: string; sending?: string }>();

export const draftNote = (visitId: string) => drafts.get(visitId)?.text;

export function editNote(visitId: string, text: string) {
  drafts.set(visitId, { ...drafts.get(visitId), text });
}

export function saveNote(visitId: string, dispatch: Store["dispatch"], onResult: SaveResult) {
  const draft = drafts.get(visitId);
  if (!draft || draft.sending === draft.text) return true;
  const text = (draft.sending = draft.text);
  const finish = (saved: boolean) => {
    const latest = drafts.get(visitId);
    if (latest?.sending === text) latest.sending = undefined;
    if (saved && latest?.text === text) drafts.delete(visitId);
  };
  const accepted = dispatch({ type: "visitNote", visitId, text }, (error) => {
    finish(!error);
    onResult(error);
  });
  if (!accepted) finish(false);
  return accepted;
}

// A doctor's unsaved care plan, kept the same way, one for each signed-in user and visit.
export const emptyPlan = {
  notes: "",
  prescription: "",
  followUp: "",
  addMedicine: false,
  medName: "",
  dosage: "",
  medTime: "08:00",
  frequency: "Once daily",
  duration: "As prescribed",
};
export type PlanDraft = typeof emptyPlan;
const plans = new Map<string, PlanDraft>();
const planKey = (userId: string, visitId: string) => JSON.stringify([userId, visitId]);

export const draftPlan = (userId: string, visitId: string) => plans.get(planKey(userId, visitId)) ?? emptyPlan;

export function editPlan(userId: string, visitId: string, plan: PlanDraft) {
  plans.set(planKey(userId, visitId), plan);
}

export function dropPlan(userId: string, visitId: string) {
  plans.delete(planKey(userId, visitId));
}

/** For sign-out. */
export function clearDrafts() {
  drafts.clear();
  plans.clear();
}
