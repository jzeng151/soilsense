import { useCallback, useEffect, useRef, useState } from "react";
import { getMe, SIGNED_OUT_EVENT, signOut as endSession, type User } from "./auth";

const CHANNEL = "soilsense:account";
const RETRY_MS = 5_000;
const same = (a: User, b: User) => a.id === b.id && a.email === b.email && a.isAdmin === b.isAdmin;

/** Set by the Worker at sign-in (lib/auth.ts). Only a hint, for when the Worker cannot be reached. */
const maybeSignedIn = () => /(^|; )ss_signed_in=1/.test(document.cookie);
const dropHint = () => { document.cookie = "ss_signed_in=; Max-Age=0; Path=/"; };

/**
 * Who is signed in, kept true across tabs: a user, null (signed out) or undefined (not known yet).
 * The cookie is shared by every tab and unreadable here, so anything that might mean a change asks the Worker
 * again, and only the newest answer counts. While it is undefined, show nothing private and save nothing:
 * a chat sent then would land in the wrong person's history.
 */
export function useSession() {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [signOutFailed, setSignOutFailed] = useState(false);
  const current = useRef(user);
  const version = useRef(0);
  const channel = useRef<BroadcastChannel | null>(null);
  /** Ask who is signed in, and tell the other tabs. */
  const checkAndAnnounce = useRef(() => {});

  const settle = useCallback((next: User | null | undefined) => {
    // Keep the same object when nothing changed, so an open page keeps its unsaved edits.
    if (next === current.current || (current.current && next && same(current.current, next))) return;
    current.current = next;
    setUser(next);
    setSignOutFailed(false); // It was about the previous account.
  }, []);

  useEffect(() => {
    let retry: ReturnType<typeof setTimeout> | undefined;
    let announced = false;
    const check = async () => {
      const started = ++version.current;
      clearTimeout(retry);
      let answer: User | null | undefined;
      try { answer = await getMe(); } catch { answer = undefined; }
      if (version.current !== started) return;
      if (answer === undefined) {
        // No answer: keep what we know. A visitor who never signed in can carry on; anyone else waits.
        if (current.current !== undefined) return;
        if (maybeSignedIn()) retry = setTimeout(recheck, RETRY_MS);
        else settle(null);
        return;
      }
      settle(answer);
      if (answer === null) dropHint();
      // Signing in reloads the page, so the first answer is also how a new account reaches the other tabs.
      if (!announced) channel.current?.postMessage(answer?.id ?? null);
      announced = true;
    };
    const recheck = () => { void check(); };
    checkAndAnnounce.current = () => { announced = false; recheck(); };
    // A refused request may belong to a previous account, so confirm before closing anything.
    const refused = () => { if (current.current) recheck(); };

    if (typeof BroadcastChannel !== "undefined") {
      channel.current = new BroadcastChannel(CHANNEL);
      channel.current.onmessage = (event) => {
        const id = event.data as string | null;
        if (current.current !== undefined && (current.current?.id ?? null) === id) return;
        // Another tab signed out or in as someone else: stop showing this account now, even offline.
        if (current.current !== undefined) settle(id === null ? null : undefined);
        recheck();
      };
    }
    recheck();
    const again = ["focus", "pageshow", "online"];
    for (const name of again) window.addEventListener(name, recheck);
    window.addEventListener(SIGNED_OUT_EVENT, refused);
    return () => {
      version.current++;
      clearTimeout(retry);
      channel.current?.close();
      channel.current = null;
      for (const name of again) window.removeEventListener(name, recheck);
      window.removeEventListener(SIGNED_OUT_EVENT, refused);
    };
  }, [settle]);

  useEffect(() => {
    const clear = () => setSignOutFailed(false);
    window.addEventListener("hashchange", clear);
    return () => window.removeEventListener("hashchange", clear);
  }, []);

  const signOut = useCallback(async () => {
    setSignOutFailed(false);
    try {
      await endSession();
    } catch {
      setSignOutFailed(true);
      return;
    }
    settle(null);
    // Usually confirms nobody is. But another tab may have signed in while this was on its way.
    checkAndAnnounce.current();
  }, [settle]);

  return { user, signOut, signOutFailed };
}
