import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { action as login } from "../../app/routes/admin/login.ts";
import { action as logout } from "../../app/routes/admin/logout.ts";
import { listConversations, messagesToday, toolSummary } from "../../server/admin/activity.ts";
import { ADMIN_TTL_MS, clientOf, isAdmin, LOGIN_LIMITS, logIn } from "../../server/admin/auth.ts";
import {
  adminLoginAttempts,
  appSettings,
  kbDocuments,
  sessions,
  toolEvents,
} from "../../server/db/schema.ts";
import { createDbCatalogStore, ensureRepoCatalog } from "../../server/kb/catalog.ts";
import {
  type DocumentStore,
  deleteDocument,
  listDocuments,
  uploadDocument,
} from "../../server/kb/documents.ts";
import { startNewConversation } from "../../server/session/conversations.ts";
import { DEFAULT_SETTINGS, getSettings, saveSettings } from "../../server/settings.ts";
import { ask, ORIGIN } from "./chat.ts";
import { db, NOW } from "./setup.ts";

const secrets = { SESSION_SECRET: "secret", ADMIN_PASSWORD: "correct horse" };
const enter = (password: string, { ip = "192.0.2.1", now = NOW, use = secrets } = {}) =>
  logIn(db, { password, ip }, use, now);
async function cookieFor(password = secrets.ADMIN_PASSWORD) {
  const result = await enter(password);
  if (!result.ok) throw new Error(result.reason);
  return result.cookie;
}
const visit = (cookie: string) =>
  new Request(`${ORIGIN}/admin`, { headers: { Cookie: cookie.split(";")[0] ?? "" } });

describe("signing in", () => {
  test("gives a cookie that works for eight hours", async () => {
    const cookie = await cookieFor();
    expect(cookie).toMatch(/^__Host-admin=.+; HttpOnly; Secure; SameSite=Strict; Path=\//);
    expect(await isAdmin(visit(cookie), secrets, NOW + ADMIN_TTL_MS - 1)).toBe(true);
    expect(await isAdmin(visit(cookie), secrets, NOW + ADMIN_TTL_MS)).toBe(false);
  });

  test("refuses a missing, changed or outdated cookie", async () => {
    const cookie = await cookieFor();
    const [, expires = "", signature = ""] = /=(\d+)\.([0-9a-f]+)/.exec(cookie) ?? [];
    const works = (value: string, use = secrets) =>
      isAdmin(visit(`__Host-admin=${value}`), use, NOW);
    expect(await works(`${expires}.${signature}`)).toBe(true);
    expect(await works(`${Number(expires) + 1}.${signature}`)).toBe(false);
    expect(await works(`${expires}.${"0".repeat(64)}`)).toBe(false);
    expect(await works(expires)).toBe(false);
    expect(await works("")).toBe(false);
    expect(await works(`${expires}.${signature}`, { ...secrets, SESSION_SECRET: "new" })).toBe(
      false,
    );
    // A new password ends the sessions of the old one.
    expect(await works(`${expires}.${signature}`, { ...secrets, ADMIN_PASSWORD: "new" })).toBe(
      false,
    );
  });

  test("refuses to run without a password", async () => {
    await expect(enter("", { use: { ...secrets, ADMIN_PASSWORD: "" } })).rejects.toThrow("missing");
  });

  test("stops guessing from one address, even in parallel, and lets it try again later", async () => {
    const results = await Promise.all(
      Array.from({ length: LOGIN_LIMITS.attempts + 3 }, () => enter("wrong")),
    );
    const reasons = results.map((result) => (result.ok ? "ok" : result.reason)).sort();
    expect(reasons).toEqual([...Array(3).fill("limited"), ...Array(5).fill("wrong")]);
    // The right password does not help any more, but no other address is affected.
    expect(await enter(secrets.ADMIN_PASSWORD)).toEqual({ ok: false, reason: "limited" });
    expect(await enter(secrets.ADMIN_PASSWORD, { ip: "192.0.2.2" })).toMatchObject({ ok: true });
    // Refused attempts did not extend the wait, and no address is stored in the clear.
    const rows = await db.select().from(adminLoginAttempts);
    expect(rows).toHaveLength(LOGIN_LIMITS.attempts);
    expect(JSON.stringify(rows)).not.toContain("192.0.2");
    const later = NOW + LOGIN_LIMITS.windowMs + 1;
    expect(await enter(secrets.ADMIN_PASSWORD, { now: later })).toMatchObject({ ok: true });
    expect(await db.select().from(adminLoginAttempts)).toEqual([]);
  });

  test("does not count correct sign-ins", async () => {
    for (let i = 0; i < LOGIN_LIMITS.attempts + 2; i++) {
      expect(await enter(secrets.ADMIN_PASSWORD)).toMatchObject({ ok: true });
    }
  });

  test.each([
    ["192.0.2.1", "192.0.2.1"],
    ["2001:db8:1:2:aaaa::1", "2001:db8:1:2"],
    ["2001:0db8:1:2::", "2001:db8:1:2"],
    ["2001:db8::1", "2001:db8:0:0"],
    ["::1", "0:0:0:0"],
    [null, "unknown"],
  ])("counts %s as %s", (ip, client) => {
    expect(clientOf(ip)).toBe(client);
  });
});

const pages = import.meta.glob<{
  loader?: (args: object) => Promise<unknown>;
  action?: (args: object) => Promise<unknown>;
}>(["../../app/routes/admin/*.tsx", "!../../app/routes/admin/parts.tsx"], { eager: true });

test.each(Object.entries(pages))("%s answers 401 without a sign-in", async (_, page) => {
  const url = `${ORIGIN}/admin`;
  const args = { params: { id: "alice" } };
  expect(page.loader).toBeDefined();
  await expect(page.loader?.({ ...args, request: new Request(url) })).rejects.toMatchObject({
    status: 401,
  });
  if (page.action) {
    const request = new Request(url, { method: "POST", headers: { Origin: ORIGIN } });
    await expect(page.action({ ...args, request })).rejects.toMatchObject({ status: 401 });
  }
});

describe("signed in", () => {
  const signIn = async () => {
    const result = await enter(env.ADMIN_PASSWORD, { use: env, now: Date.now() });
    return result.ok ? (result.cookie.split(";")[0] ?? "") : "";
  };
  const page = (name: string) => pages[`../../app/routes/admin/${name}.tsx`];

  test("a conversation can be read, and an unknown one is not created", async () => {
    await ask("alice", "biletlerim");
    const request = new Request(`${ORIGIN}/admin`, { headers: { Cookie: await signIn() } });
    expect(
      await page("conversation")?.loader?.({ request, params: { id: "alice" } }),
    ).toMatchObject({
      entries: [
        { kind: "text", role: "user", text: "biletlerim" },
        { kind: "tool", name: "list_my_bookings" },
        { kind: "text", role: "assistant" },
      ],
    });
    await expect(
      page("conversation")?.loader?.({ request, params: { id: "nobody" } }),
    ).rejects.toMatchObject({ status: 404 });
  });

  test("another site can neither sign in nor sign out", async () => {
    const forged = () => {
      const body = new URLSearchParams({ password: env.ADMIN_PASSWORD });
      const headers = { Origin: "https://evil.test" };
      return { request: new Request(`${ORIGIN}/admin/login`, { method: "POST", headers, body }) };
    };
    await expect(login(forged() as never)).rejects.toMatchObject({ status: 403 });
    expect(() => logout(forged() as never)).toThrow(expect.objectContaining({ status: 403 }));
  });

  test("the tool page does not send session IDs to the browser", async () => {
    await ask("alice", "biletlerim");
    const request = new Request(`${ORIGIN}/admin`, { headers: { Cookie: await signIn() } });
    const shown = JSON.stringify(await page("tools")?.loader?.({ request, params: {} }));
    expect(shown).toContain("list_my_bookings");
    expect(shown).not.toContain("alice");
  });

  test("lists old and new conversations separately and strips both IDs from tools", async () => {
    await ask("alice", "biletlerim");
    const rotated = await startNewConversation(db, "alice", Date.now());
    expect(rotated.ok).toBe(true);
    if (!rotated.ok) return;
    const secondId = rotated.data.conversationId;
    await ask("alice", "bagaj");

    const list = await listConversations(db);
    expect(list).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "alice", toolCalls: 1, failures: 0 }),
        expect.objectContaining({ id: secondId, toolCalls: 1, failures: 1 }),
      ]),
    );
    expect(await messagesToday(db, Date.now())).toBe(2);

    const request = new Request(`${ORIGIN}/admin`, { headers: { Cookie: await signIn() } });
    const oldView = await page("conversation")?.loader?.({ request, params: { id: "alice" } });
    const newView = await page("conversation")?.loader?.({ request, params: { id: secondId } });
    expect(JSON.stringify(oldView)).toContain("biletlerim");
    expect(JSON.stringify(oldView)).not.toContain("bagaj");
    expect(JSON.stringify(newView)).toContain("bagaj");
    expect(JSON.stringify(newView)).not.toContain("biletlerim");

    const toolsShown = JSON.stringify(await page("tools")?.loader?.({ request, params: {} }));
    expect(toolsShown).not.toContain("alice");
    expect(toolsShown).not.toContain(secondId);
  });

  test("lists legacy pre-migration sessions and counts legacy tool events", async () => {
    await db
      .update(sessions)
      .set({ activeConversationId: null, messageCount: 2, countDate: "2027-01-10" })
      .where(eq(sessions.id, "bob"));
    await db.insert(toolEvents).values({
      sessionId: "bob",
      conversationId: null,
      tool: "list_my_bookings",
      ok: false,
      code: "INTERNAL_ERROR",
      durationMs: 12,
      createdAt: NOW,
    });
    const list = await listConversations(db);
    expect(list).toEqual(
      expect.arrayContaining([expect.objectContaining({ id: "bob", toolCalls: 1, failures: 1 })]),
    );
  });

  test("another site cannot send a form", async () => {
    const request = new Request(`${ORIGIN}/admin/settings`, {
      method: "POST",
      headers: { Cookie: await signIn(), Origin: "https://evil.test" },
    });
    await expect(page("settings")?.action?.({ request, params: {} })).rejects.toMatchObject({
      status: 403,
    });
  });
});

describe("settings", () => {
  test("fall back to the defaults for missing and unusable values", async () => {
    expect(await getSettings(db)).toEqual(DEFAULT_SETTINGS);
    const changed = { ...DEFAULT_SETTINGS, perSession: 7, extraPrompt: "Duyuru" };
    await saveSettings(db, changed);
    expect(await getSettings(db)).toEqual(changed);
    await db.update(appSettings).set({ value: "gpt-x" }).where(eq(appSettings.key, "model"));
    await db.update(appSettings).set({ value: "-1" }).where(eq(appSettings.key, "perSession"));
    expect(await getSettings(db)).toEqual({ ...DEFAULT_SETTINGS, extraPrompt: "Duyuru" });
  });

  test("change the assistant from the next message on", async () => {
    await saveSettings(db, { ...DEFAULT_SETTINGS, perSession: 1, extraPrompt: "Grev var." });
    expect((await ask("alice", "ayarlar")).text).toContain("Grev var.");
    expect((await ask("alice", "merhaba")).frames).toContain("SESSION_LIMIT_REACHED");
  });
});

describe("dynamic knowledge catalog", () => {
  test("seeds the 12 default repo documents and gates uploads on ready status", async () => {
    const first = await ask("alice", "katalog");
    expect(first.text).toContain("<knowledge_catalog>");
    expect(first.text).toContain("Bagaj kuralları");
    expect(first.text).toContain("İstanbul Havalimanı (İGA)");
    const repoRows = await db.select().from(kbDocuments);
    expect(repoRows).toHaveLength(12);

    // An upload still indexing must not appear in <knowledge_catalog> (Decision 2A).
    await db.insert(kbDocuments).values({
      key: "yaz-kampanyasi.pdf",
      aiSearchId: "ai-1",
      title: "Yaz Kampanyası",
      summary: "2027 yaz dönemi indirim koşulları.",
      contentHash: "hash1",
      source: "upload",
      status: "indexing",
      updatedAt: NOW,
    });
    const whileIndexing = await ask("alice", "katalog");
    expect(whileIndexing.text).not.toContain("Yaz Kampanyası");

    // Once marked ready, it appears dynamically without changing code or prompt.
    await db
      .update(kbDocuments)
      .set({ status: "ready" })
      .where(eq(kbDocuments.key, "yaz-kampanyasi.pdf"));
    const onceReady = await ask("alice", "katalog");
    expect(onceReady.text).toContain("- Yaz Kampanyası: 2027 yaz dönemi indirim koşulları.");

    // Deleting the D1 row removes it from the catalog immediately.
    await db.delete(kbDocuments).where(eq(kbDocuments.key, "yaz-kampanyasi.pdf"));
    const afterDelete = await ask("alice", "katalog");
    expect(afterDelete.text).not.toContain("Yaz Kampanyası");

    // Failed uploads must not appear in <knowledge_catalog> (Decision 2A).
    await db.insert(kbDocuments).values({
      key: "hatali.pdf",
      aiSearchId: "ai-err",
      title: "Hatalı Belge",
      summary: "İndekslenemeyen belge.",
      contentHash: "hash-err",
      source: "upload",
      status: "failed",
      updatedAt: NOW,
    });
    expect((await ask("alice", "katalog")).text).not.toContain("Hatalı Belge");
  });

  test("ensureRepoCatalog preserves indexing/failed status when contentHash matches", async () => {
    await ensureRepoCatalog(db, NOW);
    await db
      .update(kbDocuments)
      .set({ status: "failed", aiSearchId: "repo-ai-1" })
      .where(eq(kbDocuments.key, "repo--bagaj.md"));
    await ensureRepoCatalog(db, NOW + 1_000);
    const row = await db
      .select()
      .from(kbDocuments)
      .where(eq(kbDocuments.key, "repo--bagaj.md"))
      .get();
    expect(row).toMatchObject({ status: "failed", aiSearchId: "repo-ai-1" });
  });

  test("runs upload, list, SUMMARY_FAILED rejection and delete against real D1", async () => {
    const items = new Map<string, { id: string; key: string; status: string }>();
    const store: DocumentStore = {
      items: {
        list: async () => ({ result: [...items.values()] }),
        upload: async (name) => {
          items.set("u1", { id: "u1", key: name, status: "queued" });
          return { id: "u1" };
        },
        get: (id) => ({
          info: async () => {
            const item = items.get(id);
            if (!item) throw new Error("missing");
            return item;
          },
        }),
        delete: async (id) => {
          items.delete(id);
        },
      },
    };
    const catalog = createDbCatalogStore(db);

    const rejected = await uploadDocument(
      store,
      catalog,
      new File(["x"], "reddedilen.md"),
      async () => {
        throw new Error("quota");
      },
      NOW,
    );
    expect(rejected).toMatchObject({ ok: false, code: "SUMMARY_FAILED" });
    expect(await catalog.getByKey("reddedilen.md")).toBeUndefined();
    expect(items.size).toBe(0);

    const uploaded = await uploadDocument(
      store,
      catalog,
      new File(["# VIP Salon\n\nDinlenme alanı."], "vip-salon.md"),
      async () => ({ title: "VIP Salon", summary: "Dinlenme alanı giriş kuralları." }),
      NOW,
    );
    expect(uploaded).toMatchObject({ ok: true, data: { name: "vip-salon.md" } });
    expect((await ask("alice", "katalog")).text).not.toContain("VIP Salon");

    items.set("u1", { id: "u1", key: "vip-salon.md", status: "completed" });
    const listed = await listDocuments(store, catalog, NOW + 5);
    expect(listed.find((doc) => doc.name === "vip-salon.md")).toMatchObject({
      status: "ready",
      summary: "Dinlenme alanı giriş kuralları.",
    });
    expect((await ask("alice", "katalog")).text).toContain("VIP Salon");

    expect(await deleteDocument(store, catalog, "u1")).toEqual({ ok: true, data: null });
    expect(await catalog.getByKey("vip-salon.md")).toBeUndefined();
    expect((await ask("alice", "katalog")).text).not.toContain("VIP Salon");
  });
});

test("the overview counts conversations, messages and tool results", async () => {
  await ask("alice", "biletlerim");
  await ask("alice", "bagaj");
  // bob has a session but wrote nothing.
  expect(await listConversations(db)).toMatchObject([{ id: "alice", toolCalls: 2, failures: 1 }]);
  expect(await messagesToday(db, Date.now())).toBe(2);
  expect(await toolSummary(db)).toEqual(
    expect.arrayContaining([
      { tool: "list_my_bookings", calls: 1, failures: 0, averageMs: expect.any(Number) },
      { tool: "search_knowledge", calls: 1, failures: 1, averageMs: expect.any(Number) },
    ]),
  );
});
