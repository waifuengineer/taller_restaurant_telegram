// Rutas del Worker. Lo que no está aquí (la página, el CSS, htmx) lo sirve Static Assets.
import { boardShell, loginForm } from "./board";
import { checkCode, clearFailures, dailyCode, hasSession, registerAttempt, sessionCookie } from "./access";
import { handleMessage } from "./brain";
import { cocinaStub } from "./cocina";
import type { Env } from "./env";
import { findWaiter, type Who } from "./services/staff";
import { notifyDispatched, notifyFullBoard, notifyGone, notifyKitchen } from "./kitchen";
import { dispatchTicket, undoDispatch } from "./services/tickets";
import { handleTelegram, type TelegramDeps } from "./telegram";
import { businessDate, startHourOf } from "./time";

// Las pruebas pasan un modelo y una transcripción simulados; en producción salen de TEXT_MODEL y STT_MODEL.
export type Deps = TelegramDeps;

function html(body: string, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  headers.set("Content-Type", "text/html; charset=utf-8");
  return new Response(body, { ...init, headers });
}

function clientIp(request: Request): string {
  return request.headers.get("CF-Connecting-IP") ?? "local";
}

export async function handleRequest(request: Request, env: Env, deps: Deps = {}): Promise<Response> {
  const url = new URL(request.url);
  const { pathname } = url;
  const method = request.method;
  const startHour = startHourOf(env);

  if (method === "POST" && pathname === "/telegram") {
    return handleTelegram(request, env, deps);
  }

  if (method === "GET" && pathname === "/sesion") {
    return html((await hasSession(request, env.CODE_SECRET, startHour)) ? boardShell() : loginForm());
  }

  if (method === "POST" && pathname === "/entrar") {
    const ip = clientIp(request);
    // El intento se cuenta antes de revisar el código, para que no se pueda saltar el tope.
    if ((await registerAttempt(env.DB, ip)).blocked) {
      return html(loginForm("Demasiados intentos. Espera 15 minutos."));
    }
    const form = await request.formData();
    if (!(await checkCode(env.CODE_SECRET, String(form.get("codigo") ?? ""), startHour))) {
      return html(loginForm("Código incorrecto."));
    }
    await clearFailures(env.DB, ip);
    return html(boardShell(), { headers: { "Set-Cookie": await sessionCookie(env.CODE_SECRET, startHour) } });
  }

  if (method === "GET" && pathname === "/ws") {
    if (request.headers.get("Upgrade") !== "websocket") return new Response("Se esperaba un WebSocket", { status: 426 });
    const origin = request.headers.get("Origin");
    if (origin && origin !== url.origin) return new Response("Origen no permitido", { status: 403 });
    if (!(await hasSession(request, env.CODE_SECRET, startHour))) return new Response("Sin sesión", { status: 401 });
    return cocinaStub(env).fetch(request);
  }

  const ticketRoute = pathname.match(/^\/comandas\/(\d+)\/(despachar|deshacer)$/);
  if (method === "POST" && ticketRoute) {
    if (!(await hasSession(request, env.CODE_SECRET, startHour))) return new Response("Sin sesión", { status: 401 });
    const id = Number(ticketRoute[1]);
    if (ticketRoute[2] === "despachar") {
      const dispatched = await dispatchTicket(env.DB, id);
      // Si ya estaba despachada, la card que quedó en esta tablet es vieja: se quita igual.
      await quietly(() => (dispatched ? notifyDispatched(env, id) : notifyGone(env, id)));
    } else if (await undoDispatch(env.DB, id)) {
      await quietly(() => notifyFullBoard(env));
    }
    return new Response(null, { status: 204 });
  }

  // Solo para desarrollo: hablar con el cerebro sin Telegram (npm run chat).
  if (method === "POST" && pathname === "/dev/chat" && env.DEV_CHAT === "1") {
    // `as` es "dueña" o el nombre de un mesero ya dado de alta.
    const { as, text } = (await request.json()) as { as: string; text: string };
    if (text.trim() === "/codigo") return Response.json({ reply: await dailyCode(env.CODE_SECRET, businessDate(startHour)) });
    let who: Who;
    if (as === "dueña") {
      who = { role: "admin", id: "admin-dev", name: "dueña" };
    } else {
      const waiter = await findWaiter(env.DB, as);
      if (!waiter) return Response.json({ reply: `No hay un mesero que se llame ${as}. Dalo de alta como la dueña.` });
      who = { role: "mesero", id: waiter.id, name: waiter.name };
    }
    const { reply, kitchen } = await handleMessage(env, who, text, deps.model);
    await notifyKitchen(env, kitchen);
    return Response.json({ reply });
  }

  return new Response("No encontrado", { status: 404 });
}

/** Avisar a las tablets: lo de D1 ya quedó; si el aviso falla, se ponen al día al reconectar. */
async function quietly(notify: () => Promise<void>): Promise<void> {
  try {
    await notify();
  } catch (error) {
    console.error("No se pudo avisar a la cocina", error);
  }
}
