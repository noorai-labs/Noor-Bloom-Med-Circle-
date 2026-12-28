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
