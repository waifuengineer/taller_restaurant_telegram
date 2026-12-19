import type { Cocina } from "./cocina";

export interface Env {
  DB: D1Database;
  COCINA: DurableObjectNamespace<Cocina>;
  ADMIN_PHONE: string;
  BRAIN_MODEL?: string;
  // "true": pedir la cuenta también cierra la orden. Por defecto no: se cierra con "ya pagó".
  BILL_CLOSES_ORDER?: string;
  DEEPSEEK_API_KEY: string;
  TELEGRAM_WEBHOOK_SECRET: string;
  CODE_SECRET: string;
  DEV_CHAT?: string;
}

// Lo que el cerebro le pide al modelo: una salida estructurada con un esquema Zod.
// ChatDeepSeek lo cumple; en las pruebas se usa un modelo simulado.
export interface Model {
  withStructuredOutput(schema: any, options: { name: string }): {
    invoke(messages: unknown[]): Promise<any>;
  };
}

// Qué le pasó a una comanda en este turno, para avisarle a la cocina.
export type KitchenChange = {
  type: "new" | "updated" | "removed";
  ticketId: number;
};

export const TIME_ZONE = "America/Monterrey";
