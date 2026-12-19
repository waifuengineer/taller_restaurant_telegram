// Webhook de Telegram. La respuesta al usuario va en la misma respuesta HTTP,
// así no hacen falta llamadas de salida para contestar. El token del bot solo
// se usa para bajar las notas de voz.
import { clearFailures, dailyCode, registerAttempt } from "./access";
import { handleMessage } from "./brain";
import type { Env, Model } from "./env";
import { notifyKitchen } from "./kitchen";
import { firstContact, forgetStranger, inviteCodeIn, redeemInvite, setAdmin, type Who, whoIs } from "./services/staff";
import { createTranscriber, downloadTelegramFile } from "./speech";
import { businessDate, startHourOf } from "./time";

const UPDATE_RETENTION_MS = 24 * 60 * 60 * 1000;

// Una orden dictada cabe de sobra en 90 segundos; más largo suele ser un audio por error.
export const MAX_VOICE_SECONDS = 90;

/** De una nota de voz (file_id de Telegram) a texto. */
export type VoiceToText = (fileId: string) => Promise<string>;

// Las pruebas pasan un modelo y una transcripción simulados.
export type TelegramDeps = { model?: Model; voiceToText?: VoiceToText };

type TelegramMessage = {
  chat: { id: number };
  from?: { id: number };
  text?: string;
  voice?: { file_id: string; duration: number };
};

function send(chatId: number, text: string, extra: Record<string, unknown> = {}): Response {
  return Response.json({ method: "sendMessage", chat_id: chatId, text, ...extra });
}

export const ASK_CODE =
  "Hola. Para usar el bot escribe el código que te dio la dueña. Si no tienes uno, pídeselo.";

// ADMIN_CODE corto no se acepta: se podría adivinar.
export const MIN_ADMIN_CODE = 12;

async function sameText(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [ha, hb] = await Promise.all([crypto.subtle.digest("SHA-256", enc.encode(a)), crypto.subtle.digest("SHA-256", enc.encode(b))]);
  return crypto.subtle.timingSafeEqual(ha, hb);
}

/**
 * Alguien sin alta escribió. La primera vez se le pide el código; después solo se le
 * contesta si manda un código (el de la dueña o uno de invitación). A lo demás, silencio.
 */
async function isAdminCode(env: Env, text: string): Promise<boolean> {
  const adminCode = env.ADMIN_CODE?.trim() ?? "";
  return adminCode.length >= MIN_ADMIN_CODE && (await sameText(text, adminCode));
}

async function stranger(env: Env, chatId: number, telegramId: number, text: string | undefined): Promise<Response> {
  if (text && (await isAdminCode(env, text))) {
    await setAdmin(env.DB, telegramId);
    await forgetStranger(env.DB, telegramId);
    return send(chatId, "Listo, ya te reconozco como la dueña. Si entras desde otro teléfono, esta cuenta deja de serlo.");
  }

  const code = text ? inviteCodeIn(text) : null;
  if (!code) {
    // Solo se le pide la primera vez (o si manda /start); luego no se le contesta.
    if ((await firstContact(env.DB, telegramId)) || text === "/start") return send(chatId, ASK_CODE);
    return new Response("ok");
  }

  // Cada código cuenta como intento antes de revisarlo: 5 seguidos equivocados bloquean 15 minutos.
  const attempts = `tg:${telegramId}`;
  if ((await registerAttempt(env.DB, attempts)).blocked) {
    return send(chatId, "Demasiados códigos equivocados. Espera 15 minutos y vuelve a intentar.");
  }
  const name = await redeemInvite(env.DB, code, telegramId);
  if (!name) return send(chatId, "Ese código no sirve o ya venció. Pídele uno nuevo a la dueña.");
  await clearFailures(env.DB, attempts);
  await forgetStranger(env.DB, telegramId);
  return send(chatId, `Listo, ${name}, ya te reconozco. Mándame las órdenes por texto o por nota de voz.`);
}

/** Anota el update; si ya estaba, Telegram está reintentando y no se procesa otra vez. */
async function firstTime(db: D1Database, updateId: number): Promise<boolean> {
  const now = Date.now();
  const [inserted] = await db.batch([
    db.prepare("INSERT INTO telegram_updates (update_id, created_at) VALUES (?, ?) ON CONFLICT DO NOTHING").bind(updateId, now),
    db.prepare("DELETE FROM telegram_updates WHERE created_at < ?").bind(now - UPDATE_RETENTION_MS),
  ]);
  return inserted.meta.changes > 0;
}

function defaultVoiceToText(env: Env): VoiceToText {
  return async (fileId) => {
    if (!env.TELEGRAM_BOT_TOKEN) throw new Error("Falta TELEGRAM_BOT_TOKEN: sin él no se pueden bajar las notas de voz.");
    const audio = await downloadTelegramFile(env.TELEGRAM_BOT_TOKEN, fileId);
    return createTranscriber(env)(audio);
  };
}

export async function handleTelegram(request: Request, env: Env, deps: TelegramDeps = {}): Promise<Response> {
  // Sin secreto configurado no se acepta nada: un header vacío no debe bastar.
  const secret = env.TELEGRAM_WEBHOOK_SECRET;
  if (!secret || request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== secret) {
    return new Response("No autorizado", { status: 401 });
  }
  const update = (await request.json()) as { update_id: number; message?: TelegramMessage };
  if (!(await firstTime(env.DB, update.update_id))) return new Response("ok");

  const message = update.message;
  if (!message?.from) return new Response("ok");
  const chatId = message.chat.id;
  const telegramId = message.from.id;

  const who = await whoIs(env.DB, telegramId);
  if (!who) {
    const raw = message.text?.trim();
    return stranger(env, chatId, telegramId, raw?.replace(/^(\/\w+)@\w+/, "$1"));
  }

  // El secreto de la dueña nunca pasa al modelo ni se guarda en los turnos.
  if (message.text && (await isAdminCode(env, message.text.trim()))) {
    if (who.role === "admin") return send(chatId, "Ya te reconozco como la dueña.");
    return send(
      chatId,
      `Esta cuenta de Telegram es del mesero ${who.name}. Para entrar como dueña usa otra cuenta, o da de baja a ${who.name} y vuelve a escribirlo.`,
    );
  }

  // Nota de voz: se transcribe y sigue el mismo camino que un mensaje escrito.
  let heard: string | null = null;
  if (message.voice) {
    if (message.voice.duration > MAX_VOICE_SECONDS) {
      return send(chatId, `El audio está muy largo. Mándalo en partes de menos de ${MAX_VOICE_SECONDS} segundos.`);
    }
    try {
      heard = (await (deps.voiceToText ?? defaultVoiceToText(env))(message.voice.file_id)).trim();
    } catch (err) {
      console.error(err);
      return send(chatId, problem(who, err, "No pude transcribir el audio. ¿Me lo escribes?"));
    }
    if (!heard) return send(chatId, "No entendí el audio. ¿Me lo repites o me lo escribes?");
  }

  const raw = heard ?? message.text?.trim();
  if (!raw) return new Response("ok");
  // En grupos los comandos llegan como "/codigo@MiBot".
  const text = raw.startsWith("/") ? raw.replace(/^(\/\w+)@\w+/, "$1") : raw;

  if (text === "/start") {
    return send(chatId, who.role === "admin" ? "Hola. Ya te reconozco como la dueña." : `Hola, ${who.name}. Mándame la orden.`);
  }

  if (text === "/codigo") {
    try {
      const startHour = startHourOf(env);
      const code = await dailyCode(env.CODE_SECRET, businessDate(startHour));
      return send(chatId, `Código de hoy para el tablero de la cocina: ${code}\nCambia todos los días a las ${startHour}:00.`);
    } catch (err) {
      console.error(err);
      return send(chatId, problem(who, err, "No pude sacar el código."));
    }
  }

  let result: Awaited<ReturnType<typeof handleMessage>>;
  try {
    result = await handleMessage(env, who, text, deps.model);
  } catch (err) {
    console.error(err);
    return send(chatId, problem(who, err, "Algo falló de mi lado. Inténtalo otra vez en un momento."));
  }

  // La orden ya quedó guardada. Si avisarle a la tablet falla, no se le dice al mesero que
  // falló (lo mandaría otra vez y se duplicaría): la tablet se pone al día al reconectar.
  try {
    await notifyKitchen(env, result.kitchen);
  } catch (err) {
    console.error("No se pudo avisar a la cocina", err);
  }
  // Con voz, se repite lo que se entendió para que el mesero cache un error de oído.
  return send(chatId, heard ? `🎤 "${heard}"\n\n${result.reply}` : result.reply);
}

/** A la dueña se le dice qué falló (por ejemplo, qué llave falta); a los meseros, solo que falló. */
function problem(who: Who, err: unknown, generic: string): string {
  if (who.role !== "admin") return generic;
  // Recortado: Telegram no manda mensajes de más de 4096 caracteres y un error de un proveedor puede ser largo.
  const detail = (err instanceof Error ? err.message : String(err)).slice(0, 300);
  return `${generic}\n(Detalle para la dueña: ${detail})`;
}
