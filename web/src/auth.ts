// Client side of accounts (Sign in with Google, docs/ACCOUNTS.md). The session lives in an HttpOnly cookie,
// so the browser sends it automatically; nothing is stored in localStorage.

export interface User {
  id: string;
  email: string;
  createdAt: number;
  /** May use Settings (ADMIN_EMAILS). The Worker enforces this; here it only picks the page to show. */
  isAdmin: boolean;
}

/** Starts sign-in: the Worker redirects to Google. */
export const GOOGLE_SIGN_IN_URL = "/api/auth/google";

/** Fired when the Worker refuses this session, so the shell can check who is signed in (session.ts). */
export const SIGNED_OUT_EVENT = "soilsense:signed-out";
export function notifySignedOut() {
  window.dispatchEvent(new Event(SIGNED_OUT_EVENT));
}

/** fetch that reports an expired session. Use for every /api call. */
export const authFetch: typeof fetch = async (input, init) => {
  const res = await fetch(input, init);
  if (res.status === 401) notifySignedOut();
  return res;
};

export async function getMe(): Promise<User | null> {
  const res = await fetch("/api/auth/me", { signal: AbortSignal.timeout(10_000) });
  if (res.status === 401) return null;
  const data = (await res.json().catch(() => ({}))) as { user?: User; error?: string };
  if (!res.ok || !data.user) throw new Error(data.error ?? `Couldn't check your session (${res.status}).`);
  return data.user;
}

/** Throws if the session may still be open: only the Worker can clear the HttpOnly cookie. */
export async function signOut(): Promise<void> {
  const res = await fetch("/api/auth/logout", { method: "POST" });
  if (!res.ok) throw new Error(`Sign-out failed (${res.status})`);
}
