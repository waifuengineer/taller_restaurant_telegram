import { describe, expect, it } from "vitest";
import { dailyCode } from "../src/access";
import { handleRequest } from "../src/app";
import { addWaiter } from "../src/services/staff";
import { ASK_CODE } from "../src/telegram";
import { count, env, fakeModel, linkTelegram, seed } from "./helpers";

let updateId = 1;

function webhook(message: Record<string, unknown>, secret = "secreto-telegram", from = 77): Request {
  return new Request("https://taqueria.test/telegram", {
    method: "POST",
    headers: { "X-Telegram-Bot-Api-Secret-Token": secret, "Content-Type": "application/json" },
    body: JSON.stringify({ update_id: updateId++, message: { chat: { id: from }, from: { id: from }, ...message } }),
  });
}

/** Manda un texto como la cuenta `from` y regresa lo que contesta el bot (null si no contesta). */
async function say(text: string, from = 77): Promise<string | null> {
  const res = await handleRequest(webhook({ text }, "secreto-telegram", from), env);
  const raw = await res.text();
  return raw === "ok" ? null : JSON.parse(raw).text;
}

describe("webhook de Telegram", () => {
  it("sin el header secreto no hace nada", async () => {
    const res = await handleRequest(webhook({ text: "hola" }, "otro"), env);
    expect(res.status).toBe(401);
  });

  it("un mensaje de texto pasa por el cerebro y contesta en la misma respuesta", async () => {
    const ids = await seed();
    await linkTelegram(77, "mesero");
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
    await linkTelegram(77, "mesero");
    const model = () => fakeModel({
      mesero_classify: { intent: "order" },
      mesero_order: { label: "mesa 1", items: [{ product_id: ids["refresco"], requested: "refresco", details: null, quantity: 1 }] },
    });
    const request = webhook({ text: "mesa 1 un refresco" });
    await handleRequest(request.clone(), env, { model: model() });
    await handleRequest(request, env, { model: model() });
    expect(await count("order_items")).toBe(1);
  });

  it("/codigo le da el código del día a alguien dado de alta", async () => {
    await linkTelegram(77, "admin");
    const body: any = await (await handleRequest(webhook({ text: "/codigo" }), env)).json();
    expect(body.text).toContain(await dailyCode("secreto-codigo"));
  });

  it("/codigo no se lo da a alguien sin alta", async () => {
    expect(await say("/codigo")).toBe(ASK_CODE);
    expect(await say("/codigo")).toBeNull();
  });

  it("si falta la llave del modelo, a la dueña le dice cuál", async () => {
    await linkTelegram(77, "admin");
    const noKeys = { ...env, TEXT_MODEL: "gpt-5.4-mini" };
    const body: any = await (await handleRequest(webhook({ text: "agrega el producto gringa" }), noKeys)).json();
    expect(body.text).toContain("Algo falló de mi lado");
    expect(body.text).toContain("Falta OPENAI_API_KEY");
  });

  it("a un mesero no le enseña el detalle del error", async () => {
    await seed();
    await linkTelegram(77, "mesero");
    const noKeys = { ...env, TEXT_MODEL: "gpt-5.4-mini" };
    const body: any = await (await handleRequest(webhook({ text: "mesa 1 un taco" }), noKeys)).json();
    expect(body.text).toBe("Algo falló de mi lado. Inténtalo otra vez en un momento.");
  });
});

describe("dictar por voz", () => {
  const voice = (duration = 4) => webhook({ voice: { file_id: "VOZ-1", duration } });

  it("el audio se transcribe y sigue el mismo camino que un mensaje escrito", async () => {
    const ids = await seed();
    await linkTelegram(77, "mesero");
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
    await linkTelegram(77, "mesero");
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
    await linkTelegram(77, "mesero");
    const voiceToText = async (): Promise<string> => {
      throw new Error("Gemini transcripción 500");
    };
    const body: any = await (await handleRequest(voice(), env, { voiceToText })).json();
    expect(body.text).toBe("No pude transcribir el audio. ¿Me lo escribes?");
  });

  it("si el audio sale vacío, pide que lo repita", async () => {
    await seed();
    await linkTelegram(77, "mesero");
    const body: any = await (await handleRequest(voice(), env, { voiceToText: async () => "  " })).json();
    expect(body.text).toBe("No entendí el audio. ¿Me lo repites o me lo escribes?");
  });

  it("sin el token del bot, la dueña sabe qué falta", async () => {
    await linkTelegram(77, "admin");
    const body: any = await (await handleRequest(voice(), env)).json();
    expect(body.text).toContain("Falta TELEGRAM_BOT_TOKEN");
  });

  it("alguien sin alta no gasta en transcribir", async () => {
    let called = false;
    const voiceToText = async () => {
      called = true;
      return "x";
    };
    const body: any = await (await handleRequest(voice(), env, { voiceToText })).json();
    expect(body.text).toBe(ASK_CODE);
    expect(called).toBe(false);
  });
});

describe("entrar con código", () => {
  it("el mesero escribe su código y queda ligado; el código ya no sirve otra vez", async () => {
    const invite = (await addWaiter(env.DB, "Pedro"))!;
    expect(await say("hola")).toBe(ASK_CODE);
    expect(await say("¿qué hago?")).toBeNull(); // ya se le pidió: no contesta a lo demás
    expect(await say(`${invite.code.slice(0, 4)} ${invite.code.slice(4)}`)).toBe(
      "Listo, Pedro, ya te reconozco. Mándame las órdenes por texto o por nota de voz.",
    );
    expect(await count("waiters", "name = 'Pedro' AND telegram_id = 77 AND invite_code IS NULL")).toBe(1);
    expect(await count("telegram_strangers")).toBe(0);
    expect(await say("/start")).toBe("Hola, Pedro. Mándame la orden.");

    // Otra cuenta con el mismo código ya no entra.
    expect(await say(invite.code, 88)).toBe("Ese código no sirve o ya venció. Pídele uno nuevo a la dueña.");
  });

  it("un código vencido no sirve", async () => {
    const invite = (await addWaiter(env.DB, "Pedro", Date.now() - 73 * 60 * 60 * 1000))!;
    expect(await say(invite.code)).toBe("Ese código no sirve o ya venció. Pídele uno nuevo a la dueña.");
    expect(await count("waiters", "telegram_id IS NOT NULL")).toBe(0);
  });

  it("con el código nuevo, el mesero entra desde otro teléfono y el viejo deja de servir", async () => {
    const first = (await addWaiter(env.DB, "Pedro"))!;
    await say(first.code, 77);
    const { newInvite } = await import("../src/services/staff");
    const second = (await newInvite(env.DB, "pedro"))!;
    expect(await say(first.code, 88)).toBe("Ese código no sirve o ya venció. Pídele uno nuevo a la dueña.");
    expect(await say(second.code, 88)).toContain("Listo, Pedro");
    expect(await count("waiters", "telegram_id = 88")).toBe(1);
    expect(await say("/start", 77)).toBe(ASK_CODE); // el teléfono viejo ya no es Pedro
  });

  it("5 códigos equivocados bloquean 15 minutos, aunque luego mande el bueno", async () => {
    const invite = (await addWaiter(env.DB, "Pedro"))!;
    for (let i = 0; i < 5; i++) {
      expect(await say("0000 000" + i)).toBe("Ese código no sirve o ya venció. Pídele uno nuevo a la dueña.");
    }
    expect(await say(invite.code)).toBe("Demasiados códigos equivocados. Espera 15 minutos y vuelve a intentar.");
    expect(await count("waiters", "telegram_id IS NOT NULL")).toBe(0);
  });

  it("la dueña entra con ADMIN_CODE; si entra desde otro teléfono, el anterior deja de ser la dueña", async () => {
    expect(await say("codigo-de-la-duena-2026")).toBe(
      "Listo, ya te reconozco como la dueña. Si entras desde otro teléfono, esta cuenta deja de serlo.",
    );
    expect(await say("/start")).toBe("Hola. Ya te reconozco como la dueña.");
    expect(await say("codigo-de-la-duena-2026", 88)).toContain("como la dueña");
    expect(await count("admins")).toBe(1);
    expect(await say("/start", 77)).toBe(ASK_CODE);
  });

  it("un ADMIN_CODE corto no se acepta", async () => {
    const short = { ...env, ADMIN_CODE: "1234" };
    const res = await handleRequest(webhook({ text: "1234" }), short);
    expect(((await res.json()) as any).text).toBe(ASK_CODE);
    expect(await count("admins")).toBe(0);
  });

  it("el mesero dado de baja ya no es reconocido", async () => {
    await seed();
    await linkTelegram(77, "mesero");
    await env.DB.prepare("DELETE FROM waiters").run();
    expect(await say("mesa 1 un taco")).toBe(ASK_CODE);
  });
});
