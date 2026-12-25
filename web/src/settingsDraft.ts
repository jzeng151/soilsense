// Unsaved Settings edits, kept for this tab only, so an expired session or a trip to Google does not lose them.

const KEY = "soilsense:settings-draft";

interface Kept<T> {
  accountId: string;
  /** When the settings these edits started from were last saved. */
  basedOn: number | null;
  draft: T;
}

function read(): Kept<unknown> | null {
  try {
    return JSON.parse(sessionStorage.getItem(KEY) ?? "null") as Kept<unknown> | null;
  } catch {
    return null;
  }
}

export const hasSettingsDraft = () => read() !== null;

/** Only for the account that made the edits. */
export function settingsDraft<T>(accountId: string): Kept<T> | null {
  const kept = read();
  return kept?.accountId === accountId ? (kept as Kept<T>) : null;
}

export function keepSettingsDraft<T>(kept: Kept<T>) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(kept));
  } catch {
    /* storage unavailable: edits last as long as the page does */
  }
}

export function forgetSettingsDraft(accountId: string) {
  if (settingsDraft(accountId)) sessionStorage.removeItem(KEY);
}
