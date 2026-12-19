import { describe, expect, it } from "vitest";
import {
  checkCode,
  dailyCode,
  endOfLocalDay,
  hasSession,
  isBlocked,
  localDate,
  registerFailure,
  sessionCookie,
} from "../src/access";
import { env } from "./helpers";

const SECRET = "secreto";

function withCookie(setCookie: string): Request {
  return new Request("https://taqueria.test/sesion", { headers: { Cookie: setCookie.split(";")[0] } });
}

describe("código del día", () => {
  it("la fecha es la de Monterrey, no la UTC", () => {
    // 3 AM UTC del 19 = 9 PM del 18 en Monterrey.
    expect(localDate(new Date("2026-12-19T03:00:00Z"))).toBe("2026-12-18");
    expect(localDate(new Date("2026-12-19T06:00:00Z"))).toBe("2026-12-19");
  });

  it("son 6 dígitos, iguales todo el día y distintos al siguiente", async () => {
    const today = await dailyCode(SECRET, "2026-12-18");
    expect(today).toMatch(/^\d{6}$/);
    expect(await dailyCode(SECRET, "2026-12-18")).toBe(today);
    expect(await dailyCode(SECRET, "2026-12-19")).not.toBe(today);
    expect(await dailyCode("otro", "2026-12-18")).not.toBe(today);
  });

  it("cambia a la medianoche local", async () => {
    const code = await dailyCode(SECRET, "2026-12-18");
    expect(await checkCode(SECRET, code, new Date("2026-12-19T05:59:00Z"))).toBe(true);
    expect(await checkCode(SECRET, code, new Date("2026-12-19T06:00:00Z"))).toBe(false);
  });
});

describe("cookie de sesión", () => {
  it("vence a la medianoche de Monterrey", () => {
    expect(endOfLocalDay("2026-12-18").toISOString()).toBe("2026-12-19T06:00:00.000Z");
  });

  it("es HttpOnly, Secure y SameSite=Strict, y solo vale el mismo día", async () => {
    const day = new Date("2026-12-18T20:00:00Z");
    const cookie = await sessionCookie(SECRET, day);
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("Secure");
    expect(cookie).toContain("SameSite=Strict");
    expect(await hasSession(withCookie(cookie), SECRET, day)).toBe(true);
    expect(await hasSession(withCookie(cookie), SECRET, new Date("2026-12-19T07:00:00Z"))).toBe(false);
    expect(await hasSession(withCookie(cookie), "otro", day)).toBe(false);
  });

  it("una cookie con la firma cambiada no sirve", async () => {
    const day = new Date("2026-12-18T20:00:00Z");
    const forged = `cocina=2026-12-18.${"0".repeat(64)}`;
    expect(await hasSession(withCookie(forged), SECRET, day)).toBe(false);
  });
});

describe("tope de intentos", () => {
  it("5 fallos bloquean la IP 15 minutos", async () => {
    const now = Date.now();
    for (let i = 0; i < 4; i++) await registerFailure(env.DB, "1.2.3.4", now);
    expect(await isBlocked(env.DB, "1.2.3.4", now)).toBe(false);
    await registerFailure(env.DB, "1.2.3.4", now);
    expect(await isBlocked(env.DB, "1.2.3.4", now)).toBe(true);
    expect(await isBlocked(env.DB, "5.6.7.8", now)).toBe(false);
    expect(await isBlocked(env.DB, "1.2.3.4", now + 15 * 60 * 1000 + 1)).toBe(false);
  });
});
