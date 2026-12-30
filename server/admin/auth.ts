// One shared password and a signed cookie. There are no admin accounts.
import { and, count, eq, gte, lt } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { adminLoginAttempts } from "../db/schema.ts";
import { isSameOrigin } from "../session/guest.ts";

export const ADMIN_TTL_MS = 8 * 60 * 60 * 1000;
export const LOGIN_LIMITS = { windowMs: 15 * 60 * 1000, perIp: 5, total: 50 };
const COOKIE_NAME = "__Host-admin";
/** All addresses together count under this name. */
const EVERYONE = "*";

export type AdminSecrets = { SESSION_SECRET: string; ADMIN_PASSWORD: string };

const bytes = (text: string) => new TextEncoder().encode(text);
const toHex = (buffer: ArrayBuffer) =>
  Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, "0")).join("");

async function hmacKey(secret: string) {
  if (!secret) throw new Error("A secret for the admin panel is missing.");
  return await crypto.subtle.importKey(
    "raw",
    bytes(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}
const sign = async (key: CryptoKey, text: string) =>
  toHex(await crypto.subtle.sign("HMAC", key, bytes(text)));

/** `verify` compares in constant time, which a plain `===` does not. */
async function matches(key: CryptoKey, text: string, signature: string): Promise<boolean> {
  if (!/^[0-9a-f]{64}$/.test(signature)) return false;
  const raw = Uint8Array.from(signature.match(/../g) ?? [], (hex) => Number.parseInt(hex, 16));
  return await crypto.subtle.verify("HMAC", key, raw, bytes(text));
}

/** The password is part of the key, so changing it ends every open admin session. */
async function cookieKey({ SESSION_SECRET, ADMIN_PASSWORD }: AdminSecrets) {
  if (!SESSION_SECRET || !ADMIN_PASSWORD) {
    throw new Error("A secret for the admin panel is missing.");
  }
  return await hmacKey(`admin:${SESSION_SECRET}:${ADMIN_PASSWORD}`);
}

const cookie = (value: string, maxAge: number) =>
  `${COOKIE_NAME}=${value}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${maxAge}`;
export const adminLogoutCookie = () => cookie("", 0);

export async function isAdmin(
  request: Request,
  secrets: AdminSecrets,
  now: number,
): Promise<boolean> {
  const value = request.headers
    .get("Cookie")
    ?.split(";")
    .map((part) => part.trim().split("="))
    .find(([name]) => name === COOKIE_NAME)?.[1];
  const [expires, signature] = value?.split(".") ?? [];
  if (!expires || !signature || !/^\d{13}$/.test(expires) || Number(expires) <= now) return false;
  return await matches(await cookieKey(secrets), expires, signature);
}

/** Every admin loader and action starts with this. Page loaders run in parallel, so none is safe alone. */
export async function requireAdmin(
  request: Request,
  secrets: AdminSecrets,
  now: number,
): Promise<void> {
  if (!(await isAdmin(request, secrets, now))) throw new Response("Unauthorized", { status: 401 });
  if (request.method !== "GET" && !isSameOrigin(request)) {
    throw new Response("Forbidden", { status: 403 });
  }
}

/** Counts the attempt before looking at the password, so parallel guesses cannot pass the limit. */
async function attemptAllowed(db: Db, ipHash: string, now: number): Promise<boolean> {
  const since = now - LOGIN_LIMITS.windowMs;
  const rows = [ipHash, EVERYONE].map((hash) => ({ ipHash: hash, attemptedAt: now }));
  await db.batch([
    db.delete(adminLoginAttempts).where(lt(adminLoginAttempts.attemptedAt, since)),
    db.insert(adminLoginAttempts).values(rows),
  ]);
  const attempts = async (hash: string) => {
    const recent = and(
      eq(adminLoginAttempts.ipHash, hash),
      gte(adminLoginAttempts.attemptedAt, since),
    );
    const row = await db.select({ n: count() }).from(adminLoginAttempts).where(recent).get();
    return row?.n ?? 0;
  };
  return (
    (await attempts(ipHash)) <= LOGIN_LIMITS.perIp &&
    (await attempts(EVERYONE)) <= LOGIN_LIMITS.total
  );
}

export type LoginResult = { ok: true; cookie: string } | { ok: false; reason: "wrong" | "limited" };

export async function logIn(
  db: Db,
  { password, ip }: { password: string; ip: string | null },
  secrets: AdminSecrets,
  now: number,
): Promise<LoginResult> {
  const key = await cookieKey(secrets);
  if (!(await attemptAllowed(db, await sign(key, `ip:${ip ?? "unknown"}`), now))) {
    return { ok: false, reason: "limited" };
  }
  if (!(await matches(key, password, await sign(key, secrets.ADMIN_PASSWORD)))) {
    return { ok: false, reason: "wrong" };
  }
  const expires = String(now + ADMIN_TTL_MS);
  const value = `${expires}.${await sign(key, expires)}`;
  return { ok: true, cookie: cookie(value, ADMIN_TTL_MS / 1000) };
}
