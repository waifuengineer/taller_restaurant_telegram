import { env as testEnv } from "cloudflare:test";
import type { Env, Model } from "../src/env";
import { addProduct } from "../src/services/catalog";
import type { Who } from "../src/services/staff";

export const env = testEnv as unknown as Env;
/** El mesero de prueba: WAITER es su id (con él se guardan sus órdenes y su contexto). */
export const WAITER = "mesero-juan";
export const AS_WAITER: Who = { role: "mesero", id: WAITER, name: "Juan" };
export const ADMIN: Who = { role: "admin", id: "admin-100", name: "dueña" };

/** Liga una cuenta de Telegram: como la dueña, o como el mesero de prueba (que debe existir: seed()). */
export async function linkTelegram(telegramId: number, as: "admin" | "mesero"): Promise<void> {
  if (as === "admin") {
    await env.DB.prepare("INSERT INTO admins (telegram_id, created_at) VALUES (?, ?)").bind(telegramId, Date.now()).run();
  } else {
    await env.DB.prepare("UPDATE waiters SET telegram_id = ? WHERE id = ?").bind(telegramId, WAITER).run();
  }
}

type Answer = unknown | ((human: string) => unknown);

/**
 * Modelo simulado: en vez de llamar a DeepSeek regresa la salida estructurada que daría
 * para cada cajita (por nombre), validada con el mismo esquema Zod que usa el cerebro.
 * Si una cajita no tiene respuesta, la prueba truena: así sabemos qué llamadas hizo.
 */
export function fakeModel(answers: Record<string, Answer>): Model & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    withStructuredOutput(schema: any, { name }: { name: string }) {
      return {
        async invoke(messages: any[]) {
          calls.push(name);
          if (!(name in answers)) throw new Error(`El modelo simulado no tiene respuesta para "${name}"`);
          const answer = answers[name];
          const human = String(messages[messages.length - 1].content);
          return schema.parse(typeof answer === "function" ? (answer as (h: string) => unknown)(human) : answer);
        },
      };
    },
  };
}

/** Precios de prueba en centavos. */
export const PRICES: Record<string, number> = {
  "taco de asada": 1800,
  "taco de pastor": 1700,
  refresco: 2500,
  burrito: 6000,
};

/** Catálogo con precios y un mesero de prueba. Regresa los ids de los productos por nombre. */
export async function seed(): Promise<Record<string, string>> {
  await env.DB.prepare("INSERT INTO waiters (id, name, name_key, created_at) VALUES (?, 'Juan', 'juan', ?)").bind(WAITER, Date.now()).run();
  const ids: Record<string, string> = {};
  for (const [name, cents] of Object.entries(PRICES)) {
    ids[name] = (await addProduct(env.DB, name, null, cents)).id;
  }
  return ids;
}

export async function count(table: string, where = "1 = 1", ...params: unknown[]): Promise<number> {
  const row = await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`)
    .bind(...params)
    .first<{ n: number }>();
  return row!.n;
}
