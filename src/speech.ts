// Voz a texto. STT_MODEL elige el proveedor igual que el cerebro:
//   gpt-transcribe  → OpenAI /v1/audio/transcriptions
//   gemini-3.8-flash → Gemini (Interactions API) con el audio en línea
import { apiKeyFor, providerOf } from "./brain/model";
import type { Env } from "./env";

export const DEFAULT_STT_MODEL = "gpt-transcribe";

// Ninguna llamada de voz espera más que esto: Telegram no espera al webhook para siempre.
const TIMEOUT_MS = 20_000;
const limit = () => AbortSignal.timeout(TIMEOUT_MS);

// Una nota de voz de Telegram es OGG/Opus.
const MIME = "audio/ogg";

const GEMINI_PROMPT =
  "Transcribe este audio en español tal cual se dijo, sin comentarios ni comillas. " +
  "Es un mesero de una taquería dictando una orden.";

/** Recibe el audio y regresa lo que se dijo. Lanza error si el proveedor falla. */
export type Transcriber = (audio: ArrayBuffer) => Promise<string>;

export function createTranscriber(env: Env): Transcriber {
  const model = env.STT_MODEL || DEFAULT_STT_MODEL;
  const provider = providerOf(model);
  if (provider === "deepseek") throw new Error(`STT_MODEL "${model}": DeepSeek no transcribe audio`);
  const apiKey = apiKeyFor(env, provider);
  return provider === "openai"
    ? (audio) => transcribeOpenAI(apiKey, model, audio)
    : (audio) => transcribeGemini(apiKey, model, audio);
}

async function transcribeOpenAI(apiKey: string, model: string, audio: ArrayBuffer): Promise<string> {
  const form = new FormData();
  form.set("file", new File([audio], "voz.ogg", { type: MIME }));
  form.set("model", model);
  const res = await fetch("https://api.openai.com/v1/audio/transcriptions", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
    signal: limit(),
  });
  if (!res.ok) throw new Error(`OpenAI transcripción ${res.status}: ${await res.text()}`);
  const body = (await res.json()) as { text?: string };
  return (body.text ?? "").trim();
}

async function transcribeGemini(apiKey: string, model: string, audio: ArrayBuffer): Promise<string> {
  const res = await fetch("https://generativelanguage.googleapis.com/v1beta/interactions", {
    method: "POST",
    headers: { "x-goog-api-key": apiKey, "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      input: [
        { type: "text", text: GEMINI_PROMPT },
        { type: "audio", data: toBase64(audio), mime_type: MIME },
      ],
    }),
    signal: limit(),
  });
  if (!res.ok) throw new Error(`Gemini transcripción ${res.status}: ${await res.text()}`);
  return geminiText(await res.json());
}

type GeminiContent = { type?: string; text?: string };
type GeminiInteraction = {
  output_text?: string;
  steps?: { type?: string; content?: GeminiContent[] }[];
  outputs?: GeminiContent[];
};

/**
 * El texto de la respuesta de la Interactions API. La referencia documenta
 * steps[].content[] con type "model_output"; por si acaso también se leen
 * output_text y outputs[], que aparecen en otras versiones de la API.
 */
export function geminiText(body: GeminiInteraction): string {
  if (body.output_text) return body.output_text.trim();
  const fromSteps = (body.steps ?? [])
    .filter((step) => step.type === "model_output")
    .flatMap((step) => step.content ?? []);
  const parts = [...fromSteps, ...(body.outputs ?? [])];
  return parts
    .filter((c) => (c.type === undefined || c.type === "text") && c.text)
    .map((c) => c.text)
    .join(" ")
    .trim();
}

/** Baja un archivo de Telegram (getFile y luego la descarga). Necesita el token del bot. */
export async function downloadTelegramFile(token: string, fileId: string): Promise<ArrayBuffer> {
  const info = await fetch(`https://api.telegram.org/bot${token}/getFile?file_id=${encodeURIComponent(fileId)}`, {
    signal: limit(),
  });
  const body = (await info.json()) as { ok: boolean; result?: { file_path?: string } };
  if (!body.ok || !body.result?.file_path) throw new Error(`Telegram getFile falló para ${fileId}`);
  const file = await fetch(`https://api.telegram.org/file/bot${token}/${body.result.file_path}`, { signal: limit() });
  if (!file.ok) throw new Error(`Telegram no dio el archivo (${file.status})`);
  return file.arrayBuffer();
}

function toBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}
