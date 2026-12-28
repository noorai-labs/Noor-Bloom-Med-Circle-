// Memory only: decoded medical images never touch disk, and sign-out empties it.
const previews = new Map<string, string>();
const running = new Map<
  string,
  { controller: AbortController; preview: Promise<string> }
>();

export function getRecordPreview(key: string) {
  return previews.get(key);
}

function setRecordPreview(key: string, url: string) {
  previews.delete(key);
  previews.set(key, url);
  // Each entry is a whole base64 image, so keep only the most recent few.
  while (previews.size > 24) previews.delete(previews.keys().next().value!);
}

// Not tied to a screen, so leaving a tab lets the download finish for the next visit.
export function loadRecordPreview(
  key: string,
  load: (signal: AbortSignal) => Promise<string>,
) {
  const current = running.get(key);
  if (current) return current.preview;
  const controller = new AbortController();
  const preview = load(controller.signal)
    .catch(() => "")
    .then((url) => {
      if (controller.signal.aborted) return "";
      running.delete(key);
      if (url) setRecordPreview(key, url);
      return url;
    });
  running.set(key, { controller, preview });
  return preview;
}

export function clearRecordPreviews() {
  for (const { controller } of running.values()) controller.abort();
  running.clear();
  previews.clear();
}
