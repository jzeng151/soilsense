// Admin API for the dashboard's Settings page: edit the phone voice agent and review call activity.
// Anyone can have an account, so signing in is not enough: the email must be in ADMIN_EMAILS.
// Scripts can use `Authorization: Bearer <ADMIN_TOKEN>` if that secret is set.

import { Hono } from "hono";
import { aiUsage } from "../lib/ai";
import { currentUser, isAdmin } from "../lib/auth";
import { isLiveDemoOn, liveRoom, setLiveDemo } from "../live/publish";
import type { AppEnv } from "./auth";
import {
  defaultVoiceSettings,
  LANGUAGES,
  LIMITS,
  LOCKED_RULES,
  loadVoiceSettings,
  normalizeVoiceSettings,
  resetVoiceSettings,
  saveVoiceSettings,
  VOICE_TOOLS,
} from "../voiceSettings";

export const admin = new Hono<AppEnv>();

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

admin.use("*", async (c, next) => {
  c.header("Cache-Control", "no-store");
  const given = (c.req.header("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (c.env.ADMIN_TOKEN && given && safeEqual(given, c.env.ADMIN_TOKEN)) return next();
  const user = await currentUser(c);
  if (!user) return c.json({ error: "Please sign in." }, 401);
  // 403, not 401: the dashboard treats 401 as an ended session and would sign them out.
  if (!isAdmin(c.env, user)) return c.json({ error: "Only the Soil Sense team can use Settings." }, 403);
  return next();
});

const migrationHint = (err: unknown) =>
  /no such table/i.test(String(err)) ? "The database is missing the settings tables. Run: npm run db:migrate:remote (or db:migrate:local)." : "Database error.";

admin.get("/ai-usage", async (c) => {
  const given = (c.req.header("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!c.env.ADMIN_TOKEN || !safeEqual(given, c.env.ADMIN_TOKEN)) return c.json({ error: "Admin token required" }, 401);
  try { return c.json(await aiUsage(c.env.DB)); }
  catch { return c.json({ error: "AI usage unavailable" }, 503); }
});

admin.get("/check", (c) => c.json({ ok: true }));

admin.get("/voice-agent", async (c) => {
  const s = await loadVoiceSettings(c.env.DB);
  const { updatedAt, ...settings } = s;
  return c.json({
    settings,
    updatedAt,
    defaults: defaultVoiceSettings(),
    lockedRules: LOCKED_RULES,
    tools: VOICE_TOOLS,
    languages: LANGUAGES,
    limits: LIMITS,
    status: {
      database: Boolean(c.env.DB),
      gemini: Boolean(c.env.GEMINI_API_KEY),
      twilio: Boolean(c.env.TWILIO_ACCOUNT_SID && c.env.TWILIO_AUTH_TOKEN),
      mode: c.env.VOICE_MODE === "ivr" ? "keypad menu (VOICE_MODE=ivr)" : "voice agent",
      model: c.env.VOICE_MODEL || "gemini-3.5-flash-lite",
    },
  });
});

admin.put("/voice-agent", async (c) => {
  if (!c.env.DB) return c.json({ error: "No database configured." }, 503);
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid JSON" }, 400);
  }
  let settings;
  try {
    settings = normalizeVoiceSettings(body);
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }
  try {
    const updatedAt = await saveVoiceSettings(c.env.DB, settings);
    return c.json({ settings, updatedAt });
  } catch (err) {
    return c.json({ error: migrationHint(err) }, 500);
  }
});

admin.post("/voice-agent/reset", async (c) => {
  if (!c.env.DB) return c.json({ error: "No database configured." }, 503);
  try {
    await resetVoiceSettings(c.env.DB);
  } catch (err) {
    return c.json({ error: migrationHint(err) }, 500);
  }
  return c.json({ settings: defaultVoiceSettings(), updatedAt: null });
});

admin.get("/calls", async (c) => {
  if (!c.env.DB) return c.json({ calls: [] });
  const limit = Math.min(100, Math.max(1, Number(c.req.query("limit") ?? 30)));
  try {
    const { results } = await c.env.DB.prepare(
      `SELECT v.call_sid AS callSid,
              MIN(v.created_at) AS startedAt,
              MAX(v.created_at) AS lastAt,
              SUM(v.kind = 'caller') AS turns,
              SUM(v.kind = 'tool') AS toolCalls,
              SUM(v.kind = 'error' OR (v.kind = 'tool' AND v.ok = 0)) AS problems,
              MAX(CASE WHEN v.kind = 'session_start' THEN v.detail END) AS startDetail,
              MAX(v.kind = 'session_end') AS ended,
              (SELECT p.place FROM plan_log p WHERE p.call_sid = v.call_sid ORDER BY p.created_at DESC LIMIT 1) AS place,
              (SELECT p.top_plan FROM plan_log p WHERE p.call_sid = v.call_sid ORDER BY p.created_at DESC LIMIT 1) AS topPlan
         FROM voice_events v
        GROUP BY v.call_sid
        ORDER BY startedAt DESC
        LIMIT ?1`,
    )
      .bind(limit)
      .all<Record<string, unknown>>();
    return c.json({
      calls: results.map((r) => {
        let caller: string | null = null;
        try {
          caller = (JSON.parse(String(r.startDetail ?? "{}")) as { caller?: string }).caller ?? null;
        } catch {
          // ignore
        }
        const { startDetail: _drop, ...rest } = r;
        return { ...rest, caller, ended: Boolean(r.ended) };
      }),
    });
  } catch (err) {
    return c.json({ error: migrationHint(err) }, 500);
  }
});

admin.get("/calls/:sid", async (c) => {
  if (!c.env.DB) return c.json({ events: [] });
  try {
    const { results } = await c.env.DB.prepare(
      "SELECT id, created_at AS at, kind, name, detail, duration_ms AS durationMs, ok FROM voice_events WHERE call_sid = ?1 ORDER BY id ASC LIMIT 500",
    )
      .bind(c.req.param("sid"))
      .all();
    return c.json({ events: results });
  } catch (err) {
    return c.json({ error: migrationHint(err) }, 500);
  }
});

// Live screen (#/live) demo mode: while on, phone calls are shown publicly in real time.
admin.get("/live-demo", async (c) => c.json({ on: await isLiveDemoOn(c.env.DB), available: Boolean(c.env.LIVE_ROOM) }));

admin.put("/live-demo", async (c) => {
  if (!c.env.DB) return c.json({ error: "No database configured." }, 503);
  const body = (await c.req.json().catch(() => ({}))) as { on?: unknown };
  if (typeof body.on !== "boolean") return c.json({ error: "on must be true or false" }, 400);
  try {
    await setLiveDemo(c.env.DB, body.on);
  } catch (err) {
    return c.json({ error: migrationHint(err) }, 500);
  }
  return c.json({ on: body.on });
});

/** Empty the live screen (e.g. before a demo). */
admin.post("/live-demo/clear", async (c) => {
  const room = liveRoom(c.env);
  if (room) await room.clear();
  return c.json({ ok: true });
});
