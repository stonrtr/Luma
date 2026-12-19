// Accounts: email + password (scrypt), session cookie, per-user daily limits.
import "server-only";
import { randomBytes, scrypt as _scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { db } from "../db";

const scrypt = promisify(_scrypt) as (p: string, s: Buffer, n: number) => Promise<Buffer>;
const COOKIE = "sid";
const SESSION_DAYS = 90;

export type AuthUser = { id: string; email: string; name: string; tgChatId: string | null };

export async function hashPassword(pw: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(pw, salt, 64);
  return `s1$${salt.toString("hex")}$${key.toString("hex")}`;
}

export async function verifyPassword(pw: string, stored: string): Promise<boolean> {
  const [v, saltHex, keyHex] = stored.split("$");
  if (v !== "s1" || !saltHex || !keyHex) return false;
  const key = await scrypt(pw, Buffer.from(saltHex, "hex"), 64);
  const want = Buffer.from(keyHex, "hex");
  return want.length === key.length && timingSafeEqual(want, key);
}

function cookieOf(req: Request, name: string): string {
  const raw = req.headers.get("cookie") || "";
  for (const part of raw.split(/;\s*/)) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i) === name) return decodeURIComponent(part.slice(i + 1));
  }
  return "";
}

function isHttps(req: Request): boolean {
  const proto = req.headers.get("x-forwarded-proto") || new URL(req.url).protocol.replace(":", "");
  return proto === "https";
}

export async function createSession(req: Request, userId: string): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 864e5);
  await db.session.create({ data: { token, userId, expiresAt } });
  return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${isHttps(req) ? "; Secure" : ""}`;
}

export function clearCookie(req: Request): string {
  return `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${isHttps(req) ? "; Secure" : ""}`;
}

export async function getUser(req: Request): Promise<AuthUser | null> {
  const token = cookieOf(req, COOKIE);
  if (!token) return null;
  const s = await db.session.findUnique({ where: { token }, include: { user: true } });
  if (!s || s.expiresAt.getTime() < Date.now()) return null;
  const u = s.user;
  return { id: u.id, email: u.email, name: u.name, tgChatId: u.tgChatId };
}

export async function endSession(req: Request): Promise<void> {
  const token = cookieOf(req, COOKIE);
  if (token) await db.session.deleteMany({ where: { token } });
}

export const unauthorized = () => Response.json({ error: "auth" }, { status: 401 });

// --- Daily limits ------------------------------------------------------------
export const LIMITS = {
  ai: Math.max(1, parseInt(process.env.AI_DAILY_LIMIT || "200", 10) || 200),
  tts: Math.max(1, parseInt(process.env.TTS_DAILY_LIMIT || "400", 10) || 400),
};
const today = () => new Date().toISOString().slice(0, 10);

/** Count one use. Returns false (and counts nothing) when today's limit is reached. */
export async function takeQuota(userId: string, kind: "ai" | "tts"): Promise<boolean> {
  const day = today();
  const row = await db.usage.upsert({ where: { userId_day: { userId, day } }, create: { userId, day }, update: {} });
  if (row[kind] >= LIMITS[kind]) return false;
  await db.usage.update({ where: { userId_day: { userId, day } }, data: kind === "ai" ? { ai: { increment: 1 } } : { tts: { increment: 1 } } });
  return true;
}

export async function usageToday(userId: string): Promise<{ ai: number; tts: number }> {
  const r = await db.usage.findUnique({ where: { userId_day: { userId, day: today() } } });
  return { ai: r?.ai ?? 0, tts: r?.tts ?? 0 };
}

export const limitReached = () => Response.json({ error: "daily_limit" }, { status: 429 });
