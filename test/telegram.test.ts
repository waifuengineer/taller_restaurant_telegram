import { describe, expect, it } from "vitest";
import { dailyCode } from "../src/access";
import { handleRequest } from "../src/app";
import { ADMIN, count, env, fakeModel, seed, WAITER } from "./helpers";

let updateId = 1;

function webhook(message: Record<string, unknown>, secret = "secreto-telegram"): Request {
  return new Request("https://taqueria.test/telegram", {
    method: "POST",
    headers: { "X-Telegram-Bot-Api-Secret-Token": secret, "Content-Type": "application/json" },
    body: JSON.stringify({ update_id: updateId++, message: { chat: { id: 77 }, from: { id: 77 }, ...message } }),
  });
}

async function linkPhone(telegramId: number, phone: string) {
  await env.DB.prepare("INSERT INTO telegram_users (telegram_id, phone, created_at) VALUES (?, ?, ?)")
    .bind(telegramId, phone, Date.now())
    .run();
}

describe("webhook de Telegram", () => {
  it("sin el header secreto no hace nada", async () => {
    const res = await handleRequest(webhook({ text: "hola" }, "otro"), env);
    expect(res.status).toBe(401);
  });

  it("a un usuario nuevo le pide compartir su número", async () => {
    const res = await handleRequest(webhook({ text: "hola" }), env);
    const body: any = await res.json();
    expect(body.method).toBe("sendMessage");
    expect(body.reply_markup.keyboard[0][0].request_contact).toBe(true);
  });

  it("guarda el contacto solo si es el suyo", async () => {
    await seed();
    const ajeno: any = await (await handleRequest(webhook({ contact: { phone_number: "528111111111", user_id: 99 } }), env)).json();
    expect(ajeno.text).toContain("tu propio número");
    expect(await count("telegram_users")).toBe(0);

    const propio: any = await (await handleRequest(webhook({ contact: { phone_number: "528111111111", user_id: 77 } }), env)).json();
    expect(propio.text).toBe(`Listo, ya te reconozco (${WAITER}).`);
    expect(await count("telegram_users", "phone = ?", WAITER)).toBe(1);
  });

  it("un mensaje de texto pasa por el cerebro y contesta en la misma respuesta", async () => {
    const ids = await seed();
    await linkPhone(77, WAITER);
    const model = fakeModel({
      mesero_classify: { intent: "order" },
      mesero_order: { label: "mesa 1", items: [{ product_id: ids["taco de asada"], requested: "asada", details: null, quantity: 3 }] },
    });
    const body: any = await (await handleRequest(webhook({ text: "mesa uno, tres de asada" }), env, { model })).json();
    expect(body).toEqual({ method: "sendMessage", chat_id: 77, text: "Listo, agregué 3 platillo(s) a la orden 'mesa 1'." });
    expect(await count("tickets", "status = 'pending'")).toBe(1);
  });

  it("si Telegram reintenta el mismo update, no se procesa dos veces", async () => {
    const ids = await seed();
    await linkPhone(77, WAITER);
    const model = () => fakeModel({
      mesero_classify: { intent: "order" },
      mesero_order: { label: "mesa 1", items: [{ product_id: ids["refresco"], requested: "refresco", details: null, quantity: 1 }] },
    });
    const request = webhook({ text: "mesa 1 un refresco" });
    await handleRequest(request.clone(), env, { model: model() });
    await handleRequest(request, env, { model: model() });
    expect(await count("order_items")).toBe(1);
  });

  it("/codigo le da el código del día a un número registrado", async () => {
    await linkPhone(77, ADMIN);
    const body: any = await (await handleRequest(webhook({ text: "/codigo" }), env)).json();
    expect(body.text).toContain(await dailyCode("secreto-codigo"));
  });

  it("/codigo no se lo da a un número sin alta", async () => {
    await linkPhone(77, "+528199999999");
    const body: any = await (await handleRequest(webhook({ text: "/codigo" }), env)).json();
    expect(body.text).toContain("no está dado de alta");
  });

  it("los audios todavía no se leen", async () => {
    await seed();
    await linkPhone(77, WAITER);
    const body: any = await (await handleRequest(webhook({ voice: { file_id: "x" } }), env)).json();
    expect(body.text).toBe("Por ahora solo leo mensajes de texto.");
  });
});
