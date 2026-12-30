// One shared password and a signed cookie. There are no admin accounts.
import { eq, lt } from "drizzle-orm";
import type { Db } from "../db/client.ts";
import { adminLoginAttempts } from "../db/schema.ts";
import { isSameOrigin } from "../session/guest.ts";

export const ADMIN_TTL_MS = 8 * 60 * 60 * 1000;
/** Per address. A limit for the whole site would let one visitor lock the admin out. */
export const LOGIN_LIMITS = { windowMs: 15 * 60 * 1000, attempts: 5 };
const COOKIE_NAME = "__Host-admin";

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

/** One visitor controls a whole IPv6 /64, so its addresses count as one. */
export function clientOf(ip: string | null): string {
  if (!ip?.includes(":")) return ip ?? "unknown";
  const [head = "", tail] = ip.split("::");
  const groups = head ? head.split(":") : [];
  const missing = tail === undefined ? 0 : 8 - groups.length - (tail ? tail.split(":").length : 0);
  return [...groups, ...Array(Math.max(0, missing)).fill("0"), ...(tail?.split(":") ?? [])]
    .slice(0, 4)
    .map((group) => Number.parseInt(group || "0", 16).toString(16))
    .join(":");
}

/**
 * Counts the attempt before looking at the password, in one statement, so parallel guesses cannot
 * pass the limit. A refused attempt is not stored: it neither extends the wait nor costs a write.
 */
async function attemptAllowed(db: Db, ipHash: string, now: number): Promise<boolean> {
  const inserted = await db.$client
    .prepare(
      `INSERT INTO admin_login_attempts (ip_hash, attempted_at)
       SELECT ?1, ?2 WHERE (
         SELECT COUNT(*) FROM admin_login_attempts WHERE ip_hash = ?1 AND attempted_at >= ?3
       ) < ?4`,
    )
    .bind(ipHash, now, now - LOGIN_LIMITS.windowMs, LOGIN_LIMITS.attempts)
    .run();
  return inserted.meta.changes === 1;
}

export type LoginResult = { ok: true; cookie: string } | { ok: false; reason: "wrong" | "limited" };

export async function logIn(
  db: Db,
  { password, ip }: { password: string; ip: string | null },
  secrets: AdminSecrets,
  now: number,
): Promise<LoginResult> {
  const key = await cookieKey(secrets);
  const ipHash = await sign(key, `ip:${clientOf(ip)}`);
  if (!(await attemptAllowed(db, ipHash, now))) {
    return { ok: false, reason: "limited" };
  }
  if (!(await matches(key, password, await sign(key, secrets.ADMIN_PASSWORD)))) {
    return { ok: false, reason: "wrong" };
  }
  // Correct sign-ins do not count, and this is a good moment to drop old rows.
  await db.batch([
    db.delete(adminLoginAttempts).where(eq(adminLoginAttempts.ipHash, ipHash)),
    db
      .delete(adminLoginAttempts)
      .where(lt(adminLoginAttempts.attemptedAt, now - LOGIN_LIMITS.windowMs)),
  ]);
  const expires = String(now + ADMIN_TTL_MS);
  const value = `${expires}.${await sign(key, expires)}`;
  return { ok: true, cookie: cookie(value, ADMIN_TTL_MS / 1000) };
}
