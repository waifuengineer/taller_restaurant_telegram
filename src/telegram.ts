// Webhook de Telegram. La respuesta al usuario va en la misma respuesta HTTP,
// así no hacen falta llamadas de salida para contestar. El token del bot solo
// se usa para bajar las notas de voz.
import { dailyCode } from "./access";
import { handleMessage, REJECTION, resolveRole } from "./brain";
import type { Env, Model } from "./env";
import { notifyKitchen } from "./kitchen";
import { normalizePhone } from "./services/catalog";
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
  contact?: { phone_number: string; user_id?: number };
};

function send(chatId: number, text: string, extra: Record<string, unknown> = {}): Response {
  return Response.json({ method: "sendMessage", chat_id: chatId, text, ...extra });
}

const ASK_CONTACT = {
  reply_markup: {
    keyboard: [[{ text: "📱 Compartir mi número", request_contact: true }]],
    resize_keyboard: true,
    one_time_keyboard: true,
  },
};

async function phoneOf(db: D1Database, telegramId: number): Promise<string | null> {
  const row = await db
    .prepare("SELECT phone FROM telegram_users WHERE telegram_id = ?")
    .bind(telegramId)
    .first<{ phone: string }>();
  return row?.phone ?? null;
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
  if (request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.TELEGRAM_WEBHOOK_SECRET) {
    return new Response("No autorizado", { status: 401 });
  }
  const update = (await request.json()) as { update_id: number; message?: TelegramMessage };
  if (!(await firstTime(env.DB, update.update_id))) return new Response("ok");

  const message = update.message;
  if (!message?.from) return new Response("ok");
  const chatId = message.chat.id;
  const telegramId = message.from.id;

  // Compartió su contacto: solo vale si es el suyo.
  if (message.contact) {
    if (message.contact.user_id !== telegramId) {
      return send(chatId, "Comparte tu propio número con el botón, no el de alguien más.", ASK_CONTACT);
    }
    const phone = normalizePhone(message.contact.phone_number);
    await env.DB.prepare(
      `INSERT INTO telegram_users (telegram_id, phone, created_at) VALUES (?, ?, ?)
       ON CONFLICT (telegram_id) DO UPDATE SET phone = excluded.phone`,
    )
      .bind(telegramId, phone, Date.now())
      .run();
    const role = await resolveRole(env, phone);
    const text = role
      ? `Listo, ya te reconozco (${phone}).`
      : `Guardé tu número (${phone}), pero no está dado de alta. Pídele al admin que te registre.`;
    return send(chatId, text, { reply_markup: { remove_keyboard: true } });
  }

  const phone = await phoneOf(env.DB, telegramId);
  if (!phone) {
    return send(chatId, "Hola. Para usar el bot, comparte tu número con el botón de abajo.", ASK_CONTACT);
  }
  const role = await resolveRole(env, phone);

  // Nota de voz: se transcribe y sigue el mismo camino que un mensaje escrito.
  let heard: string | null = null;
  if (message.voice) {
    if (!role) return send(chatId, REJECTION);
    if (message.voice.duration > MAX_VOICE_SECONDS) {
      return send(chatId, `El audio está muy largo. Mándalo en partes de menos de ${MAX_VOICE_SECONDS} segundos.`);
    }
    try {
      heard = (await (deps.voiceToText ?? defaultVoiceToText(env))(message.voice.file_id)).trim();
    } catch (err) {
      console.error(err);
      return send(chatId, problem(role, err, "No pude transcribir el audio. ¿Me lo escribes?"));
    }
    if (!heard) return send(chatId, "No entendí el audio. ¿Me lo repites o me lo escribes?");
  }

  const raw = heard ?? message.text?.trim();
  if (!raw) return new Response("ok");
  // En grupos los comandos llegan como "/codigo@MiBot".
  const text = raw.startsWith("/") ? raw.replace(/^(\/\w+)@\w+/, "$1") : raw;

  if (text === "/start") {
    return send(chatId, role ? "Hola, ya estás registrado. Mándame la orden." : REJECTION);
  }

  if (text === "/codigo") {
    if (!role) return send(chatId, REJECTION);
    try {
      const startHour = startHourOf(env);
      const code = await dailyCode(env.CODE_SECRET, businessDate(startHour));
      return send(chatId, `Código de hoy para el tablero de la cocina: ${code}\nCambia todos los días a las ${startHour}:00.`);
    } catch (err) {
      console.error(err);
      return send(chatId, problem(role, err, "No pude sacar el código."));
    }
  }

  let result: Awaited<ReturnType<typeof handleMessage>>;
  try {
    result = await handleMessage(env, phone, text, deps.model);
  } catch (err) {
    console.error(err);
    return send(chatId, problem(role, err, "Algo falló de mi lado. Inténtalo otra vez en un momento."));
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
function problem(role: string | null, err: unknown, generic: string): string {
  if (role !== "admin") return generic;
  // Recortado: Telegram no manda mensajes de más de 4096 caracteres y un error de un proveedor puede ser largo.
  const detail = (err instanceof Error ? err.message : String(err)).slice(0, 300);
  return `${generic}\n(Detalle para la dueña: ${detail})`;
}
