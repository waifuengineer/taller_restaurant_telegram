import { describe, expect, it } from "vitest";
import { checkCode, dailyCode, hasSession, localDate, registerAttempt, sessionCookie } from "../src/access";
import { startHourOf } from "../src/time";
import { env } from "./helpers";

const SECRET = "secreto";
const at = (iso: string) => Date.parse(iso);

function withCookie(setCookie: string): Request {
  return new Request("https://taqueria.test/sesion", { headers: { Cookie: setCookie.split(";")[0] } });
}

describe("código del día", () => {
  it("la fecha es la de Monterrey, no la UTC", () => {
    // 3 AM UTC del 19 = 9 PM del 18 en Monterrey.
    expect(localDate(new Date("2026-12-19T03:00:00Z"))).toBe("2026-12-18");
    expect(localDate(new Date("2026-12-19T06:00:00Z"))).toBe("2026-12-19");
  });

  it("son 6 dígitos, iguales toda la jornada y distintos a la siguiente", async () => {
    const today = await dailyCode(SECRET, "2026-12-18");
    expect(today).toMatch(/^\d{6}$/);
    expect(await dailyCode(SECRET, "2026-12-18")).toBe(today);
    expect(await dailyCode(SECRET, "2026-12-19")).not.toBe(today);
    expect(await dailyCode("otro", "2026-12-18")).not.toBe(today);
  });

  it("sigue valiendo después de medianoche y cambia al empezar la jornada (6 AM)", async () => {
    const code = await dailyCode(SECRET, "2026-12-18");
    expect(await checkCode(SECRET, code, 6, at("2026-12-19T07:00:00Z"))).toBe(true); // 1 AM del 19
    expect(await checkCode(SECRET, code, 6, at("2026-12-19T11:59:00Z"))).toBe(true); // 5:59 AM
    expect(await checkCode(SECRET, code, 6, at("2026-12-19T12:00:00Z"))).toBe(false); // 6 AM
  });

  it("sin CODE_SECRET no hay código (no se adivina con una llave vacía)", async () => {
    await expect(dailyCode("", "2026-12-18")).rejects.toThrow(/CODE_SECRET/);
  });

  it("una hora de jornada mal escrita usa las 6", () => {
    expect(startHourOf({ BUSINESS_DAY_START_HOUR: "seis" })).toBe(6);
    expect(startHourOf({ BUSINESS_DAY_START_HOUR: "25" })).toBe(6);
    expect(startHourOf({ BUSINESS_DAY_START_HOUR: "4" })).toBe(4);
    expect(startHourOf({})).toBe(6);
  });
});

describe("cookie de sesión", () => {
  it("es HttpOnly, Secure y SameSite=Strict, y vence al terminar la jornada", async () => {
    const cookie = await sessionCookie(SECRET, 6, at("2026-12-18T20:00:00Z"));
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("Secure");
    expect(cookie).toContain("SameSite=Strict");
    expect(cookie).toContain(`Expires=${new Date("2026-12-19T12:00:00Z").toUTCString()}`);
  });

  it("la que se dio a las 11:30 PM sigue sirviendo a las 12:10 AM (el local no ha cerrado)", async () => {
    const cookie = await sessionCookie(SECRET, 6, at("2026-12-19T05:30:00Z")); // 11:30 PM del 18
    expect(await hasSession(withCookie(cookie), SECRET, 6, at("2026-12-19T06:10:00Z"))).toBe(true); // 12:10 AM
    expect(await hasSession(withCookie(cookie), SECRET, 6, at("2026-12-19T12:00:00Z"))).toBe(false); // 6 AM
    expect(await hasSession(withCookie(cookie), "otro", 6, at("2026-12-19T06:10:00Z"))).toBe(false);
  });

  it("una cookie con la firma cambiada no sirve", async () => {
    const forged = `cocina=2026-12-18.${"0".repeat(64)}`;
    expect(await hasSession(withCookie(forged), SECRET, 6, at("2026-12-18T20:00:00Z"))).toBe(false);
  });
});

describe("tope de intentos", () => {
  it("se revisan 5 intentos; el sexto queda bloqueado 15 minutos", async () => {
    const now = Date.now();
    for (let i = 0; i < 5; i++) expect((await registerAttempt(env.DB, "1.2.3.4", now)).blocked).toBe(false);
    expect((await registerAttempt(env.DB, "1.2.3.4", now)).blocked).toBe(true);
    expect((await registerAttempt(env.DB, "1.2.3.4", now + 60_000)).blocked).toBe(true);
    expect((await registerAttempt(env.DB, "5.6.7.8", now)).blocked).toBe(false);
    expect((await registerAttempt(env.DB, "1.2.3.4", now + 15 * 60 * 1000 + 1)).blocked).toBe(false);
  });

  it("mandando muchos a la vez no se revisan más de 5", async () => {
    const results = await Promise.all(Array.from({ length: 30 }, () => registerAttempt(env.DB, "9.9.9.9")));
    expect(results.filter((r) => !r.blocked)).toHaveLength(5);
  });
});
