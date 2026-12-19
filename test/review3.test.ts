// Pruebas del tercer repaso antes del merge. Cada una falla con el código anterior.
import { afterEach, describe, expect, it, vi } from "vitest";
import { handleRequest } from "../src/app";
import { handleMessage } from "../src/brain";
import { addWaiter, findWaiter, inviteCodeIn, removeWaiter } from "../src/services/staff";
import { ASK_CODE } from "../src/telegram";
import { AS_WAITER, count, env, fakeModel, linkTelegram, seed } from "./helpers";

afterEach(() => vi.restoreAllMocks());

let updateId = 9000;
function webhook(text: string, from = 77, secret = "secreto-telegram", e = env): Promise<Response> {
  return handleRequest(
    new Request("https://taqueria.test/telegram", {
      method: "POST",
      headers: { "X-Telegram-Bot-Api-Secret-Token": secret },
      body: JSON.stringify({ update_id: updateId++, message: { chat: { id: from }, from: { id: from }, text } }),
    }),
    e,
  );
}
async function say(text: string, from = 77): Promise<string | null> {
  const raw = await (await webhook(text, from)).text();
  return raw === "ok" ? null : JSON.parse(raw).text;
}

describe("nombres de meseros con acento", () => {
  it("Ángel, ángel y Angel son el mismo mesero", async () => {
    expect(await addWaiter(env.DB, "Ángel")).not.toBeNull();
    expect(await addWaiter(env.DB, "ángel")).toBeNull();
    expect(await addWaiter(env.DB, "Angel")).toBeNull();
    expect((await findWaiter(env.DB, "angel"))!.name).toBe("Ángel");
    expect(await removeWaiter(env.DB, "ÁNGEL")).toBe("Ángel");
    expect(await count("waiters")).toBe(0);
  });
});

describe("ADMIN_CODE desde una cuenta que ya está dada de alta", () => {
  it("no llega al modelo ni se guarda, y le dice qué pasa", async () => {
    await seed();
    await linkTelegram(77, "mesero");
    expect(await say("codigo-de-la-duena-2026")).toBe(
      "Esta cuenta de Telegram es del mesero Juan. Para entrar como dueña usa otra cuenta, o da de baja a Juan y vuelve a escribirlo.",
    );
    await linkTelegram(88, "admin");
    expect(await say("codigo-de-la-duena-2026", 88)).toBe("Ya te reconozco como la dueña.");
    expect(await count("turns")).toBe(0);
    expect(await count("admins", "telegram_id = 77")).toBe(0);
  });
});

describe("código de invitación con más texto", () => {
  it("lo encuentra en el mensaje que le reenvió la dueña o en una frase", () => {
    const forwarded = "Pásale a Pedro este código: 4821 0937\nQue se lo escriba al bot de Telegram. Sirve una sola vez y vence el martes 22 de diciembre a las 2:37 a.m.";
    expect(inviteCodeIn(forwarded)).toBe("48210937");
    expect(inviteCodeIn("mi código es 48210937.")).toBe("48210937");
    expect(inviteCodeIn("4821-0937")).toBe("48210937");
    expect(inviteCodeIn("1111 2222 y 3333 4444")).toBeNull(); // dos códigos: no adivina
    expect(inviteCodeIn("hola")).toBeNull();
  });

  it("un mesero que ya recibió la petición entra pegando el mensaje completo", async () => {
    const invite = (await addWaiter(env.DB, "Pedro"))!;
    expect(await say("hola")).toBe(ASK_CODE);
    const pasted = `Pásale a Pedro este código: ${invite.code.slice(0, 4)} ${invite.code.slice(4)}\nQue se lo escriba al bot.`;
    expect(await say(pasted)).toContain("Listo, Pedro");
  });
});

describe("webhook con el secreto vacío", () => {
  it("no acepta nada si TELEGRAM_WEBHOOK_SECRET está vacío", async () => {
    const res = await webhook("hola", 77, "", { ...env, TELEGRAM_WEBHOOK_SECRET: "" });
    expect(res.status).toBe(401);
  });
});

describe("si falla guardar el contexto después de guardar la orden", () => {
  it("el mesero recibe su confirmación y la tablet su aviso", async () => {
    const ids = await seed();
    vi.spyOn(console, "error").mockImplementation(() => {});
    const db = new Proxy(env.DB, {
      get(target: any, prop) {
        if (prop === "prepare") {
          return (sql: string) => {
            if (sql.includes("INSERT INTO waiter_context")) {
              return { bind: () => ({ run: async () => { throw new Error("D1 caído"); } }) };
            }
            return target.prepare(sql);
          };
        }
        const value = target[prop];
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const model = fakeModel({
      mesero_classify: { intent: "order" },
      mesero_order: { label: "mesa 1", items: [{ product_id: ids["refresco"], requested: "refresco", details: null, quantity: 1 }] },
    });
    const { reply, kitchen } = await handleMessage({ ...env, DB: db }, AS_WAITER, "mesa 1 un refresco", model);
    expect(reply).toBe("Listo, agregué 1 platillo(s) a la orden 'mesa 1'.");
    expect(kitchen).toHaveLength(1);
    expect(await count("order_items")).toBe(1);
  });
});
