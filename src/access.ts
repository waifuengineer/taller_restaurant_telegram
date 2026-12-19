// Seguridad del tablero: código del día y cookie que vence a la medianoche de Monterrey.
import { TIME_ZONE } from "./env";

export const MAX_FAILURES = 5;
export const BLOCK_MS = 15 * 60 * 1000;
export const COOKIE_NAME = "cocina";

/** "2026-12-18" en la hora de Monterrey. */
export function localDate(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

async function hmac(secret: string, message: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message)));
}

function hex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** 6 dígitos que salen del secreto y la fecha. No se guarda; cambia solo cada día. */
export async function dailyCode(secret: string, date = localDate()): Promise<string> {
  const bytes = await hmac(secret, `codigo:${date}`);
  const number = new DataView(bytes.buffer).getUint32(0) % 1_000_000;
  return String(number).padStart(6, "0");
}

export async function checkCode(secret: string, code: string, now = new Date()): Promise<boolean> {
  return sameText(code.trim(), await dailyCode(secret, localDate(now)));
}

/** Medianoche de Monterrey que termina el día `date`. Monterrey es UTC-6 sin horario de verano. */
export function endOfLocalDay(date: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1, 6, 0, 0));
}

export async function sessionCookie(secret: string, now = new Date()): Promise<string> {
  const date = localDate(now);
  const value = `${date}.${hex(await hmac(secret, `cookie:${date}`))}`;
  const expires = endOfLocalDay(date).toUTCString();
  return `${COOKIE_NAME}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Expires=${expires}`;
}

function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("Cookie") ?? "";
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=");
  }
  return null;
}

/** La cookie sirve solo si es de hoy y la firma cuadra. */
export async function hasSession(request: Request, secret: string, now = new Date()): Promise<boolean> {
  const value = readCookie(request, COOKIE_NAME);
  if (!value) return false;
  const [date, signature] = value.split(".");
  if (date !== localDate(now) || !signature) return false;
  return sameText(signature, hex(await hmac(secret, `cookie:${date}`)));
}

// ─── Tope de intentos ────────────────────────────────────────────────────────

export async function isBlocked(db: D1Database, ip: string, now = Date.now()): Promise<boolean> {
  const row = await db
    .prepare("SELECT blocked_until FROM login_attempts WHERE ip = ?")
    .bind(ip)
    .first<{ blocked_until: number | null }>();
  return !!row?.blocked_until && row.blocked_until > now;
}

/** Suma un fallo; al quinto bloquea la IP 15 minutos y vuelve a contar desde cero. */
export async function registerFailure(db: D1Database, ip: string, now = Date.now()): Promise<void> {
  await db
    .prepare(
      `INSERT INTO login_attempts (ip, failures, blocked_until) VALUES (?, 1, NULL)
       ON CONFLICT (ip) DO UPDATE SET failures = failures + 1`,
    )
    .bind(ip)
    .run();
  await db
    .prepare("UPDATE login_attempts SET failures = 0, blocked_until = ? WHERE ip = ? AND failures >= ?")
    .bind(now + BLOCK_MS, ip, MAX_FAILURES)
    .run();
}

export async function clearFailures(db: D1Database, ip: string): Promise<void> {
  await db.prepare("DELETE FROM login_attempts WHERE ip = ?").bind(ip).run();
}
