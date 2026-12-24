/** The Worker and the history viewer must agree on the exact inclusive UTC window. */
export const WATCH_WINDOW_DAYS = 14;
export const REPLAY_PRESETS = [
  { id: "jun-2022", windowEnd: "2022-06-27", label: "Late June 2022 (14 days to Jun 27, 2022)" },
] as const;

export function replayWindowMatches(id: string, start: string | null | undefined, end: string | null | undefined): boolean {
  const preset = REPLAY_PRESETS.find(p => p.id === id);
  if (!preset) return false;
  // Legacy records can omit the period, but never accept a partial or different period.
  if (start == null && end == null) return true;
  if (end !== preset.windowEnd) return false;
  const first = new Date(`${end}T00:00:00Z`);
  first.setUTCDate(first.getUTCDate() - (WATCH_WINDOW_DAYS - 1));
  return start === first.toISOString().slice(0, 10);
}
