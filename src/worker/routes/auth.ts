// Accounts for the web dashboard, using Sign in with Google. Setup: docs/ACCOUNTS.md.
//   GET  /api/auth/google           → redirect to Google (?next=settings returns there afterwards)
//   GET  /api/auth/google/callback  → session cookie, then redirect back into the app
//   POST /api/auth/logout           → 200 { ok }, session ended
//   GET  /api/auth/me               → 200 { user } or 401

import { Hono, type Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { Env } from "../env";
import {
  accountForGoogle,
  createSession,
  currentUser,
  deleteSession,
  EmailConflict,
  isAdmin,
  isHttps,
  sessionToken,
  setSessionCookie,
  type User,
} from "../lib/auth";
import { authorizationUrl, exchangeCode, newAttempt, type GoogleClient } from "../lib/google";

export type AppEnv = { Bindings: Env; Variables: { user?: User | null } };

export const auth = new Hono<AppEnv>();

// Each sign-in attempt has its own cookie, so two tabs cannot spoil each other's.
const attemptCookie = (state: string) => `ss_oauth_${state.slice(0, 16)}`;
const ATTEMPT_PATH = "/api/auth/google";
type SignInError = "cancelled" | "conflict" | "failed" | "unavailable";

function googleClient(env: Env): GoogleClient | null {
  return env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET ? { id: env.GOOGLE_CLIENT_ID, secret: env.GOOGLE_CLIENT_SECRET } : null;
}
// Google only accepts redirect addresses registered for this client, so using our own origin is safe.
const redirectUri = (c: Context) => `${new URL(c.req.url).origin}${ATTEMPT_PATH}/callback`;
const backToSignIn = (c: Context, error: SignInError, next?: string) => c.redirect(`/#/signin?error=${error}${next === "settings" ? "&next=settings" : ""}`);
const isLocal = (url: URL) => url.hostname === "localhost" || url.hostname === "127.0.0.1";

auth.use("*", async (c, next) => {
  c.header("Cache-Control", "no-store");
  // CSRF guard: only same-origin posts. (SameSite=Lax cookies already block most cross-site posts.)
  // Compare hosts, not schemes: a local HTTPS tunnel reaches this Worker over HTTP.
  const origin = c.req.header("Origin");
  if (c.req.method === "POST" && origin && (!URL.canParse(origin) || new URL(origin).host !== new URL(c.req.url).host)) return c.json({ error: "Cross-site request refused." }, 403);
  await next();
});

auth.get("/google", async (c) => {
  // The site also answers on www, http and workers.dev, but Google refuses any address it doesn't know.
  const here = new URL(c.req.url);
  if (c.env.SITE_ORIGIN && here.origin !== c.env.SITE_ORIGIN && !isLocal(here)) {
    return c.redirect(`${c.env.SITE_ORIGIN}${ATTEMPT_PATH}${c.req.query("next") === "settings" ? "?next=settings" : ""}`);
  }
  const client = googleClient(c.env);
  if (!client || !c.env.DB) return backToSignIn(c, "unavailable", c.req.query("next"));
  const attempt = newAttempt();
  const next = c.req.query("next") === "settings" ? "settings" : "field-watch";
  setCookie(c, attemptCookie(attempt.state), [attempt.state, attempt.nonce, attempt.verifier, next].join("."), {
    httpOnly: true,
    secure: isHttps(c),
    sameSite: "Lax",
    path: ATTEMPT_PATH,
    maxAge: 600,
  });
  return c.redirect(await authorizationUrl(client, redirectUri(c), attempt));
});

auth.get("/google/callback", async (c) => {
  const client = googleClient(c.env);
  if (!client || !c.env.DB) return backToSignIn(c, "unavailable");
  const [state, nonce, verifier, next] = (getCookie(c, attemptCookie(c.req.query("state") ?? "")) ?? "").split(".");
  // The state must match the browser that started, or someone could sign a visitor into the wrong account.
  if (!state || !nonce || !verifier || c.req.query("state") !== state) return backToSignIn(c, "failed");
  // One attempt, one use.
  deleteCookie(c, attemptCookie(state), { path: ATTEMPT_PATH, secure: isHttps(c) });
  if (c.req.query("error") === "access_denied") return backToSignIn(c, "cancelled", next);
  const code = c.req.query("code");
  if (!code) return backToSignIn(c, "failed", next);
  try {
    const identity = await exchangeCode(client, redirectUri(c), code, { state, nonce, verifier });
    const session = await createSession(c.env.DB, await accountForGoogle(c.env.DB, identity), identity.sub);
    setSessionCookie(c, session.token, session.expiresAt);
  } catch (err) {
    console.error(JSON.stringify({ msg: "google sign-in failed", err: String(err) }));
    return backToSignIn(c, err instanceof EmailConflict ? "conflict" : "failed", next);
  }
  return c.redirect(next === "settings" ? "/#/settings" : "/#/field-watch");
});

auth.post("/logout", async (c) => {
  const token = sessionToken(c);
  if (token) {
    if (!c.env.DB) return c.json({ error: "Couldn't sign out. Try again." }, 503);
    await deleteSession(c.env.DB, token);
  }
  return c.json({ ok: true });
});

auth.get("/me", async (c) => {
  const user = await currentUser(c);
  if (!user) return c.json({ error: "Not signed in." }, 401);
  return c.json({ user: { id: user.id, email: user.email, createdAt: user.createdAt, isAdmin: isAdmin(c.env, user) } });
});
