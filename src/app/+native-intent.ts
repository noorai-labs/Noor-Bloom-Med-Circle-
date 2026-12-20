export function redirectSystemPath({ path }: { path: string | null }) {
  if (path?.startsWith("bloommed://calendar-callback?")) return null;
  return path;
}
