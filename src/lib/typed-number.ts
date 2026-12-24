/** The number a finished field entry stands for, or null when the entry should be put back. */
export function typedNumber(entry: string, min = -Infinity, max = Infinity): number | null {
  const text = entry.trim().replace(",", ".");
  if (!text) return null;
  const n = Number(text);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : null;
}
