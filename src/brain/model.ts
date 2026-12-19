// El modelo de texto del cerebro. El proveedor sale del nombre del modelo:
//   deepseek-… → DeepSeek, gpt-… → OpenAI, gemini-… → Google.
// Solo hace falta la llave del proveedor que se usa.
import { ChatDeepSeek } from "@langchain/deepseek";
import { ChatGoogleGenerativeAI } from "@langchain/google-genai";
import { ChatOpenAI } from "@langchain/openai";
import type { Env, Model } from "../env";

export const DEFAULT_TEXT_MODEL = "deepseek-flash";

export type Provider = "deepseek" | "openai" | "gemini";

/** De qué proveedor es un modelo, por su prefijo. */
export function providerOf(model: string): Provider {
  if (model.startsWith("deepseek-")) return "deepseek";
  if (model.startsWith("gpt-")) return "openai";
  if (model.startsWith("gemini-")) return "gemini";
  throw new Error(`Modelo desconocido "${model}": debe empezar con deepseek-, gpt- o gemini-`);
}

const KEY_NAMES = {
  deepseek: "DEEPSEEK_API_KEY",
  openai: "OPENAI_API_KEY",
  gemini: "GEMINI_API_KEY",
} as const;

/** La llave del proveedor; si falta, truena con un mensaje que dice cuál poner. */
export function apiKeyFor(env: Env, provider: Provider): string {
  const name = KEY_NAMES[provider];
  const key = env[name];
  if (!key) {
    throw new Error(`Falta ${name}: el modelo elegido es de ${provider}. Ponla en .dev.vars o con wrangler secret put ${name}.`);
  }
  return key;
}

// Sin esto LangChain reintenta 6 veces con espera creciente y un turno puede tardar
// más de lo que Telegram espera al webhook. Mejor fallar rápido y que el mesero repita.
// (El tope de tiempo por llamada va en ask(), porque Gemini no lo acepta aquí.)
const LIMITS = { maxRetries: 1 };

export function createModel(env: Env): Model {
  const model = env.TEXT_MODEL || DEFAULT_TEXT_MODEL;
  const provider = providerOf(model);
  const apiKey = apiKeyFor(env, provider);

  if (provider === "deepseek") return new ChatDeepSeek({ apiKey, model, temperature: 0, ...LIMITS }) as unknown as Model;
  // Los GPT-5 solo aceptan su temperature de fábrica, así que no se manda.
  if (provider === "openai") return new ChatOpenAI({ apiKey, model, ...LIMITS }) as unknown as Model;
  return new ChatGoogleGenerativeAI({ apiKey, model, temperature: 0, ...LIMITS }) as unknown as Model;
}
