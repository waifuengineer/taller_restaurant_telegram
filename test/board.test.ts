import { describe, expect, it } from "vitest";
import { dailyCode } from "../src/access";
import { handleRequest } from "../src/app";
import { count, env, fakeModel, seed, WAITER } from "./helpers";

const BASE = "https://taqueria.test";

async function login(): Promise<string> {
  const form = new FormData();
  form.set("codigo", await dailyCode("secreto-codigo"));
  const res = await handleRequest(new Request(`${BASE}/entrar`, { method: "POST", body: form }), env);
  return res.headers.get("Set-Cookie")!.split(";")[0];
}

/** Conecta una "tablet" y junta lo que le llega por el WebSocket. */
async function connectTablet(cookie: string) {
  const res = await handleRequest(
    new Request(`${BASE}/ws`, { headers: { Upgrade: "websocket", Cookie: cookie, Origin: BASE } }),
    env,
  );
  expect(res.status).toBe(101);
  const ws = res.webSocket!;
  const messages: string[] = [];
  let waiting: (() => void) | null = null;
  ws.addEventListener("message", (event) => {
    messages.push(String(event.data));
    waiting?.();
  });
  ws.accept();
  return {
    ws,
    messages,
    /** Espera hasta tener `n` mensajes. */
    async until(n: number) {
      while (messages.length < n) await new Promise<void>((resolve) => (waiting = resolve));
      return messages[n - 1];
    },
  };
}

function order(ids: Record<string, string>, label: string, product: string, quantity = 1) {
  return fakeModel({
    mesero_classify: { intent: "order" },
    mesero_order: { label, items: [{ product_id: ids[product], requested: product, details: null, quantity }] },
  });
}

async function chat(text: string, model: ReturnType<typeof fakeModel>) {
  const res = await handleRequest(
    new Request(`${BASE}/dev/chat`, { method: "POST", body: JSON.stringify({ phone: WAITER, text }) }),
    env,
    { model },
  );
  return ((await res.json()) as { reply: string }).reply;
}

describe("entrar al tablero", () => {
  it("sin cookie muestra el formulario del código", async () => {
    const res = await handleRequest(new Request(`${BASE}/sesion`), env);
    expect(await res.text()).toContain('hx-post="/entrar"');
  });

  it("con el código correcto deja la cookie y muestra el tablero", async () => {
    const cookie = await login();
    const res = await handleRequest(new Request(`${BASE}/sesion`, { headers: { Cookie: cookie } }), env);
    expect(await res.text()).toContain('ws-connect="/ws"');
  });

  it("un código equivocado no entra, y al quinto bloquea", async () => {
    const tryCode = async (codigo: string) => {
      const form = new FormData();
      form.set("codigo", codigo);
      return handleRequest(
        new Request(`${BASE}/entrar`, { method: "POST", body: form, headers: { "CF-Connecting-IP": "9.9.9.9" } }),
        env,
      );
    };
    const wrong = (await dailyCode("secreto-codigo")) === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i++) {
      const res = await tryCode(wrong);
      expect(res.headers.get("Set-Cookie")).toBeNull();
    }
    const blocked = await tryCode(await dailyCode("secreto-codigo"));
    expect(await blocked.text()).toContain("Demasiados intentos");
    expect(blocked.headers.get("Set-Cookie")).toBeNull();
  });

  it("el WebSocket y la X no abren sin cookie", async () => {
    const ws = await handleRequest(new Request(`${BASE}/ws`, { headers: { Upgrade: "websocket" } }), env);
    expect(ws.status).toBe(401);
    const x = await handleRequest(new Request(`${BASE}/comandas/1/despachar`, { method: "POST" }), env);
    expect(x.status).toBe(401);
  });

  it("el WebSocket rechaza otro origen", async () => {
    const cookie = await login();
    const res = await handleRequest(
      new Request(`${BASE}/ws`, { headers: { Upgrade: "websocket", Cookie: cookie, Origin: "https://otro.sitio" } }),
      env,
    );
    expect(res.status).toBe(403);
  });
});

describe("tablero en vivo", () => {
  it("al conectar llega el tablero completo con lo pendiente", async () => {
    const ids = await seed();
    await chat("mesa 1 dos de asada", order(ids, "mesa 1", "taco de asada", 2));
    const tablet = await connectTablet(await login());
    const first = await tablet.until(1);
    expect(first).toContain('<div id="tablero" hx-swap-oob="true">');
    expect(first).toContain("mesa 1");
    expect(first).toContain("taco de asada");
    tablet.ws.close();
  });

  it("una orden nueva se cuelga al final; lo que se agrega actualiza la card", async () => {
    const ids = await seed();
    const tablet = await connectTablet(await login());
    await tablet.until(1);

    await chat("mesa 1 un asada", order(ids, "mesa 1", "taco de asada"));
    const added = await tablet.until(2);
    expect(added).toContain('hx-swap-oob="beforeend:#tablero"');
    expect(added).toMatch(/id="comanda-\d+"/);

    await chat("mesa 1 un refresco", order(ids, "mesa 1", "refresco"));
    const updated = await tablet.until(3);
    expect(updated).toContain('class="card corregida" hx-swap-oob="true"');
    expect(updated).toContain("refresco");
    tablet.ws.close();
  });

  it("los nombres que escribe el mesero se escapan", async () => {
    const ids = await seed();
    const tablet = await connectTablet(await login());
    await tablet.until(1);
    await chat("mesa <script>", order(ids, "<script>alert(1)</script>", "burrito"));
    const msg = await tablet.until(2);
    expect(msg).not.toContain("<script>");
    expect(msg).toContain("&lt;script&gt;");
    tablet.ws.close();
  });

  it("la X despacha la comanda, todas las tablets la quitan y se puede deshacer", async () => {
    const ids = await seed();
    const cookie = await login();
    await chat("mesa 1 un asada", order(ids, "mesa 1", "taco de asada"));
    const ticket = await env.DB.prepare("SELECT id FROM tickets").first<{ id: number }>();

    const a = await connectTablet(cookie);
    const b = await connectTablet(cookie);
    await a.until(1);
    await b.until(1);

    const x = await handleRequest(
      new Request(`${BASE}/comandas/${ticket!.id}/despachar`, { method: "POST", headers: { Cookie: cookie } }),
      env,
    );
    expect(x.status).toBe(204);
    for (const tablet of [a, b]) {
      const msg = await tablet.until(2);
      expect(msg).toContain(`<div id="comanda-${ticket!.id}" hx-swap-oob="delete">`);
      expect(msg).toContain(`/comandas/${ticket!.id}/deshacer`);
    }
    expect(await count("tickets", "status = 'pending'")).toBe(0);

    await handleRequest(
      new Request(`${BASE}/comandas/${ticket!.id}/deshacer`, { method: "POST", headers: { Cookie: cookie } }),
      env,
    );
    const back = await a.until(3);
    expect(back).toContain('<div id="tablero" hx-swap-oob="true">');
    expect(back).toContain(`comanda-${ticket!.id}`);
    expect(await count("tickets", "status = 'pending'")).toBe(1);
    a.ws.close();
    b.ws.close();
  });

  it("lo que se pide después de despachar sale en una card nueva solo con eso", async () => {
    const ids = await seed();
    const cookie = await login();
    await chat("mesa 1 un asada", order(ids, "mesa 1", "taco de asada"));
    const first = await env.DB.prepare("SELECT id FROM tickets").first<{ id: number }>();
    await handleRequest(
      new Request(`${BASE}/comandas/${first!.id}/despachar`, { method: "POST", headers: { Cookie: cookie } }),
      env,
    );
    const tablet = await connectTablet(cookie);
    expect(await tablet.until(1)).not.toContain("comanda-");

    await chat("mesa 1 un burrito", order(ids, "mesa 1", "burrito"));
    const msg = await tablet.until(2);
    expect(msg).toContain("beforeend:#tablero");
    expect(msg).toContain("burrito");
    expect(msg).not.toContain("taco de asada");
    tablet.ws.close();
  });
});

describe("chat de desarrollo", () => {
  it("/codigo da el código del día sin Telegram", async () => {
    const res = await handleRequest(
      new Request(`${BASE}/dev/chat`, { method: "POST", body: JSON.stringify({ phone: WAITER, text: "/codigo" }) }),
      env,
    );
    expect(((await res.json()) as { reply: string }).reply).toBe(await dailyCode("secreto-codigo"));
  });

  it("no existe si DEV_CHAT no está prendido", async () => {
    const res = await handleRequest(
      new Request(`${BASE}/dev/chat`, { method: "POST", body: JSON.stringify({ phone: WAITER, text: "hola" }) }),
      { ...env, DEV_CHAT: undefined },
    );
    expect(res.status).toBe(404);
  });
});
