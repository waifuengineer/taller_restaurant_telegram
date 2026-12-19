// Pruebas de los errores que encontró la revisión antes del merge. Cada una falla con el código viejo.
import { afterEach, describe, expect, it, vi } from "vitest";
import { dailyCode } from "../src/access";
import { handleRequest } from "../src/app";
import { handleMessage, REJECTION } from "../src/brain";
import { MAX_QUANTITY } from "../src/brain/mesero";
import { findOpenOrder, openOrder } from "../src/services/orders";
import { listPendingTickets } from "../src/services/tickets";
import { geminiText } from "../src/speech";
import { ADMIN, count, env, fakeModel, seed, WAITER } from "./helpers";

afterEach(() => vi.useRealTimers());

const order = (ids: Record<string, string>, label: string | null, product: string, quantity = 1) =>
  fakeModel({
    mesero_classify: { intent: "order" },
    mesero_order: { label, items: [{ product_id: ids[product], requested: product, details: null, quantity }] },
  });
const onlyLabel = (label: string) =>
  fakeModel({ mesero_classify: { intent: "order" }, mesero_order: { label, items: [] } });

describe("ítems que esperan su mesa", () => {
  it("si la siguiente orden trae mesa, lo que esperaba se va con ella y no con otra mesa", async () => {
    const ids = await seed();
    await handleMessage(env, WAITER, "dos de asada", order(ids, null, "taco de asada", 2));
    const { reply } = await handleMessage(env, WAITER, "mesa 3 un refresco", order(ids, "mesa 3", "refresco"));
    expect(reply).toBe("Listo, agregué 3 platillo(s) a la orden 'mesa 3' (incluye 2 que tenías anotado(s)).");
    expect((await findOpenOrder(env.DB, "mesa 3"))!.items).toHaveLength(3);

    // Cambiar a otra mesa ya no arrastra los asada.
    const moved = await handleMessage(env, WAITER, "mesa 5", onlyLabel("mesa 5"));
    expect(moved.reply).toBe("No hay orden abierta con la clave 'mesa 5'. ¿Qué quieres ordenar?");
    expect(await findOpenOrder(env.DB, "mesa 5")).toBeNull();
  });

  it("dos mensajes sin mesa se juntan, no se pisan", async () => {
    const ids = await seed();
    await handleMessage(env, WAITER, "dos de asada", order(ids, null, "taco de asada", 2));
    await handleMessage(env, WAITER, "y un refresco", order(ids, null, "refresco"));
    const { reply } = await handleMessage(env, WAITER, "mesa 1", onlyLabel("mesa 1"));
    expect(reply).toBe("Orden 'mesa 1' con 3 platillo(s) anotado(s).");
  });
});

describe("cantidades enormes", () => {
  it(`más de ${MAX_QUANTITY} de un platillo se pregunta en vez de capturarse`, async () => {
    const ids = await seed();
    const { reply } = await handleMessage(env, WAITER, "mesa 1 mil de asada", order(ids, "mesa 1", "taco de asada", 1000));
    expect(reply).toContain("¿Seguro que son 1000 de taco de asada?");
    expect(await count("order_items")).toBe(0);
  });
});

describe("rol antes que modelo", () => {
  it("un número sin alta recibe el rechazo aunque falte la llave del modelo", async () => {
    const { reply } = await handleMessage({ ...env, TEXT_MODEL: "gpt-5.4-mini" }, "+528199999999", "hola");
    expect(reply).toBe(REJECTION);
  });
});

describe("comandas", () => {
  it("el tablero aguanta más de 100 comandas pendientes", async () => {
    const ids = await seed();
    const item = { product_id: ids["refresco"], product_name: "refresco", details: null, unit_price_cents: 2500 };
    for (let i = 1; i <= 105; i++) await openOrder(env.DB, `mesa ${i}`, WAITER, [item]);
    const tickets = await listPendingTickets(env.DB);
    expect(tickets).toHaveLength(105);
    expect(tickets.every((t) => t.items.length === 1)).toBe(true);
  });
});

let updateId = 5000;
function webhook(text: string): Request {
  return new Request("https://taqueria.test/telegram", {
    method: "POST",
    headers: { "X-Telegram-Bot-Api-Secret-Token": "secreto-telegram" },
    body: JSON.stringify({ update_id: updateId++, message: { chat: { id: 77 }, from: { id: 77 }, text } }),
  });
}
async function linkPhone(phone: string) {
  await env.DB.prepare("INSERT INTO telegram_users (telegram_id, phone, created_at) VALUES (77, ?, ?)")
    .bind(phone, Date.now())
    .run();
}

describe("webhook después de guardar", () => {
  it("si avisarle a la tablet falla, el mesero recibe su confirmación (y no la manda otra vez)", async () => {
    const ids = await seed();
    await linkPhone(WAITER);
    const brokenKitchen = {
      ...env,
      COCINA: {
        idFromName: () => {
          throw new Error("Durable Object caído");
        },
      },
    } as unknown as typeof env;
    const body: any = await (
      await handleRequest(webhook("mesa 1 un asada"), brokenKitchen, { model: order(ids, "mesa 1", "taco de asada") })
    ).json();
    expect(body.text).toBe("Listo, agregué 1 platillo(s) a la orden 'mesa 1'.");
    expect(await count("order_items")).toBe(1);
  });

  it("/codigo@MiBot funciona igual que /codigo y dice a qué hora cambia", async () => {
    await linkPhone(ADMIN);
    const body: any = await (await handleRequest(webhook("/codigo@TaqueriaBot"), env)).json();
    expect(body.text).toContain(await dailyCode("secreto-codigo"));
    expect(body.text).toContain("Cambia todos los días a las 6:00.");
  });

  it("el detalle de un error para la dueña se recorta", async () => {
    await linkPhone(ADMIN);
    const longError = fakeModel({});
    longError.withStructuredOutput = () => ({
      invoke: async () => {
        throw new Error("x".repeat(10_000));
      },
    });
    const body: any = await (await handleRequest(webhook("hola"), env, { model: longError })).json();
    expect(body.text.length).toBeLessThan(500);
  });
});

describe("tablero a medianoche", () => {
  it("la X sigue funcionando después de las 12 con la cookie de la noche", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-19T05:30:00Z")); // 11:30 PM del 18
    const ids = await seed();
    const form = new FormData();
    form.set("codigo", await dailyCode("secreto-codigo", "2026-12-18"));
    const login = await handleRequest(new Request("https://taqueria.test/entrar", { method: "POST", body: form }), env);
    const cookie = login.headers.get("Set-Cookie")!.split(";")[0];
    await handleMessage(env, WAITER, "mesa 1 un asada", order(ids, "mesa 1", "taco de asada"));
    const ticket = await env.DB.prepare("SELECT id FROM tickets").first<{ id: number }>();

    vi.setSystemTime(new Date("2026-12-19T06:10:00Z")); // 12:10 AM del 19
    const x = await handleRequest(
      new Request(`https://taqueria.test/comandas/${ticket!.id}/despachar`, { method: "POST", headers: { Cookie: cookie } }),
      env,
    );
    expect(x.status).toBe(204);
  });
});

describe("respuesta de Gemini", () => {
  it("lee el texto de steps, de outputs o de output_text", () => {
    expect(geminiText({ steps: [{ type: "model_output", content: [{ type: "text", text: "mesa 1" }] }] })).toBe("mesa 1");
    expect(geminiText({ outputs: [{ type: "text", text: "mesa 2" }] })).toBe("mesa 2");
    expect(geminiText({ output_text: " mesa 3 " })).toBe("mesa 3");
    expect(geminiText({})).toBe("");
  });
});
