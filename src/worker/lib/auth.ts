// Accounts and sessions. People prove who they are with Google (lib/google.ts); there are no passwords.
//
// Sessions: a 32-byte random token lives only in an HttpOnly cookie. D1 stores its SHA-256 hash,
//   so a leaked database cannot be used to sign in.

import type { Context } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import type { Env } from "../env";
import type { GoogleIdentity } from "./google";

export const SESSION_COOKIE = "ss_session";
export const SESSION_DAYS = 30;

export interface User {
  id: string;
  email: string;
  /** Google runs this mailbox, so the address still belongs to this person. */
  emailTrusted: boolean;
  createdAt: number;
}

// ---------- tokens ----------

function toB64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
export function randomToken(): string {
  return toB64Url(crypto.getRandomValues(new Uint8Array(32)));
}
export async function sha256B64Url(s: string): Promise<string> {
  return toB64Url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))));
}

// ---------- accounts ----------

/** This email already belongs to a different Google account. */
export class EmailConflict extends Error {
  override message = "Email already belongs to another Google account";
}

/** Find, link or create the account for a verified Google identity, and return its ID. */
export async function accountForGoogle(db: D1Database, { sub, email, emailTrusted }: GoogleIdentity): Promise<string> {
  const trusted = emailTrusted ? 1 : 0;
  const bySub = () => db.prepare("SELECT id FROM users WHERE google_sub = ?1").bind(sub).first<{ id: string }>();
  const known = await bySub();
  if (known) {
    await updateEmail(db, known.id, email, trusted);
    return known.id;
  }

  // An account from the old password form. Nobody ever verified its email, so whoever made it loses access:
  // userForToken only accepts sessions opened by the account's Google ID.
  const linked = await db
    .prepare("UPDATE users SET google_sub = ?1, email_trusted = ?2, password_hash = '' WHERE email = ?3 AND google_sub IS NULL RETURNING id")
    .bind(sub, trusted, email)
    .first<{ id: string }>();
  if (linked) return linked.id;

  const created = await db
    .prepare("INSERT INTO users (id, email, password_hash, created_at, google_sub, email_trusted) VALUES (?1, ?2, '', ?3, ?4, ?5) ON CONFLICT DO NOTHING RETURNING id")
    .bind(crypto.randomUUID(), email, Date.now(), sub, trusted)
    .first<{ id: string }>();
  // Nothing inserted: either this person's other tab just created the account, or the email is taken.
  const id = created?.id ?? (await bySub())?.id;
  if (!id) throw new EmailConflict();
  return id;
}

async function updateEmail(db: D1Database, id: string, email: string, trusted: number): Promise<void> {
  try {
    await db.batch([
      // An unverified signup must not hold on to an address Google says is this person's.
      db.prepare("DELETE FROM users WHERE email = ?1 AND google_sub IS NULL").bind(email),
      db.prepare("UPDATE users SET email = ?1, email_trusted = ?2 WHERE id = ?3").bind(email, trusted, id),
    ]);
  } catch (err) {
    if (!/UNIQUE/i.test(String(err))) throw err;
    // Google no longer gives this person the address we have on file, so it must not keep granting team access.
    await db.prepare("UPDATE users SET email_trusted = 0 WHERE id = ?1").bind(id).run();
    throw new EmailConflict();
  }
}

/** Team members who may use Settings: the comma-separated ADMIN_EMAILS. Nobody, if it is not set.
 *  An address at another provider can change hands while the old owner's Google account keeps it, so it does not count. */
export function isAdmin(env: Env, user: User): boolean {
  return user.emailTrusted && (env.ADMIN_EMAILS ?? "").split(",").some((email) => email.trim().toLowerCase() === user.email.toLowerCase());
}

// ---------- sessions ----------

export async function createSession(db: D1Database, userId: string, googleSub: string): Promise<{ token: string; expiresAt: number }> {
  const token = randomToken();
  const now = Date.now();
  const expiresAt = now + SESSION_DAYS * 86_400_000;
  await db.batch([
    db.prepare("DELETE FROM sessions WHERE user_id = ?1 AND (expires_at < ?2 OR google_sub IS NULL)").bind(userId, now),
    db.prepare("INSERT INTO sessions (id, user_id, created_at, expires_at, google_sub) VALUES (?1, ?2, ?3, ?4, ?5)").bind(await sha256B64Url(token), userId, now, expiresAt, googleSub),
  ]);
  return { token, expiresAt };
}

export async function userForToken(db: D1Database, token: string): Promise<User | null> {
  const row = await db
    .prepare("SELECT u.id, u.email, u.email_trusted, u.created_at FROM sessions s JOIN users u ON u.id = s.user_id AND u.google_sub = s.google_sub WHERE s.id = ?1 AND s.expires_at > ?2")
    .bind(await sha256B64Url(token), Date.now())
    .first<{ id: string; email: string; email_trusted: number; created_at: number }>();
  return row ? { id: row.id, email: row.email, emailTrusted: row.email_trusted === 1, createdAt: row.created_at } : null;
}

export async function deleteSession(db: D1Database, token: string): Promise<void> {
  await db.prepare("DELETE FROM sessions WHERE id = ?1").bind(await sha256B64Url(token)).run();
}

// ---------- cookies ----------

export const isHttps = (c: Context) => new URL(c.req.url).protocol === "https:";

/** There is no matching "clear": sign-out ends the session in D1, which makes the cookie useless. Clearing it too
 *  would let a slow sign-out in one tab wipe the cookie of a newer sign-in in another. */
export function setSessionCookie(c: Context, token: string, expiresAt: number) {
  const options = { secure: isHttps(c), sameSite: "Lax", path: "/", expires: new Date(expiresAt) } as const;
  setCookie(c, SESSION_COOKIE, token, { ...options, httpOnly: true });
  // Readable by the page, and grants nothing: if the session check fails, it should wait rather than assume a visitor.
  setCookie(c, "ss_signed_in", "1", options);
}

export function sessionToken(c: Context): string | undefined {
  const t = getCookie(c, SESSION_COOKIE);
  return t && /^[A-Za-z0-9_-]{20,100}$/.test(t) ? t : undefined;
}

/** The signed-in user for this request, or null. Cached on the context. */
export async function currentUser(c: Context<{ Bindings: Env; Variables: { user?: User | null } }>): Promise<User | null> {
  const cached = c.get("user");
  if (cached !== undefined) return cached;
  const token = sessionToken(c);
  const user = token && c.env.DB ? await userForToken(c.env.DB, token) : null;
  c.set("user", user);
  return user;
}
