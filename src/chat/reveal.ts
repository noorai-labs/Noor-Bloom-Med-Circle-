/** How much of a reply to show next: whole words, faster when more is waiting. */
export function nextReveal(text: string, shown: number) {
  const target = shown + Math.max(3, Math.ceil((text.length - shown) / 25));
  const space = text.slice(target).search(/\s/);
  return space < 0 ? text.length : target + space;
}
