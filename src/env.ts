import type { Cocina } from "./cocina";

export interface Env {
  DB: D1Database;
  COCINA: DurableObjectNamespace<Cocina>;
  // Secreto con el que la dueña se da a conocer con el bot la primera vez (12 caracteres o más).
  ADMIN_CODE?: string;
  // Modelo del cerebro: deepseek-flash | gpt-5.4-mini | gemini-3.8-flash. El prefijo elige el proveedor.
  TEXT_MODEL?: string;
  // Modelo de voz a texto: gpt-transcribe | gemini-3.8-flash.
  STT_MODEL?: string;
  // "true": pedir la cuenta también cierra la orden. Por defecto no: se cierra con "ya pagó".
  BILL_CLOSES_ORDER?: string;
  // Hora local en que empieza la jornada para el corte de caja (default 6: de 6 AM a 5:59 AM).
  BUSINESS_DAY_START_HOUR?: string;
  // Llaves: solo hace falta la del proveedor que se usa.
  DEEPSEEK_API_KEY?: string;
  OPENAI_API_KEY?: string;
  GEMINI_API_KEY?: string;
  // Solo para bajar las notas de voz de Telegram.
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_WEBHOOK_SECRET: string;
  CODE_SECRET: string;
  DEV_CHAT?: string;
}

// Lo que el cerebro le pide al modelo: una salida estructurada con un esquema Zod.
// ChatDeepSeek lo cumple; en las pruebas se usa un modelo simulado.
export interface Model {
  withStructuredOutput(schema: any, options: { name: string }): {
    invoke(messages: unknown[], options?: { timeout?: number }): Promise<any>;
  };
}

// Qué le pasó a una comanda en este turno, para avisarle a la cocina.
export type KitchenChange = {
  type: "new" | "updated" | "removed";
  ticketId: number;
};

export const TIME_ZONE = "America/Monterrey";
