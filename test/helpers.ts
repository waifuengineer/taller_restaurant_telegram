import { env as testEnv } from "cloudflare:test";
import type { Env, Model } from "../src/env";
import { addProduct, addWaiter } from "../src/services/catalog";

export const env = testEnv as unknown as Env;
export const ADMIN = "+528100000000";
export const WAITER = "+528111111111";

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

/** Catálogo y un mesero de prueba. Regresa los ids de los productos por nombre. */
export async function seed(): Promise<Record<string, string>> {
  await addWaiter(env.DB, WAITER);
  const ids: Record<string, string> = {};
  for (const name of ["taco de asada", "taco de pastor", "refresco", "burrito"]) {
    ids[name] = (await addProduct(env.DB, name)).id;
  }
  return ids;
}

export async function count(table: string, where = "1 = 1", ...params: unknown[]): Promise<number> {
  const row = await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`)
    .bind(...params)
    .first<{ n: number }>();
  return row!.n;
}
