// Fechas en la hora de Monterrey y la "jornada" del local.
import { TIME_ZONE, type Env } from "./env";

// Monterrey es UTC-6 todo el año (sin horario de verano).
const UTC_OFFSET_HOURS = -6;
const DAY_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_START_HOUR = 6;

/** "2026-12-18" en la hora de Monterrey. */
export function localDate(now: Date | number = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/** BUSINESS_DAY_START_HOUR como número de 0 a 23; si viene mal, 6. */
export function startHourOf(env: Pick<Env, "BUSINESS_DAY_START_HOUR">): number {
  const raw = env.BUSINESS_DAY_START_HOUR?.trim();
  const hour = raw ? Number(raw) : DEFAULT_START_HOUR;
  return Number.isInteger(hour) && hour >= 0 && hour <= 23 ? hour : DEFAULT_START_HOUR;
}

/**
 * La jornada a la que pertenece un momento. Si la jornada empieza a las 6 AM,
 * las 2 AM del 19 todavía son la jornada del 18 (el local cerró tarde).
 */
export function businessDate(startHour: number, now: Date | number = Date.now()): string {
  return localDate(new Date(Number(now) - startHour * 60 * 60 * 1000));
}

/** Inicio y fin (ms) de la jornada `date`, de startHour a startHour del día siguiente. */
export function businessDayRange(date: string, startHour: number): [number, number] {
  const [y, m, d] = date.split("-").map(Number);
  const start = Date.UTC(y, m - 1, d, startHour - UTC_OFFSET_HOURS);
  return [start, start + DAY_MS];
}

/** "2026-12-18" -> "18 de diciembre". */
export function longDate(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Intl.DateTimeFormat("es-MX", { day: "numeric", month: "long", timeZone: "UTC" }).format(
    Date.UTC(y, m - 1, d),
  );
}

/** "2026-12-18" -> "viernes". */
export function weekday(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Intl.DateTimeFormat("es-MX", { weekday: "long", timeZone: "UTC" }).format(Date.UTC(y, m - 1, d));
}

/** Un momento en hora de Monterrey: "martes 22 de diciembre a las 2:37 a.m.". */
export function localMoment(ms: number): string {
  const parts = new Intl.DateTimeFormat("es-MX", {
    timeZone: TIME_ZONE,
    weekday: "long",
    day: "numeric",
    month: "long",
    hour: "numeric",
    minute: "2-digit",
  }).formatToParts(ms);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const ampm = get("dayPeriod");
  return `${get("weekday")} ${get("day")} de ${get("month")} a las ${get("hour")}:${get("minute")}${ampm ? " " + ampm : ""}`;
}
