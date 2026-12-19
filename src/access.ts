// Seguridad del tablero: código del día y cookie que duran la jornada del local
// (por default de 6 AM a 5:59 AM), no el día de calendario: si el local cierra a las
// 2 AM, la tablet no se queda sin sesión a medianoche.
import { businessDate, businessDayRange, DEFAULT_START_HOUR, localDate } from "./time";

export { localDate };

export const MAX_FAILURES = 5;
export const BLOCK_MS = 15 * 60 * 1000;
export const COOKIE_NAME = "cocina";

async function hmac(secret: string, message: string): Promise<Uint8Array> {
  if (!secret) throw new Error("Falta CODE_SECRET: sin él no hay código del día.");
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

/** 6 dígitos que salen del secreto y la jornada. No se guarda; cambia solo al empezar la jornada. */
export async function dailyCode(secret: string, date = businessDate(DEFAULT_START_HOUR)): Promise<string> {
  const bytes = await hmac(secret, `codigo:${date}`);
  const number = new DataView(bytes.buffer).getUint32(0) % 1_000_000;
  return String(number).padStart(6, "0");
}

export async function checkCode(secret: string, code: string, startHour: number, now = Date.now()): Promise<boolean> {
  return sameText(code.trim(), await dailyCode(secret, businessDate(startHour, now)));
}

/** Cookie firmada que vence cuando termina la jornada. */
export async function sessionCookie(secret: string, startHour: number, now = Date.now()): Promise<string> {
  const date = businessDate(startHour, now);
  const value = `${date}.${hex(await hmac(secret, `cookie:${date}`))}`;
  const expires = new Date(businessDayRange(date, startHour)[1]).toUTCString();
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

/** La cookie sirve solo si es de la jornada actual y la firma cuadra. */
export async function hasSession(request: Request, secret: string, startHour: number, now = Date.now()): Promise<boolean> {
  const value = readCookie(request, COOKIE_NAME);
  if (!value) return false;
  const [date, signature] = value.split(".");
  if (date !== businessDate(startHour, now) || !signature) return false;
  return sameText(signature, hex(await hmac(secret, `cookie:${date}`)));
}

// ─── Tope de intentos ────────────────────────────────────────────────────────

/**
 * Cuenta el intento ANTES de revisar el código, en una sola escritura atómica: así ni
 * mandando muchos a la vez se revisan más de 5. El sexto queda bloqueado 15 minutos.
 * Un acierto borra la cuenta (clearFailures). La llave es la IP para el código de la
 * tablet, o "tg:<id>" para los códigos de invitación que se escriben en Telegram.
 */
export async function registerAttempt(db: D1Database, ip: string, now = Date.now()): Promise<{ blocked: boolean }> {
  const row = await db
    .prepare(
      `INSERT INTO login_attempts (ip, failures, blocked_until) VALUES (?, 1, NULL)
       ON CONFLICT (ip) DO UPDATE SET
         failures = CASE WHEN blocked_until IS NOT NULL AND blocked_until <= ? THEN 1 ELSE failures + 1 END,
         blocked_until = CASE WHEN blocked_until IS NOT NULL AND blocked_until <= ? THEN NULL ELSE blocked_until END
       RETURNING failures, blocked_until`,
    )
    .bind(ip, now, now)
    .first<{ failures: number; blocked_until: number | null }>();
  if (row!.blocked_until && row!.blocked_until > now) return { blocked: true };
  if (row!.failures > MAX_FAILURES) {
    await db.prepare("UPDATE login_attempts SET blocked_until = ? WHERE ip = ?").bind(now + BLOCK_MS, ip).run();
    return { blocked: true };
  }
  return { blocked: false };
}

export async function clearFailures(db: D1Database, ip: string): Promise<void> {
  await db.prepare("DELETE FROM login_attempts WHERE ip = ?").bind(ip).run();
}
