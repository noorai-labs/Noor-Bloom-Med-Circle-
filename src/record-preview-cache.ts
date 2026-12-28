// Memory only: decoded medical images never touch disk, and sign-out empties it.
const previews = new Map<string, string>();

export function getRecordPreview(key: string) {
  return previews.get(key);
}

export function setRecordPreview(key: string, url: string) {
  previews.delete(key);
  previews.set(key, url);
  // Each entry is a whole base64 image, so keep only the most recent few.
  while (previews.size > 24) previews.delete(previews.keys().next().value!);
}

export function clearRecordPreviews() {
  previews.clear();
}
