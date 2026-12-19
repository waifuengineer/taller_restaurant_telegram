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

  it("si falta la llave del modelo, a la dueña le dice cuál", async () => {
    await linkPhone(77, ADMIN);
    const noKeys = { ...env, TEXT_MODEL: "gpt-5.4-mini" };
    const body: any = await (await handleRequest(webhook({ text: "agrega el producto gringa" }), noKeys)).json();
    expect(body.text).toContain("Algo falló de mi lado");
    expect(body.text).toContain("Falta OPENAI_API_KEY");
  });

  it("a un mesero no le enseña el detalle del error", async () => {
    await seed();
    await linkPhone(77, WAITER);
    const noKeys = { ...env, TEXT_MODEL: "gpt-5.4-mini" };
    const body: any = await (await handleRequest(webhook({ text: "mesa 1 un taco" }), noKeys)).json();
    expect(body.text).toBe("Algo falló de mi lado. Inténtalo otra vez en un momento.");
  });
});

describe("dictar por voz", () => {
  const voice = (duration = 4) => webhook({ voice: { file_id: "VOZ-1", duration } });

  it("el audio se transcribe y sigue el mismo camino que un mensaje escrito", async () => {
    const ids = await seed();
    await linkPhone(77, WAITER);
    const heard: string[] = [];
    const model = fakeModel({
      mesero_classify: (human: string) => {
        heard.push(human);
        return { intent: "order" };
      },
      mesero_order: { label: "mesa 2", items: [{ product_id: ids["taco de pastor"], requested: "pastor", details: null, quantity: 2 }] },
    });
    const voiceToText = async (fileId: string) => {
      expect(fileId).toBe("VOZ-1");
      return "mesa dos, dos de pastor";
    };
    const body: any = await (await handleRequest(voice(), env, { model, voiceToText })).json();
    expect(heard).toEqual(["mesa dos, dos de pastor"]);
    expect(body.text).toBe("🎤 \"mesa dos, dos de pastor\"\n\nListo, agregué 2 platillo(s) a la orden 'mesa 2'.");
    expect(await count("tickets", "status = 'pending'")).toBe(1);
  });

  it("un audio muy largo no se transcribe", async () => {
    await seed();
    await linkPhone(77, WAITER);
    let called = false;
    const voiceToText = async () => {
      called = true;
      return "x";
    };
    const body: any = await (await handleRequest(voice(300), env, { voiceToText })).json();
    expect(body.text).toContain("muy largo");
    expect(called).toBe(false);
  });

  it("si la transcripción falla, le pide que lo escriba", async () => {
    await seed();
    await linkPhone(77, WAITER);
    const voiceToText = async (): Promise<string> => {
      throw new Error("Gemini transcripción 500");
    };
    const body: any = await (await handleRequest(voice(), env, { voiceToText })).json();
    expect(body.text).toBe("No pude transcribir el audio. ¿Me lo escribes?");
  });

  it("si el audio sale vacío, pide que lo repita", async () => {
    await seed();
    await linkPhone(77, WAITER);
    const body: any = await (await handleRequest(voice(), env, { voiceToText: async () => "  " })).json();
    expect(body.text).toBe("No entendí el audio. ¿Me lo repites o me lo escribes?");
  });

  it("sin el token del bot, la dueña sabe qué falta", async () => {
    await linkPhone(77, ADMIN);
    const body: any = await (await handleRequest(voice(), env)).json();
    expect(body.text).toContain("Falta TELEGRAM_BOT_TOKEN");
  });

  it("un número sin alta no gasta en transcribir", async () => {
    await linkPhone(77, "+528199999999");
    let called = false;
    const body: any = await (
      await handleRequest(voice(), env, {
        voiceToText: async () => {
          called = true;
          return "x";
        },
      })
    ).json();
    expect(body.text).toContain("no está dado de alta");
    expect(called).toBe(false);
  });
});
