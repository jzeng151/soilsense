// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MyFieldsContent, MyFieldsPanel, MY_FIELDS_KEY, readMyFields } from "./MyFieldsPanel";
import { LANGUAGE_STORAGE_KEY, LanguageProvider } from "../i18n";
import type { FieldBoundary } from "../../../src/shared/fields";
const fixture: FieldBoundary = { id: "csb:constructed-ui-test", source: "usda-csb", name: "Test field", areaAcres: 20, centroid: { lat: 38.1, lon: -100.7 }, polygon: [[[-100.71,38.10],[-100.70,38.10],[-100.70,38.11],[-100.71,38.10]]], provenance: { product: "constructed test fixture", version: "test", url: "https://example.invalid/fixture", retrieved: "2026-11-15" } };
const id = (n: number) => `u_${String(n).padStart(32, "a")}`;
let root: Root, host: HTMLDivElement;
async function render(content: ReturnType<typeof createElement>) { await act(async () => { root.render(createElement(LanguageProvider, null, content)); }); }
async function click(text: string, scope: Element = host) { const b = [...scope.querySelectorAll("button")].find(b => b.textContent === text)!; expect(b).toBeTruthy(); await act(async () => { b.click(); }); }
const second = { ...fixture, name: "Second field", id: `${fixture.id}-second` };
const names = (scope: Element) => [...scope.querySelectorAll(".my-fields-list h3")].map(h => h.textContent);
async function notifyStorage(key: string | null) {
  await act(async () => {
    window.dispatchEvent(new StorageEvent("storage", { key, storageArea: localStorage, newValue: key && localStorage.getItem(key) }));
  });
}
function blockWrites() {
  const storage = localStorage;
  vi.stubGlobal("localStorage", {
    getItem: storage.getItem.bind(storage),
    setItem() { throw new Error("storage full"); },
  });
  return () => vi.stubGlobal("localStorage", storage);
}
function deferRequest() {
  let finish!: (response: Response) => void;
  vi.mocked(fetch).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  return (response: Response) => finish(response);
}
function mockFields() {
  let registered = 0;
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url.endsWith("/register")) return Response.json({ agentFieldId: id(++registered) });
    return Response.json(url.endsWith("/watch") ? { settings: { enabled: false } } : { runs: [] });
  }));
}
beforeEach(() => {
  localStorage.clear();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
describe("My fields client", () => {
  it("hides all controls when discovery is disabled or unavailable", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ enabled: false }))));
    await render(createElement(MyFieldsPanel, { fields: [fixture] }));
    expect(host.textContent).toBe("");
  });
  it("renders and registers a fixture, persists the capability, confirms crop and defaults recurrence off", async () => {
    const calls: { url: string; method?: string; body?: string }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method, body: init?.body as string });
      return new Response(JSON.stringify(url.endsWith("register") ? { agentFieldId: id(1), capability: id(1) } : url.endsWith("watch") ? { settings: { enabled: false } } : { runs: [] }));
    }));
    await render(createElement(MyFieldsContent, { fields: [fixture] }));
    await click("Add selected field");
    expect(readMyFields()).toEqual([{ agentFieldId: id(1), name: "Test field", fieldId: fixture.id, acres: 20 }]);
    const registration = calls.find(c => c.url.endsWith("register"))!;
    expect(JSON.parse(registration.body!)).toEqual({ field: fixture, watchedCrop: "corn" });
    expect(host.textContent).toContain("Enable weekly watch");
    await click("Schedule field check");
    expect(calls.some(c => c.url.endsWith("/check") && c.method === "POST" && c.body === '{"mode":"live"}')).toBe(true);
    await click("Enable weekly watch");
    expect(calls.some(c => c.url.endsWith("/watch") && c.method === "PUT" && c.body === '{"enabled":true}')).toBe(true);
    await click("Remove field"); await click("Delete and forget");
    expect(calls.some(c => c.url === `/api/fields/${id(1)}` && c.method === "DELETE")).toBe(true);
    expect(readMyFields()).toEqual([]);
  });
  it("keeps Explore mounted without restoring a field removed in Field Watch", async () => {
    mockFields();
    const workspace = (field: FieldBoundary, watching: boolean) => createElement("div", null,
      createElement(MyFieldsContent, { fields: [field] }),
      watching && createElement(MyFieldsContent, { fields: [] }));
    await render(workspace(fixture, false));
    await click("Add selected field");
    await render(workspace(fixture, true));
    const panels = host.querySelectorAll(".my-fields");
    const explore = panels[0]!, watch = panels[1]!;
    expect(names(watch)).toEqual([fixture.name]);
    await click("Remove field", watch);
    await click("Delete and forget", watch);
    expect(readMyFields()).toHaveLength(0);
    expect.soft(names(explore)).toEqual([]);
    await render(workspace(second, false));
    await click("Add selected field");
    expect(readMyFields().map(f => f.name)).toEqual([second.name]);
  });
  it("refreshes from current storage on another tab's write, remove and clear", async () => {
    mockFields();
    await render(createElement(MyFieldsContent, { fields: [fixture] }));
    const row = { agentFieldId: id(1), fieldId: fixture.id, name: fixture.name, acres: 20 };
    const add = host.querySelector("button")!;
    for (const key of [MY_FIELDS_KEY, null]) {
      localStorage.setItem(MY_FIELDS_KEY, JSON.stringify([row]));
      await notifyStorage(MY_FIELDS_KEY);
      expect(names(host)).toEqual([fixture.name]);
      expect(add.disabled).toBe(true);
      if (key === null) localStorage.clear(); else localStorage.removeItem(key);
      await notifyStorage(key);
      expect(names(host)).toEqual([]);
      expect(add.disabled).toBe(false);
    }
  });
  it("never rewrites stale fields during storage preflight or registration completion", async () => {
    mockFields();
    const row = { agentFieldId: id(1), fieldId: fixture.id, name: fixture.name, acres: 20 };
    localStorage.setItem(MY_FIELDS_KEY, JSON.stringify([row]));
    await render(createElement(MyFieldsContent, { fields: [second] }));
    // This tab hasn't received the removal event yet.
    localStorage.removeItem(MY_FIELDS_KEY);
    const finish = deferRequest();
    await click("Add selected field");
    expect.soft(readMyFields().map(f => f.name)).toEqual([]);
    localStorage.setItem(MY_FIELDS_KEY, JSON.stringify([{ ...row, agentFieldId: id(3), name: "Replacement" }]));
    await act(async () => { finish(Response.json({ agentFieldId: id(2) })); });
    expect(readMyFields().map(f => f.name)).toEqual(["Replacement", second.name]);
    expect(names(host)).toEqual(["Replacement", second.name]);
  });
  it("preserves a new registration when an earlier deletion completes", async () => {
    mockFields();
    await render(createElement(MyFieldsContent, { fields: [fixture] }));
    await click("Add selected field");
    await render(createElement(MyFieldsContent, { fields: [second] }));
    await click("Remove field");
    const finish = deferRequest();
    await click("Delete and forget");
    await click("Add selected field");
    expect(names(host)).toEqual([fixture.name, second.name]);
    await act(async () => { finish(Response.json({ deleted: true })); });
    expect(readMyFields().map(f => f.name)).toEqual([second.name]);
    expect(names(host)).toEqual([second.name]);
  });
  it.each(["full", "duplicate"])("keeps the winning tab's records if registration finishes after a %s list", async reason => {
    mockFields();
    await render(createElement(MyFieldsContent, { fields: [fixture] }));
    const finish = deferRequest();
    await click("Add selected field");
    const rows = Array.from({ length: reason === "full" ? 10 : 1 }, (_, n) => ({
      agentFieldId: id(n), name: `Field ${n}`, fieldId: reason === "full" ? `csb:${n}` : fixture.id, acres: 20,
    }));
    localStorage.setItem(MY_FIELDS_KEY, JSON.stringify(rows));
    await act(async () => { finish(Response.json({ agentFieldId: id(11) })); });
    expect(JSON.parse(localStorage.getItem(MY_FIELDS_KEY)!).length).toBe(rows.length);
    expect(names(host)).toEqual(rows.map(row => row.name));
    const deletes = vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === "DELETE");
    expect(deletes.length).toBe(1);
    expect(deletes[0]![0] === `/api/fields/${id(11)}`).toBe(true);
  });
  it("retains a losing registration for explicit removal when automatic cleanup fails", async () => {
    mockFields();
    await render(createElement(MyFieldsContent, { fields: [fixture] }));
    const finish = deferRequest();
    await click("Add selected field");
    const winner = { agentFieldId: id(2), fieldId: fixture.id, name: fixture.name, acres: 20 };
    localStorage.setItem(MY_FIELDS_KEY, JSON.stringify([winner]));
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ error: "fields disabled" }, { status: 404 }));
    await act(async () => { finish(Response.json({ agentFieldId: id(3) })); });
    expect(names(host)).toEqual([fixture.name, fixture.name]);
    const pending = host.querySelector(".my-fields-row [role=alert]")!.closest("li")!;
    expect(pending.querySelector<HTMLButtonElement>("[aria-pressed]")!.disabled).toBe(true);
    await click("Remove field", pending);
    await click("Delete and forget", pending);
    expect(vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === "DELETE").map(([url]) => url))
      .toEqual([`/api/fields/${id(3)}`, `/api/fields/${id(3)}`]);
    expect(names(host)).toEqual([fixture.name]);
    expect(readMyFields()).toEqual([winner]);
    expect(host.querySelector("[role=alert]")).toBeNull();
  });
  it("does not store or use a malformed registration response", async () => {
    mockFields();
    await render(createElement(MyFieldsContent, { fields: [fixture] }));
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ agentFieldId: [id(1)] }));
    await click("Add selected field");
    expect(vi.mocked(fetch).mock.calls.length).toBe(1);
    expect(names(host)).toEqual([]);
    expect(host.textContent).toContain("Field request failed. Try again.");
  });
  it("does not register when storage is unavailable", async () => {
    mockFields();
    await render(createElement(MyFieldsContent, { fields: [fixture] }));
    blockWrites();
    await click("Add selected field");
    expect(vi.mocked(fetch).mock.calls.length).toBe(0);
    expect(host.textContent).toContain("Field request failed. Try again.");
  });
  it.each(["add", "delete"])("retains the in-memory %s across a failed write and recovery", async operation => {
    mockFields();
    await render(createElement(MyFieldsContent, { fields: [fixture] }));
    if (operation === "delete") {
      await click("Add selected field");
      await click("Remove field");
    }
    const finish = deferRequest();
    await click(operation === "delete" ? "Delete and forget" : "Add selected field");
    const restore = blockWrites();
    await act(async () => { finish(Response.json(operation === "delete" ? { deleted: true } : { agentFieldId: id(3) })); });
    const expected = operation === "delete" ? [] : [fixture.name];
    expect(names(host)).toEqual(expected);
    expect(host.textContent).toContain("Browser storage failed");
    restore();
    // Another tab edited the durable list before our next successful write.
    const other = { agentFieldId: id(4), fieldId: "csb:other", name: "Other field", acres: 20 };
    localStorage.setItem(MY_FIELDS_KEY, JSON.stringify([...readMyFields(), other]));
    await notifyStorage(MY_FIELDS_KEY);
    expect(names(host)).toEqual([other.name, ...expected]);
    expect(host.textContent).toContain("Browser storage failed");
    await render(createElement(MyFieldsContent, { fields: [second] }));
    await click("Add selected field");
    expect(readMyFields().map(f => f.name)).toEqual([other.name, ...expected, second.name]);
    expect(host.textContent).not.toContain("Browser storage failed");
    if (operation === "add") {
      await click("Enable weekly watch", host.querySelectorAll(".my-fields-row")[1]!);
      expect(fetch).toHaveBeenCalledWith(`/api/fieldwatch/agent/${id(3)}/watch`, expect.objectContaining({ method: "PUT" }));
    }
  });
  it.each(["duplicate", "full"])("keeps a failed save removable and watch off across a %s list", async reason => {
    mockFields();
    await render(createElement(MyFieldsContent, { fields: [fixture] }));
    const finish = deferRequest();
    await click("Add selected field");
    const restore = blockWrites();
    await act(async () => { finish(Response.json({ agentFieldId: id(20) })); });
    restore();
    expect(readMyFields()).toEqual([]);
    expect.soft(host.querySelector<HTMLButtonElement>("[aria-pressed]")!.disabled).toBe(true);
    await click("Enable weekly watch");
    expect.soft(vi.mocked(fetch).mock.calls.some(([, init]) => init?.method === "PUT")).toBe(false);

    const rows = Array.from({ length: reason === "full" ? 10 : 1 }, (_, n) => ({
      agentFieldId: id(n + 2), name: `Other ${n}`, fieldId: reason === "full" ? `csb:${n}` : fixture.id, acres: 20,
    }));
    localStorage.setItem(MY_FIELDS_KEY, JSON.stringify(rows));
    await notifyStorage(MY_FIELDS_KEY);
    expect.soft(names(host)).toEqual([...rows.map(row => row.name), fixture.name]);
    await render(createElement(MyFieldsContent, { fields: [second] }));
    await click("Add selected field");
    if (reason === "duplicate") rows.push({ agentFieldId: id(1), name: second.name, fieldId: second.id, acres: 20 });
    expect(JSON.parse(localStorage.getItem(MY_FIELDS_KEY)!)).toEqual(rows);
    expect.soft(host.textContent).toContain("Browser storage failed");
    expect.soft(names(host)).toContain(fixture.name);
    expect(vi.mocked(fetch).mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(false);

    const pending = [...host.querySelectorAll(".my-fields-row")].find(row => row.querySelector("h3")?.textContent === fixture.name)!;
    expect(pending).toBeTruthy();
    await click("Remove field", pending);
    await click("Delete and forget", pending);
    expect(fetch).toHaveBeenCalledWith(`/api/fields/${id(20)}`, expect.objectContaining({ method: "DELETE" }));
    expect(names(host)).toEqual(rows.map(row => row.name));
    expect(readMyFields()).toEqual(rows);
    expect(host.textContent).not.toContain("Browser storage failed");
  });
  it("enforces the advisory browser limit and validates stored records", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify(url.endsWith("watch") ? { settings: { enabled: false } } : { runs: [] }))));
    localStorage.setItem(MY_FIELDS_KEY, JSON.stringify(Array.from({ length: 11 }, (_, n) => ({ agentFieldId: id(n), name: `Field ${n}`, fieldId: `csb:${n}`, acres: n + 1 }))));
    expect(readMyFields()).toHaveLength(10);
    await render(createElement(MyFieldsContent, { fields: [fixture] }));
    expect([...host.querySelectorAll("button")].find(b => b.textContent === "Add selected field")!.disabled).toBe(true);
    localStorage.setItem(MY_FIELDS_KEY, '[{"agentFieldId":"bad"}]'); expect(readMyFields()).toEqual([]);
    localStorage.setItem(MY_FIELDS_KEY, '{bad'); expect(readMyFields()).toEqual([]);
  });
  it("renders Spanish controls and warnings", async () => {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, "es");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ enabled: true }))));
    await render(createElement(MyFieldsPanel, { fields: [fixture] }));
    expect(host.textContent).toContain("Mis parcelas");
    expect(host.textContent).toContain("Añadir parcela seleccionada");
    expect(host.textContent).toContain("no parcelas de propiedad");
  });
  it("does not forget a live watch when server deletion fails", async () => {
    localStorage.setItem(MY_FIELDS_KEY, JSON.stringify([{ agentFieldId: id(1), name: "Test field", fieldId: fixture.id, acres: 20 }]));
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => init?.method === "DELETE" ? new Response('{"error":"fields disabled"}', { status: 404 }) : new Response(JSON.stringify(url.endsWith("watch") ? { settings: { enabled: false } } : { runs: [] }))));
    await render(createElement(MyFieldsContent, { fields: [] }));
    await click("Remove field"); await click("Delete and forget");
    expect(readMyFields()).toHaveLength(1);
    expect(host.textContent).toContain("Field request failed. Try again.");
  });
});
