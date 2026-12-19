import type { Env, KitchenChange, Model } from "../env";
import type { Who } from "../services/staff";
import { saveTurn } from "../services/turns";
import { adminGraph } from "./admin";
import { meseroGraph } from "./mesero";
import { startHourOf } from "../time";
import { createModel } from "./model";

export type Role = Who["role"];

/**
 * Punto de entrada único del cerebro: quién habla (ya identificado por Telegram) y un
 * texto entran, un texto sale. También regresa qué comandas cambiaron, para la cocina.
 */
export async function handleMessage(
  env: Env,
  who: Who,
  text: string,
  model?: Model,
): Promise<{ reply: string; kitchen: KitchenChange[] }> {
  const role = who.role;

  const config = {
    configurable: {
      db: env.DB,
      model: model ?? createModel(env),
      billClosesOrder: env.BILL_CLOSES_ORDER === "true",
      businessDayStartHour: startHourOf(env),
    },
  };
  const initialState = { chatId: who.id, message: text };
  const finalState: any =
    role === "admin"
      ? await adminGraph.invoke(initialState, config)
      : await meseroGraph.invoke(initialState, config);

  const reply: string = finalState.reply ?? "";
  // La orden ya quedó guardada: si falla la instantánea de depuración, no se pierde la respuesta.
  try {
    await saveTurn(env.DB, { chatId: who.id, message: text, role, initialState, finalState, reply });
  } catch (err) {
    console.error("No se guardó el turno", err);
  }
  return { reply, kitchen: finalState.kitchen ?? [] };
}
