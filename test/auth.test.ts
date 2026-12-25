import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import app from "../src/worker/index";
import type { Env } from "../src/worker/env";

const ctx = { waitUntil: () => {}, passThroughOnException: () => {}, props: {} } as unknown as ExecutionContext;
const SITE = "https://soilsense.test";
const CLIENT_ID = "client-id.apps.googleusercontent.com";

/** Minimal D1 stand-in over Node's built-in SQLite, with the real migrations applied. */
function fakeD1() {
  const sql = new DatabaseSync(":memory:");
  sql.exec("PRAGMA foreign_keys = ON");
  for (const f of readdirSync("migrations").sort()) sql.exec(readFileSync(`migrations/${f}`, "utf8"));
  const stmt = (query: string, args: unknown[] = []) => ({
    bind: (...a: unknown[]) => stmt(query, a),
    first: async () => (sql.prepare(query).get(...(args as never[])) as unknown) ?? null,
    all: async () => ({ results: sql.prepare(query).all(...(args as never[])) }),
    run: async () => {
      sql.prepare(query).run(...(args as never[]));
      return { success: true };
    },
  });
  const db = {
    prepare: (query: string) => stmt(query),
    batch: async (stmts: Array<{ run: () => Promise<unknown> }>) => {
      sql.exec("BEGIN");
      try {
        const out = [];
        for (const s of stmts) out.push(await s.run());
        sql.exec("COMMIT");
        return out;
      } catch (err) {
        sql.exec("ROLLBACK");
        throw err;
      }
    },
  } as unknown as D1Database;
  return { db, sql };
}

type Claims = Record<string, unknown>;
const jwt = (claims: Claims) => `e30.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.signature`;
const cookies = (res: Response) => res.headers.getSetCookie();
const cookie = (res: Response, name: string) => cookies(res).find((c) => c.startsWith(name))?.split(";")[0] ?? "";

let env: Env, sql: DatabaseSync, google: ReturnType<typeof vi.spyOn>;
let claims: Claims, tokenResponse: (() => Response) | undefined;
let ip = 0;

beforeEach(() => {
  const d1 = fakeD1();
  sql = d1.sql;
  ip++;
  env = { DB: d1.db, GOOGLE_CLIENT_ID: CLIENT_ID, GOOGLE_CLIENT_SECRET: "client-secret", ADMIN_EMAILS: "Lead@Example.com, second@example.com" };
  claims = {};
  tokenResponse = undefined;
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  google = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    if (String(input) !== "https://oauth2.googleapis.com/token") throw new Error(`Unexpected request: ${String(input)}`);
    return tokenResponse?.() ?? Response.json({ id_token: jwt(claims) });
  });
});
afterEach(() => vi.restoreAllMocks());

const get = (path: string, cookieHeader = "") =>
  app.request(`${SITE}${path}`, { headers: { Cookie: cookieHeader, "CF-Connecting-IP": `10.0.0.${ip}` } }, env, ctx);

async function start(next = "") {
  const res = await get(`/api/auth/google${next}`);
  return { res, url: new URL(res.headers.get("Location")!), flow: cookie(res, "ss_oauth") };
}
/** The whole round trip: our redirect, Google's callback, our redirect back into the app. */
async function signIn(who: Claims = {}, next = "") {
  const { url, flow } = await start(next);
  claims = {
    iss: "https://accounts.google.com", aud: CLIENT_ID, exp: Math.floor(Date.now() / 1000) + 3600, nonce: url.searchParams.get("nonce"),
    sub: "google-1", email: "farmer@example.com", email_verified: true, ...who,
  };
  const res = await get(`/api/auth/google/callback?code=one-time&state=${url.searchParams.get("state")}`, flow);
  return { res, session: cookie(res, "ss_session"), location: res.headers.get("Location") };
}
const me = async (session: string) => {
  const res = await get("/api/auth/me", session);
  return res.status === 200 ? ((await res.json()) as { user: { id: string; email: string; isAdmin: boolean } }).user : null;
};
const passwordAccount = (id: string, email: string) => {
  sql.prepare("INSERT INTO users (id, email, password_hash, created_at) VALUES (?, ?, 'pbkdf2$old', 1)").run(id, email);
};

describe("starting Google sign-in", () => {
  it("sends the browser to Google with state, nonce and PKCE", async () => {
    const { res, url } = await start();
    expect(res.status).toBe(302);
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    const q = Object.fromEntries(url.searchParams);
    expect(q).toMatchObject({ client_id: CLIENT_ID, response_type: "code", scope: "openid email", redirect_uri: `${SITE}/api/auth/google/callback`, code_challenge_method: "S256" });
    for (const key of ["state", "nonce", "code_challenge"]) expect(q[key]!.length).toBeGreaterThanOrEqual(43);
    const flow = cookies(res).find((c) => c.startsWith("ss_oauth"))!;
    for (const attribute of [/HttpOnly/i, /Secure/i, /SameSite=Lax/i, /Path=\/api\/auth\/google/i, /Max-Age=600/i]) expect(flow).toMatch(attribute);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
  });

  it("returns to the sign-in page if Google is not configured or the database is missing", async () => {
    env.GOOGLE_CLIENT_SECRET = undefined;
    expect((await get("/api/auth/google")).headers.get("Location")).toBe("/#/signin?error=unavailable");
    expect((await get("/api/auth/google?next=settings")).headers.get("Location")).toBe("/#/signin?error=unavailable&next=settings");
    env = { ...env, GOOGLE_CLIENT_SECRET: "client-secret", DB: undefined };
    expect((await get("/api/auth/google")).headers.get("Location")).toBe("/#/signin?error=unavailable");
  });
});

describe("the address sign-in runs on", () => {
  // Google only accepts the registered address, and the site also answers on www, http and workers.dev.
  const at = (url: string) => app.request(url, {}, env, ctx);

  it.each(["https://www.soilsense.test", "http://soilsense.test", "https://soilsense.team.workers.dev"])("moves %s to the registered one before starting", async (origin) => {
    env.SITE_ORIGIN = SITE;
    const res = await at(`${origin}/api/auth/google`);
    expect(res.headers.get("Location")).toBe(`${SITE}/api/auth/google`);
    expect(cookies(res)).toEqual([]);
    expect((await at(`${origin}/api/auth/google?next=settings`)).headers.get("Location")).toBe(`${SITE}/api/auth/google?next=settings`);
  });

  it.each([SITE, "http://localhost:8787", "http://127.0.0.1:8787"])("starts straight away on %s", async (origin) => {
    env.SITE_ORIGIN = SITE;
    const url = new URL((await at(`${origin}/api/auth/google`)).headers.get("Location")!);
    expect(url.origin).toBe("https://accounts.google.com");
    expect(url.searchParams.get("redirect_uri")).toBe(`${origin}/api/auth/google/callback`);
  });

  it("is set for the deployed site only", () => {
    const origin = (config: string) => /^\s*"SITE_ORIGIN"\s*:\s*"([^"]+)"/m.exec(readFileSync(config, "utf8"))?.[1];
    expect(origin("wrangler.jsonc")).toBe("https://soilsense.earth");
    expect(origin("wrangler.offline.jsonc")).toBeUndefined();
  });
});

describe("returning from Google", () => {
  it("creates the account, opens a session and signs out", async () => {
    const { res, session, location } = await signIn({ email: "Farmer@Example.com" });
    expect(location).toBe("/#/field-watch");
    const set = cookies(res).find((c) => c.startsWith("ss_session="))!;
    for (const attribute of [/HttpOnly/i, /Secure/i, /SameSite=Lax/i]) expect(set).toMatch(attribute);
    expect(cookies(res).find((c) => c.startsWith("ss_oauth"))).toMatch(/Max-Age=0/i);
    expect(await me(session)).toMatchObject({ email: "farmer@example.com", isAdmin: false });

    const body = new URLSearchParams(String((google.mock.calls[0]![1] as RequestInit).body));
    expect(Object.fromEntries(body)).toMatchObject({ code: "one-time", client_secret: "client-secret", redirect_uri: `${SITE}/api/auth/google/callback`, grant_type: "authorization_code" });

    const out = await app.request(`${SITE}/api/auth/logout`, { method: "POST", headers: { Cookie: session } }, env, ctx);
    expect(out.status).toBe(200);
    expect(await me(session)).toBeNull();
  });

  it("leaves the cookies alone on sign-out, so a slow one cannot cancel a newer sign-in", async () => {
    const older = (await signIn()).session;
    const newer = (await signIn({ sub: "google-2", email: "neighbor@example.com" })).session;
    const late = await app.request(`${SITE}/api/auth/logout`, { method: "POST", headers: { Cookie: older } }, env, ctx);
    expect(late.status).toBe(200);
    expect(cookies(late)).toEqual([]);
    expect(await me(older)).toBeNull();
    expect(await me(newer)).toMatchObject({ email: "neighbor@example.com" });
  });

  it("does not claim to have signed out when it cannot end the session", async () => {
    const { session } = await signIn();
    const db = env.DB;
    env.DB = undefined;
    const out = () => app.request(`${SITE}/api/auth/logout`, { method: "POST", headers: { Cookie: session } }, env, ctx);
    expect((await out()).status).toBe(503);
    env.DB = db;
    expect((await out()).status).toBe(200);
    expect(await me(session)).toBeNull();
  });

  it("leaves a readable hint that says only that someone signed in", async () => {
    const { res } = await signIn();
    const hint = cookies(res).find((c) => c.startsWith("ss_signed_in="))!;
    expect(hint).toMatch(/^ss_signed_in=1;/);
    expect(hint).not.toMatch(/HttpOnly/i);
  });

  it("proves possession of the PKCE verifier it started with", async () => {
    const { url, flow } = await start();
    claims = { iss: "accounts.google.com", aud: CLIENT_ID, exp: Date.now(), nonce: url.searchParams.get("nonce"), sub: "s", email: "a@b.co", email_verified: "true" };
    await get(`/api/auth/google/callback?code=c&state=${url.searchParams.get("state")}`, flow);
    const verifier = new URLSearchParams(String((google.mock.calls[0]![1] as RequestInit).body)).get("code_verifier")!;
    const digest = Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))).toString("base64url");
    expect(digest).toBe(url.searchParams.get("code_challenge"));
  });

  it("returns to Settings only when sign-in started there", async () => {
    expect((await signIn({}, "?next=settings")).location).toBe("/#/settings");
    expect((await signIn({}, "?next=https://evil.example")).location).toBe("/#/field-watch");
  });

  it("remembers Settings when that attempt is cancelled", async () => {
    const { url, flow } = await start("?next=settings");
    const res = await get(`/api/auth/google/callback?error=access_denied&state=${url.searchParams.get("state")}`, flow);
    expect(res.headers.get("Location")).toBe("/#/signin?error=cancelled&next=settings");
  });

  it("recognizes a returning person by Google ID, even after their email changes", async () => {
    const first = await me((await signIn()).session);
    const second = await me((await signIn({ email: "new@example.com" })).session);
    expect(second).toMatchObject({ id: first!.id, email: "new@example.com" });
    expect(sql.prepare("SELECT COUNT(*) AS n FROM users").get()!.n).toBe(1);
  });

  it.each([
    ["a forged state", (state: string, flow: string) => [`code=c&state=${state.slice(0, -1)}${state.endsWith("A") ? "B" : "A"}`, flow]],
    ["no flow cookie", (state: string) => [`code=c&state=${state}`, ""]],
    ["no code", (state: string, flow: string) => [`state=${state}`, flow]],
  ] as const)("rejects %s without contacting Google", async (_name, build) => {
    const { url, flow } = await start();
    const [query, jar] = build(url.searchParams.get("state")!, flow);
    const res = await get(`/api/auth/google/callback?${query}`, jar);
    expect(res.headers.get("Location")).toBe("/#/signin?error=failed");
    expect(cookie(res, "ss_session")).toBe("");
    expect(google).not.toHaveBeenCalled();
  });

  it.each([["older", false], ["newer", true]])("lets two tabs sign in at once when the %s one finishes first", async (_name, reverse) => {
    const tabs = [await start(), await start()];
    if (reverse) tabs.reverse();
    const jar = tabs.map((t) => t.flow).join("; ");
    for (const { url, flow } of tabs) {
      claims = { iss: "accounts.google.com", aud: CLIENT_ID, exp: Date.now(), nonce: url.searchParams.get("nonce"), sub: "s", email: "a@b.co", email_verified: true };
      const res = await get(`/api/auth/google/callback?code=c&state=${url.searchParams.get("state")}`, jar);
      expect(res.headers.get("Location")).toBe("/#/field-watch");
      // Only its own attempt is spent: the other tab may still be at Google.
      const cleared = cookies(res).filter((c) => /Max-Age=0/i.test(c)).map((c) => c.split("=")[0]);
      expect(cleared).toEqual([flow.split("=")[0]]);
    }
  });

  it("treats declining Google's consent screen as a cancel, not a failure", async () => {
    const { url, flow } = await start();
    const res = await get(`/api/auth/google/callback?error=access_denied&state=${url.searchParams.get("state")}`, flow);
    expect(res.headers.get("Location")).toBe("/#/signin?error=cancelled");
  });

  it.each([
    ["another app's token", { aud: "someone-else" }],
    ["another issuer", { iss: "https://evil.example" }],
    ["an expired token", { exp: 1 }],
    ["a replayed nonce", { nonce: "other" }],
    ["an unverified email", { email_verified: false }],
    ["a missing email", { email: undefined }],
    ["a missing Google ID", { sub: "" }],
  ])("rejects %s", async (_name, bad) => {
    const { session, location } = await signIn(bad);
    expect(location).toBe("/#/signin?error=failed");
    expect(session).toBe("");
    expect(sql.prepare("SELECT COUNT(*) AS n FROM users").get()!.n).toBe(0);
  });

  it.each([
    ["an error", () => Response.json({ error: "invalid_grant" }, { status: 400 })],
    ["a malformed token", () => Response.json({ id_token: "not-a-jwt" })],
    ["no JSON", () => new Response("<html>")],
  ])("handles %s from Google's token endpoint", async (_name, respond) => {
    tokenResponse = respond;
    const { session, location } = await signIn();
    expect(location).toBe("/#/signin?error=failed");
    expect(session).toBe("");
  });
});

describe("accounts created before Google sign-in", () => {
  it("links by verified email, keeps the account ID and ends its old sessions", async () => {
    passwordAccount("old-id", "farmer@example.com");
    sql.prepare("INSERT INTO sessions (id, user_id, created_at, expires_at) VALUES ('old-session', 'old-id', 1, 9999999999999)").run();
    const { session } = await signIn();
    expect(await me(session)).toMatchObject({ id: "old-id" });
    expect(sql.prepare("SELECT id FROM sessions WHERE id = 'old-session'").get()).toBeUndefined();
    expect(sql.prepare("SELECT password_hash FROM users").get()!.password_hash).toBe("");
  });

  it("does not honor a session from an unverified password signup, even with an admin's email", async () => {
    passwordAccount("squatter", "lead@example.com");
    const token = "a".repeat(43);
    const id = Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token))).toString("base64url");
    sql.prepare("INSERT INTO sessions (id, user_id, created_at, expires_at) VALUES (?, 'squatter', 1, 9999999999999)").run(id);
    expect(await me(`ss_session=${token}`)).toBeNull();
    expect((await get("/api/admin/check", `ss_session=${token}`)).status).toBe(401);
  });

  it("never revives a password session, even one the old Worker writes after the account is linked", async () => {
    passwordAccount("old-id", "lead@example.com");
    const token = "b".repeat(43);
    const id = Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token))).toString("base64url");
    await signIn({ email: "lead@example.com", hd: "example.com" });
    sql.prepare("INSERT INTO sessions (id, user_id, created_at, expires_at) VALUES (?, 'old-id', 1, 9999999999999)").run(id);
    expect(await me(`ss_session=${token}`)).toBeNull();
    expect((await get("/api/admin/check", `ss_session=${token}`)).status).toBe(401);
  });

  it("does not let an unlinked signup block someone's changed Google email", async () => {
    const first = await me((await signIn()).session);
    passwordAccount("squatter", "new@example.com");
    expect(await me((await signIn({ email: "new@example.com" })).session)).toMatchObject({ id: first!.id, email: "new@example.com" });
  });

  it("refuses a second Google account with an email already linked to another", async () => {
    await signIn();
    const { session, location } = await signIn({ sub: "google-2" });
    expect(location).toBe("/#/signin?error=conflict");
    expect(session).toBe("");
  });

  it("no longer offers password signup or login", async () => {
    for (const path of ["signup", "login"]) {
      const res = await app.request(`${SITE}/api/auth/${path}`, { method: "POST", body: "{}", headers: { "Content-Type": "application/json" } }, env, ctx);
      expect(res.status).toBe(404);
    }
  });
});

describe("Settings access", () => {
  it("is for listed admins, not everyone with an account", async () => {
    expect((await get("/api/admin/voice-agent")).status).toBe(401);
    const farmer = (await signIn()).session;
    for (const path of ["check", "voice-agent", "calls"]) expect((await get(`/api/admin/${path}`, farmer)).status).toBe(403);
    const lead = (await signIn({ sub: "google-lead", email: "lead@example.com", hd: "example.com" })).session;
    expect(await me(lead)).toMatchObject({ isAdmin: true });
    expect((await get("/api/admin/check", lead)).status).toBe(200);
  });

  it("trusts a listed email only while Google runs that mailbox (Gmail or Workspace)", async () => {
    // Google verified this address once, but another provider may since have given it to someone else.
    const outside = (await signIn({ email: "lead@example.com" })).session;
    expect(await me(outside)).toMatchObject({ email: "lead@example.com", isAdmin: false });
    expect((await get("/api/admin/check", outside)).status).toBe(403);
    // The same person signs in again after the domain joins Workspace, then after it leaves.
    expect(await me((await signIn({ email: "lead@example.com", hd: "example.com" })).session)).toMatchObject({ isAdmin: true });
    expect(await me((await signIn({ email: "lead@example.com" })).session)).toMatchObject({ isAdmin: false });
    env.ADMIN_EMAILS = "someone@gmail.com";
    expect(await me((await signIn({ sub: "g", email: "someone@gmail.com" })).session)).toMatchObject({ isAdmin: true });
  });

  it("ends admin access when the admin's Google email changes to one another account holds", async () => {
    const lead = (await signIn({ sub: "google-lead", email: "lead@example.com", hd: "example.com" })).session;
    await signIn({ sub: "google-2", email: "taken@example.com", hd: "example.com" });
    expect((await signIn({ sub: "google-lead", email: "taken@example.com", hd: "example.com" })).location).toBe("/#/signin?error=conflict");
    expect((await get("/api/admin/check", lead)).status).toBe(403);
  });

  it("has no admins until ADMIN_EMAILS is set, and still accepts the admin token", async () => {
    env.ADMIN_EMAILS = undefined;
    env.ADMIN_TOKEN = "admin-secret";
    const lead = (await signIn({ email: "lead@example.com", hd: "example.com" })).session;
    expect((await get("/api/admin/check", lead)).status).toBe(403);
    const scripted = await app.request(`${SITE}/api/admin/check`, { headers: { Authorization: "Bearer admin-secret" } }, env, ctx);
    expect(scripted.status).toBe(200);
  });
});

it("refuses cross-site posts", async () => {
  const res = await app.request(`${SITE}/api/auth/logout`, { method: "POST", headers: { Origin: "https://evil.example" } }, env, ctx);
  expect(res.status).toBe(403);
});

it("keeps the dashboard public", async () => {
  expect((await get("/api/health")).status).toBe(200);
  // 400 only because London is outside the US: no account was needed to get that far.
  expect((await get("/api/field?lat=51.5&lon=-0.12")).status).toBe(400);
  expect((await get("/api/scout/status")).status).toBe(200);
});
