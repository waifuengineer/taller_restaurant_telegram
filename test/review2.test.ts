// Pruebas de la segunda revisión antes del merge. Cada una falla con el código anterior.
import { runInDurableObject } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { dailyCode } from "../src/access";
import { handleRequest } from "../src/app";
import { handleMessage } from "../src/brain";
import { createModel } from "../src/brain/model";
import { ask, MODEL_TIMEOUT_MS } from "../src/brain/shared";
import { normalizePhone } from "../src/services/catalog";
import { Cocina, cocinaStub, SESSION_EXPIRED } from "../src/cocina";
import type { Env, Model } from "../src/env";
import { appendItems, closeOrder, openOrder, type OrderItem } from "../src/services/orders";
import { dispatchTicket, getTicket } from "../src/services/tickets";
import { createTranscriber, downloadTelegramFile } from "../src/speech";
import { startHourOf } from "../src/time";
import { ADMIN, count, env, fakeModel, seed, WAITER } from "./helpers";

afterEach(() => vi.restoreAllMocks());

const BASE = "https://taqueria.test";

async function login(): Promise<string> {
  const form = new FormData();
  form.set("codigo", await dailyCode("secreto-codigo"));
  const res = await handleRequest(new Request(`${BASE}/entrar`, { method: "POST", body: form }), env);
  return res.headers.get("Set-Cookie")!.split(";")[0];
}

async function connectTablet(cookie: string) {
  const res = await handleRequest(
    new Request(`${BASE}/ws`, { headers: { Upgrade: "websocket", Cookie: cookie, Origin: BASE } }),
    env,
  );
  const ws = res.webSocket!;
  const messages: string[] = [];
  let waiting: (() => void) | null = null;
  ws.addEventListener("message", (event) => {
    messages.push(String(event.data));
    waiting?.();
  });
  ws.accept();
  return {
    messages,
    async until(n: number) {
      while (messages.length < n) await new Promise<void>((resolve) => (waiting = resolve));
      return messages[n - 1];
    },
  };
}

async function newOrder(label = "mesa 1") {
  const ids = await seed();
  const item: OrderItem = { product_id: ids["taco de asada"], product_name: "taco de asada", details: null };
  return { item, ...(await openOrder(env.DB, label, WAITER, [item])) };
}

describe("alta de meseros", () => {
  const addWaiter = (phone: string) =>
    fakeModel({ admin_classify: { intent: "add_waiter" }, admin_add_waiter: { phone } });

  it("un número de 10 dígitos se guarda con +52, como lo manda Telegram", async () => {
    expect(normalizePhone("81 1234 5678")).toBe("+528112345678");
    const { reply } = await handleMessage(env, ADMIN, "da de alta al 81 1234 5678", addWaiter("81 1234 5678"));
    expect(reply).toBe("Mesero +528112345678 dado de alta correctamente.");
    expect(await count("waiters", "phone = ?", "+528112345678")).toBe(1);
  });

  it("un número incompleto o vacío no da de alta a nadie", async () => {
    for (const phone of ["", "1234"]) {
      const { reply } = await handleMessage(env, ADMIN, "da de alta al mesero", addWaiter(phone));
      expect(reply).toMatch(/No entendí el número/);
    }
    expect(await count("waiters", "phone NOT IN (?)", WAITER)).toBe(0);
  });
});

describe("hora de inicio de la jornada", () => {
  it("vacía o con espacios cuenta como sin poner: 6 AM, no medianoche", () => {
    expect(startHourOf({ BUSINESS_DAY_START_HOUR: "" })).toBe(6);
    expect(startHourOf({ BUSINESS_DAY_START_HOUR: "  " })).toBe(6);
    expect(startHourOf({ BUSINESS_DAY_START_HOUR: " 5 " })).toBe(5);
  });
});

describe("corte de un día que no existe", () => {
  it("el 30 de febrero no se vuelve el 2 de marzo", async () => {
    await seed();
    const model = fakeModel({ admin_classify: { intent: "report" }, admin_report: { date: "2026-02-30" } });
    const { reply } = await handleMessage(env, ADMIN, "corte del 30 de febrero", model);
    expect(reply).toMatch(/No entendí de qué día/);
  });
});

describe("tablet y comandas", () => {
  it("la X sobre una card que ya estaba despachada la quita de la tablet", async () => {
    const { changes } = await newOrder();
    const id = changes[0].ticketId;
    await dispatchTicket(env.DB, id);
    const cookie = await login();
    const tablet = await connectTablet(cookie);
    await tablet.until(1);
    const res = await handleRequest(
      new Request(`${BASE}/comandas/${id}/despachar`, { method: "POST", headers: { Cookie: cookie } }),
      env,
    );
    expect(res.status).toBe(204);
    expect(await tablet.until(2)).toContain(`id="comanda-${id}" hx-swap-oob="delete"`);
  });

  it("si avisar a la tablet falla, la X igual contesta 204 y la comanda queda despachada", async () => {
    const { changes } = await newOrder();
    const id = changes[0].ticketId;
    const cookie = await login();
    const broken = {
      ...env,
      COCINA: { idFromName: () => ({}), get: () => ({ broadcast: async () => { throw new Error("DO caído"); } }) },
    } as unknown as Env;
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await handleRequest(
      new Request(`${BASE}/comandas/${id}/despachar`, { method: "POST", headers: { Cookie: cookie } }),
      broken,
    );
    expect(res.status).toBe(204);
    expect((await getTicket(env.DB, id))!.status).toBe("dispatched");
  });
});

describe("sesión de la tablet abierta después de las 6 AM", () => {
  it("un WebSocket de una jornada pasada se cierra en el siguiente aviso; el de hoy recibe", async () => {
    const result = await runInDurableObject(cocinaStub(env) as unknown as DurableObjectStub<Cocina>, async (instance, state) => {
      const open = (tag: string) => {
        const [client, server] = Object.values(new WebSocketPair());
        state.acceptWebSocket(server, [tag]);
        client.accept();
        const got: { messages: string[]; closed: number | null } = { messages: [], closed: null };
        client.addEventListener("message", (e) => {
          got.messages.push(String(e.data));
        });
        client.addEventListener("close", (e) => {
          got.closed = e.code;
        });
        return got;
      };
      const yesterday = open("2000-01-01");
      const today = open((instance as any).today());
      await instance.broadcast("<p>hola</p>");
      await new Promise((resolve) => setTimeout(resolve, 20));
      return { yesterday, today };
    });
    expect(result.yesterday.closed).toBe(SESSION_EXPIRED);
    expect(result.yesterday.messages).toEqual([]);
    expect(result.today.messages).toEqual(["<p>hola</p>"]);
  });
});

describe("no se cuelan platillos a una orden que otra petición acaba de cobrar", () => {
  // Una base que, justo antes del batch, deja que otra petición haga su cambio.
  const racing = (before: () => Promise<unknown>) =>
    new Proxy(env.DB, {
      get(target: any, prop) {
        if (prop === "batch") return async (statements: any) => { await before(); return target.batch(statements); };
        const value = target[prop];
        return typeof value === "function" ? value.bind(target) : value;
      },
    }) as D1Database;

  it("ni a una comanda recién despachada ni a una orden recién cobrada", async () => {
    const { item, order, changes } = await newOrder();
    await expect(appendItems(racing(() => dispatchTicket(env.DB, changes[0].ticketId)), order.id, [item])).rejects.toThrow();
    await expect(appendItems(racing(() => closeOrder(env.DB, order.id)), order.id, [item])).rejects.toThrow();
    expect(await count("order_items")).toBe(1);
    expect(await count("tickets")).toBe(1); // sin comanda huérfana
  });
});

describe("límites de tiempo con los proveedores", () => {
  it("cada llamada al modelo lleva su tope de tiempo", async () => {
    const options: unknown[] = [];
    const model: Model = {
      withStructuredOutput: () => ({ invoke: async (_m: unknown[], o?: unknown) => (options.push(o), {}) }),
    };
    await ask(model, "x", {}, "sistema", "hola");
    expect(options).toEqual([{ timeout: MODEL_TIMEOUT_MS }]);
  });

  it("los tres modelos reintentan una sola vez, no seis", () => {
    const keys = { DEEPSEEK_API_KEY: "d", OPENAI_API_KEY: "o", GEMINI_API_KEY: "g" };
    for (const TEXT_MODEL of ["deepseek-flash", "gpt-5.4-mini", "gemini-3.8-flash"]) {
      const model = createModel({ ...env, ...keys, TEXT_MODEL }) as any;
      expect(model.caller.maxRetries).toBe(1);
    }
  });

  it("la voz y la descarga de Telegram no esperan para siempre", async () => {
    const signals: unknown[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      signals.push(init?.signal);
      if (String(input).includes("getFile")) return Response.json({ ok: true, result: { file_path: "v.oga" } });
      if (String(input).includes("api.telegram.org/file")) return new Response(new ArrayBuffer(4));
      if (String(input).includes("openai")) return Response.json({ text: "hola" });
      return Response.json({ output_text: "hola" });
    });
    await downloadTelegramFile("token", "f1");
    await createTranscriber({ ...env, STT_MODEL: "gpt-transcribe", OPENAI_API_KEY: "o" })(new ArrayBuffer(4));
    await createTranscriber({ ...env, STT_MODEL: "gemini-3.8-flash", GEMINI_API_KEY: "g" })(new ArrayBuffer(4));
    expect(signals).toHaveLength(4);
    for (const signal of signals) expect(signal).toBeInstanceOf(AbortSignal);
  });
});
