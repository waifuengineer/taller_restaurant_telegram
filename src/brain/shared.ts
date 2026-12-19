import { HumanMessage, SystemMessage } from "@langchain/core/messages";
import type { LangGraphRunnableConfig } from "@langchain/langgraph";
import type { Model } from "../env";

// Lo que cada nodo recibe en config.configurable.
export type Deps = { db: D1Database; model: Model; billClosesOrder: boolean; businessDayStartHour: number };

export function deps(config: LangGraphRunnableConfig): Deps {
  return config.configurable as Deps;
}

/** Una llamada al modelo con salida estructurada. `name` identifica la cajita. */
export async function ask<T>(model: Model, name: string, schema: unknown, system: string, human: string): Promise<T> {
  return model
    .withStructuredOutput(schema, { name })
    .invoke([new SystemMessage(system), new HumanMessage(human)]);
}

const NULL_STRINGS = new Set(["null", "none", "ninguno", "ninguna", ""]);

/** El modelo a veces regresa "null" como texto; eso es null. */
export function orNull(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  return NULL_STRINGS.has(value.trim().toLowerCase()) ? null : value;
}
