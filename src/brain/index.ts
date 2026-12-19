import type { Env, KitchenChange, Model } from "../env";
import { isWaiter, normalizePhone } from "../services/catalog";
import { saveTurn } from "../services/turns";
import { adminGraph } from "./admin";
import { meseroGraph } from "./mesero";
import { createModel } from "./model";

export const REJECTION = "Este número no está dado de alta. Pídele al admin que te registre.";

export type Role = "admin" | "mesero";

/** Quién habla: la dueña, un mesero registrado, o nadie. Código puro, sin IA. */
export async function resolveRole(env: Env, rawPhone: string): Promise<Role | null> {
  const phone = normalizePhone(rawPhone);
  if (phone === normalizePhone(env.ADMIN_PHONE)) return "admin";
  if (await isWaiter(env.DB, phone)) return "mesero";
  return null;
}

/**
 * Punto de entrada único del cerebro: un teléfono y un texto entran, un texto sale.
 * También regresa qué comandas cambiaron, para avisarle a la cocina.
 */
export async function handleMessage(
  env: Env,
  rawPhone: string,
  text: string,
  model: Model = createModel(env),
): Promise<{ reply: string; kitchen: KitchenChange[] }> {
  const phone = normalizePhone(rawPhone);
  const role = await resolveRole(env, phone);
  if (!role) return { reply: REJECTION, kitchen: [] };

  const config = {
    configurable: {
      db: env.DB,
      model,
      billClosesOrder: env.BILL_CLOSES_ORDER === "true",
      businessDayStartHour: Number(env.BUSINESS_DAY_START_HOUR ?? "6"),
    },
  };
  const initialState = { chatId: phone, message: text };
  const finalState: any =
    role === "admin"
      ? await adminGraph.invoke(initialState, config)
      : await meseroGraph.invoke(initialState, config);

  const reply: string = finalState.reply ?? "";
  await saveTurn(env.DB, { chatId: phone, message: text, role, initialState, finalState, reply });
  return { reply, kitchen: finalState.kitchen ?? [] };
}
