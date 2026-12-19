// Webhook de Telegram. La respuesta al usuario va en la misma respuesta HTTP,
// así no hace falta el token del bot ni llamadas de salida.
import { dailyCode } from "./access";
import { handleMessage, REJECTION, resolveRole } from "./brain";
import type { Env, Model } from "./env";
import { notifyKitchen } from "./kitchen";
import { normalizePhone } from "./services/catalog";

const UPDATE_RETENTION_MS = 24 * 60 * 60 * 1000;

type TelegramMessage = {
  chat: { id: number };
  from?: { id: number };
  text?: string;
  voice?: unknown;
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

export async function handleTelegram(request: Request, env: Env, model?: Model): Promise<Response> {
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

  if (message.voice) return send(chatId, "Por ahora solo leo mensajes de texto.");
  const text = message.text?.trim();
  if (!text) return new Response("ok");

  if (text === "/start") {
    const role = await resolveRole(env, phone);
    return send(chatId, role ? "Hola, ya estás registrado. Mándame la orden." : REJECTION);
  }

  if (text === "/codigo") {
    if (!(await resolveRole(env, phone))) return send(chatId, REJECTION);
    const code = await dailyCode(env.CODE_SECRET);
    return send(chatId, `Código de hoy para el tablero de la cocina: ${code}\nCambia a medianoche.`);
  }

  const { reply, kitchen } = await handleMessage(env, phone, text, model);
  await notifyKitchen(env, kitchen);
  return send(chatId, reply);
}
