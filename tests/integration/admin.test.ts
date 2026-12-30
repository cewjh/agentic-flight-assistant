import { env } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { listConversations, messagesToday, toolSummary } from "../../server/admin/activity.ts";
import { ADMIN_TTL_MS, isAdmin, LOGIN_LIMITS, logIn } from "../../server/admin/auth.ts";
import { adminLoginAttempts, appSettings } from "../../server/db/schema.ts";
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
      Array.from({ length: LOGIN_LIMITS.perIp + 3 }, () => enter("wrong")),
    );
    expect(results.filter((r) => !r.ok && r.reason === "wrong").length).toBeLessThanOrEqual(
      LOGIN_LIMITS.perIp,
    );
    // The right password does not help any more, other addresses are not affected.
    expect(await enter(secrets.ADMIN_PASSWORD)).toEqual({ ok: false, reason: "limited" });
    expect(await enter(secrets.ADMIN_PASSWORD, { ip: "192.0.2.2" })).toMatchObject({ ok: true });
    const later = NOW + LOGIN_LIMITS.windowMs + 1;
    expect(await enter(secrets.ADMIN_PASSWORD, { now: later })).toMatchObject({ ok: true });
    // No address is stored in the clear, and old attempts are gone.
    const rows = await db.select().from(adminLoginAttempts);
    expect(JSON.stringify(rows)).not.toContain("192.0.2");
    expect(rows).toHaveLength(2);
  });

  test("stops guessing from many addresses", async () => {
    for (let i = 0; i < LOGIN_LIMITS.total; i++) await enter("wrong", { ip: `198.51.100.${i}` });
    expect(await enter("wrong", { ip: "203.0.113.1" })).toEqual({ ok: false, reason: "limited" });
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

  test("another site cannot send a form", async () => {
    const request = new Request(`${ORIGIN}/admin/ayarlar`, {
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
