// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LANGUAGE_STORAGE_KEY } from "../i18n";
import { notifySignedOut } from "../auth";
import { Shell } from "../Shell";

let root: Root | undefined;
let account: object | null;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localStorage.clear();
  sessionStorage.clear();
  document.cookie = "ss_signed_in=; Max-Age=0; Path=/";
  account = null;
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) =>
    String(input) === "/api/auth/me" && account ? Response.json({ user: account })
      : String(input) === "/api/auth/logout" ? (account = null, Response.json({ ok: true }))
      : new Response("", { status: String(input) === "/api/auth/me" ? 401 : 503 })));
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
  window.location.hash = "";
  vi.unstubAllGlobals();
});
async function open(hash: string) {
  window.location.hash = hash;
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root!.render(createElement(Shell)));
  await act(async () => {});
}
const content = () => document.querySelector("#content")!;
const google = () => content().querySelector<HTMLAnchorElement>('a[href^="/api/auth/google"]');

it("offers Google as the only way to sign in, and says an account is optional", async () => {
  await open("#/signin");
  expect(google()?.getAttribute("href")).toBe("/api/auth/google");
  expect(google()?.textContent).toBe("Continue with Google");
  expect(content().querySelector("input")).toBeNull();
  expect(content().textContent).toContain("You don't need an account to plan");
  expect(content().querySelector('[role="alert"]')).toBeNull();
});

it("comes back to Settings when sign-in started there", async () => {
  await open("#/settings");
  expect(google()?.getAttribute("href")).toBe("/api/auth/google?next=settings");
});

it.each([
  ["cancelled", "Sign-in was cancelled."],
  ["conflict", "This email is already linked to a different Google account."],
  ["unavailable", "Sign-in isn't set up on this site yet."],
  ["failed", "Google sign-in didn't work. Try again."],
  ["<b>anything else</b>", "Google sign-in didn't work. Try again."],
])("explains the %s result", async (code, message) => {
  await open(`#/signin?error=${encodeURIComponent(code)}`);
  expect(content().querySelector('[role="alert"]')?.textContent).toBe(message);
  expect(google()).not.toBeNull();
});

it("tells a signed-in farmer that Settings belongs to the team, without asking them to sign in again", async () => {
  account = { id: "f", email: "farmer@example.com", createdAt: 1, isAdmin: false };
  await open("#/settings");
  expect(content().querySelector("h1")?.textContent).toBe("Settings");
  expect(content().textContent).toContain("Only the Soil Sense team can use Settings.");
  expect(google()).toBeNull();
  expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).startsWith("/api/admin"))).toBe(false);
});

it("opens Settings for a team admin", async () => {
  account = { id: "a", email: "lead@example.com", createdAt: 1, isAdmin: true };
  await open("#/settings");
  expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url) === "/api/admin/voice-agent")).toBe(true);
});

it("does not flash the sign-in form while the session check is still running", async () => {
  let answer!: (r: Response) => void;
  vi.mocked(fetch).mockImplementation(async (input) => String(input) === "/api/auth/me" ? new Promise<Response>((resolve) => { answer = resolve; }) : new Response("{}", { status: 503 }));
  await open("#/settings");
  expect(google()).toBeNull();
  await act(async () => answer(new Response("{}", { status: 401 })));
  expect(google()).not.toBeNull();
});

it("leaves the sign-in page once signed in", async () => {
  account = { id: "f", email: "farmer@example.com", createdAt: 1, isAdmin: false };
  await open("#/signin");
  expect(window.location.hash).toBe("#/field-watch");
});

const lead = { id: "a", email: "lead@example.com", createdAt: 1, isAdmin: true };
const neighbor = { id: "n", email: "neighbor@example.com", createdAt: 1, isAdmin: false };
const signOutButton = () => document.querySelector<HTMLButtonElement>('button[title="lead@example.com"]');

it("says who is still signed in when switching accounts fails", async () => {
  account = lead;
  await open("#/signin?error=failed");
  expect(window.location.hash).toBe("#/signin?error=failed");
  expect(content().querySelector('[role="alert"]')?.textContent).toBe("Google sign-in didn't work. Try again.");
  expect(content().textContent).toContain("Still signed in: lead@example.com");
  expect(google()).not.toBeNull();
});

it.each([["the network drops", () => Promise.reject(new TypeError("offline"))], ["the server refuses", async () => new Response("{}", { status: 429 })]])("stays signed in and says so when %s during sign-out, then recovers", async (_name, fail) => {
  account = lead;
  await open("#/sources");
  const normal = vi.mocked(fetch).getMockImplementation()!;
  vi.mocked(fetch).mockImplementation((input, init) => String(input) === "/api/auth/logout" ? fail() : normal(input, init));
  await act(async () => signOutButton()!.click());
  expect(signOutButton()).not.toBeNull();
  expect(document.querySelector('[role="alert"]')?.textContent).toBe("Couldn't sign you out. Check your connection and try again.");

  vi.mocked(fetch).mockImplementation((input, init) => normal(input, init));
  await act(async () => signOutButton()!.click());
  expect(signOutButton()).toBeNull();
  expect(document.querySelector('[role="alert"]')).toBeNull();
});

it("closes Settings on return to a tab whose account was switched elsewhere", async () => {
  account = lead;
  await open("#/settings");
  expect(content().querySelector(".settings")).not.toBeNull();
  account = neighbor;
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  expect(content().querySelector(".settings")).toBeNull();
  expect(content().textContent).toContain("Only the Soil Sense team can use Settings.");
});

describe("another tab changes the account", () => {
  const otherTab = (id: string | null) => { const c = new BroadcastChannel("soilsense:account"); c.postMessage(id); return () => c.close(); };
  const settings = () => content().querySelector(".settings");
  const teamOnly = () => expect(content().textContent).toContain("Only the Soil Sense team can use Settings.");

  it("closes Settings without waiting for focus", async () => {
    account = lead;
    await open("#/settings");
    account = neighbor;
    const close = otherTab("n");
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    expect(settings()).toBeNull();
    teamOnly();
    close();
  });

  it("closes Settings while offline, then finds the new account on reconnecting", async () => {
    account = lead;
    await open("#/settings");
    const normal = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockRejectedValue(new TypeError("offline"));
    const close = otherTab("n");
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    expect(settings()).toBeNull();
    vi.mocked(fetch).mockImplementation(normal);
    account = neighbor;
    await act(async () => { window.dispatchEvent(new Event("online")); });
    teamOnly();
    close();
  });

  it("ignores news about the same account, and tells other tabs who is signed in here", async () => {
    const heard: unknown[] = [];
    const listener = new BroadcastChannel("soilsense:account");
    listener.onmessage = (e) => { heard.push((e as MessageEvent).data); };
    account = lead;
    await open("#/settings");
    await act(async () => { await vi.waitFor(() => expect(heard).toEqual(["a"])); });
    const page = settings();
    const calls = vi.mocked(fetch).mock.calls.length;
    listener.postMessage("a");
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    expect(vi.mocked(fetch).mock.calls.length).toBe(calls);
    expect(settings()).toBe(page);
    await act(async () => signOutButton()!.click());
    await vi.waitFor(() => expect(heard).toEqual(["a", { signedOut: "a" }]));
    listener.close();
  });
});

it("rechecks a refused request instead of assuming the session ended", async () => {
  account = lead;
  await open("#/settings");
  const page = content().querySelector(".settings");
  // A late 401 meant for the previous account: this one is still fine.
  await act(async () => notifySignedOut());
  expect(content().querySelector(".settings")).toBe(page);
  account = neighbor;
  await act(async () => notifySignedOut());
  expect(content().textContent).toContain("Only the Soil Sense team can use Settings.");
});

it("shows the newer account if another tab signed in while this sign-out was slow", async () => {
  account = lead;
  await open("#/sources");
  const heard: unknown[] = [];
  const listener = new BroadcastChannel("soilsense:account");
  listener.onmessage = (e) => { heard.push((e as MessageEvent).data); };
  const normal = vi.mocked(fetch).getMockImplementation()!;
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    if (String(input) !== "/api/auth/logout") return normal(input, init);
    account = neighbor;
    return Response.json({ ok: true });
  });
  await act(async () => signOutButton()!.click());
  await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
  expect(document.querySelector('button[title="neighbor@example.com"]')).not.toBeNull();
  // Names who left, so a tab already showing the newer account ignores it.
  expect(heard).toContainEqual({ signedOut: "a" });
  expect(heard).not.toContain(null);
  listener.close();
});

it("clears a failed sign-out message once another tab changes the account", async () => {
  account = lead;
  await open("#/sources");
  const normal = vi.mocked(fetch).getMockImplementation()!;
  vi.mocked(fetch).mockImplementation((input, init) => String(input) === "/api/auth/logout" ? Promise.reject(new TypeError("offline")) : normal(input, init));
  await act(async () => signOutButton()!.click());
  expect(document.querySelector('[role="alert"]')).not.toBeNull();
  account = neighbor;
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  expect(document.querySelector('[role="alert"]')).toBeNull();
});

it("clears an old sign-in error when Sign in is chosen again, and still returns to Settings", async () => {
  await open("#/signin?error=cancelled&next=settings");
  expect(google()?.getAttribute("href")).toBe("/api/auth/google?next=settings");
  await act(async () => { window.location.hash = "#/signin"; window.dispatchEvent(new Event("hashchange")); });
  expect(content().querySelector('[role="alert"]')).toBeNull();
  expect(google()?.getAttribute("href")).toBe("/api/auth/google");
});

it("goes where a signed-in user asks after a failed account switch", async () => {
  account = lead;
  await open("#/signin?error=failed");
  await act(async () => { window.location.hash = "#/settings"; window.dispatchEvent(new Event("hashchange")); });
  expect(window.location.hash).toBe("#/settings");
  expect(content().querySelector(".settings")).not.toBeNull();
});

describe("a sign-out followed by a failed check", () => {
  const chatBox = () => content().querySelector("textarea");
  const tick = () => act(async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); });
  const fail = () => {
    const normal = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (input, init) => String(input) === "/api/auth/me" ? new Response("", { status: 503 }) : normal(input, init));
    return () => vi.mocked(fetch).mockImplementation(normal);
  };
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    document.cookie = "ss_signed_in=1; Path=/";
    account = lead;
  });
  afterEach(() => { vi.useRealTimers(); });

  it("hides that account's chats in other tabs, which recover by themselves", async () => {
    await open("#/scout");
    expect(chatBox()).not.toBeNull();
    const recover = fail();
    const other = new BroadcastChannel("soilsense:account");
    other.postMessage({ signedOut: "a" });
    await tick();
    expect(chatBox()).toBeNull();
    recover();
    account = null;
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(chatBox()).not.toBeNull();
    expect(signOutButton()).toBeNull();
    other.close();
  });

  it("does not open the signed-out chats here while a newer account may be signed in", async () => {
    await open("#/scout");
    const recover = fail();
    await act(async () => signOutButton()!.click());
    await tick();
    expect(chatBox()).toBeNull();
    recover();
    account = neighbor;
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(chatBox()).not.toBeNull();
    expect(document.querySelector('button[title="neighbor@example.com"]')).not.toBeNull();
  });

  it("leaves a tab alone if it shows someone else", async () => {
    await open("#/scout");
    const box = chatBox(), calls = vi.mocked(fetch).mock.calls.length;
    const other = new BroadcastChannel("soilsense:account");
    other.postMessage({ signedOut: "someone-else" });
    await tick();
    expect(chatBox()).toBe(box);
    expect(vi.mocked(fetch).mock.calls.length).toBe(calls);
    other.close();
  });

  it("keeps checking after a failed check even when the account looks known", async () => {
    await open("#/settings");
    const recover = fail();
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    expect(content().querySelector(".settings")).not.toBeNull();
    recover();
    account = neighbor;
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(content().querySelector(".settings")).toBeNull();
  });
});

describe("before the app knows who is signed in", () => {
  const chatBox = () => content().querySelector("textarea");

  it("offers no chat box, so a question cannot land in the signed-out history", async () => {
    let answer!: (r: Response) => void;
    const normal = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation((input, init) => String(input) === "/api/auth/me" ? new Promise<Response>((r) => { answer = r; }) : normal(input, init));
    await open("#/scout");
    expect(chatBox()).toBeNull();
    await act(async () => answer(Response.json({ user: lead })));
    expect(chatBox()).not.toBeNull();
    expect(signOutButton()).not.toBeNull();
  });

  it("keeps waiting if the first check after Google fails, and recovers by itself", async () => {
    account = lead;
    document.cookie = "ss_signed_in=1; Path=/";
    const normal = vi.mocked(fetch).getMockImplementation()!;
    vi.useFakeTimers();
    try {
      vi.mocked(fetch).mockImplementation(async (input, init) => String(input) === "/api/auth/me" ? new Response("", { status: 503 }) : normal(input, init));
      await open("#/scout");
      expect(chatBox()).toBeNull();
      vi.mocked(fetch).mockImplementation(normal);
      await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
      expect(chatBox()).not.toBeNull();
      expect(signOutButton()).not.toBeNull();
    } finally { vi.useRealTimers(); }
  });

  it("lets a visitor who never signed in carry on if the check fails", async () => {
    vi.mocked(fetch).mockImplementation(async () => new Response("", { status: 503 }));
    await open("#/scout");
    expect(chatBox()).not.toBeNull();
  });
});

describe("unsaved Settings edits", () => {
  const settings = (greeting: string, instructions = "Be brief.") => ({ greeting, instructions, tools: {}, languages: { autoDetect: true, enabled: ["en"] } });
  let updatedAt = 1, saveStatus = 200;
  const greeting = () => [...content().querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(".settings textarea, .settings input")].find((el) => /Hello|Howdy/.test(el.value));
  const button = (name: string) => [...content().querySelectorAll("button")].find((b) => b.textContent === name)!;
  async function edit(value: string) {
    const el = greeting()!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")!.set!.call(el, value);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }
  const reopen = async () => { await act(async () => root!.unmount()); document.body.replaceChildren(); await open("#/settings"); await act(async () => {}); };
  beforeEach(() => {
    sessionStorage.clear();
    updatedAt = 1;
    saveStatus = 200;
    account = lead;
    const normal = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      if (String(input) !== "/api/admin/voice-agent") return normal(input, init);
      if (init?.method === "PUT") {
        if (saveStatus === 401) account = null;
        return Response.json(saveStatus === 200 ? { settings: JSON.parse(String(init.body)), updatedAt: ++updatedAt } : { error: "Please sign in." }, { status: saveStatus });
      }
      return Response.json({ settings: settings("Hello"), defaults: settings("Hello"), updatedAt, lockedRules: "", tools: [], languages: [], limits: { greeting: 500, instructions: 5000, toolDescription: 500 }, status: { database: true, gemini: true, twilio: true, mode: "voice agent", model: "m" } });
    });
  });

  it("come back after the session ends during a save", async () => {
    await open("#/settings");
    await edit("Howdy");
    saveStatus = 401;
    await act(async () => button("Save").click());
    expect(google()).not.toBeNull();
    expect(content().textContent).toContain("Sign in again to get back to your unsaved Settings changes.");
    account = lead;
    await reopen();
    expect(greeting()?.value).toBe("Howdy");
    expect(content().textContent).toContain("Your unsaved changes are back. Save to keep them.");
  });

  it("are not shown to a different admin", async () => {
    await open("#/settings");
    await edit("Howdy");
    account = { ...lead, id: "other-admin" };
    await reopen();
    expect(greeting()?.value).toBe("Hello");
  });

  it("do not overwrite settings someone else saved meanwhile", async () => {
    await open("#/settings");
    await edit("Howdy");
    updatedAt = 9;
    await reopen();
    expect(greeting()?.value).toBe("Hello");
    expect(content().textContent).toContain("Settings were changed elsewhere, so your earlier unsaved changes were discarded.");
  });

  it("are forgotten once saved", async () => {
    await open("#/settings");
    await edit("Howdy");
    await act(async () => button("Save").click());
    await reopen();
    expect(greeting()?.value).toBe("Hello"); // what this fake server returns: nothing was restored over it
  });
});

it("closes Settings when the Worker says this account is not an admin", async () => {
  account = lead;
  const normal = vi.mocked(fetch).getMockImplementation()!;
  vi.mocked(fetch).mockImplementation(async (input, init) => {
    if (!String(input).startsWith("/api/admin")) return normal(input, init);
    account = neighbor;
    return Response.json({ error: "Only the Soil Sense team can use Settings." }, { status: 403 });
  });
  await open("#/settings");
  await act(async () => {});
  expect(content().querySelector(".settings")).toBeNull();
});

it("keeps the open page when returning to a tab with the same account or no connection", async () => {
  account = lead;
  await open("#/settings");
  const page = content().querySelector(".settings");
  account = { ...lead };
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  expect(content().querySelector(".settings")).toBe(page);
  vi.mocked(fetch).mockRejectedValue(new TypeError("offline"));
  await act(async () => { window.dispatchEvent(new Event("focus")); });
  expect(content().querySelector(".settings")).toBe(page);
});

it.each([["es", "Continuar con Google", "Se canceló el inicio de sesión."], ["ko", "Google로 계속하기", "로그인이 취소되었습니다."]])("translates sign-in to %s", async (language, button, message) => {
  localStorage.setItem(LANGUAGE_STORAGE_KEY, language);
  await open("#/signin?error=cancelled");
  expect(google()?.textContent).toBe(button);
  expect(content().querySelector('[role="alert"]')?.textContent).toBe(message);
  expect(content().textContent).not.toMatch(/You don't need|We store|Continue with/);
});
