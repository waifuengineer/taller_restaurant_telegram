// Durable Object "Cocina": guarda los WebSockets de las tablets y les empuja el HTML.
// Usa la API de hibernación: si nadie pide nada, se duerme y no gasta.
import { DurableObject } from "cloudflare:workers";
import { fullBoard, undoBar } from "./board";
import type { Env } from "./env";
import { listPendingTickets } from "./services/tickets";

export class Cocina extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Latido de la tablet: el runtime contesta "pong" solo, sin despertar al objeto.
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response("Se esperaba un WebSocket", { status: 426 });
    }
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    // Al conectar (o reconectar) la tablet recibe el tablero completo: no se pierde nada.
    server.send(fullBoard(await listPendingTickets(this.env.DB)) + undoBar(null));
    return new Response(null, { status: 101, webSocket: client });
  }

  /** El Worker llama esto cuando cambia una comanda. */
  async broadcast(html: string): Promise<number> {
    let sent = 0;
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(html);
        sent++;
      } catch {
        // Conexión muerta: el runtime la limpia solo.
      }
    }
    return sent;
  }

  async webSocketMessage(): Promise<void> {
    // La tablet no manda nada por aquí: la X grandota va por hx-post.
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    try {
      ws.close(code, reason);
    } catch {
      // Ya estaba cerrada.
    }
  }
}

export function cocinaStub(env: Env) {
  return env.COCINA.get(env.COCINA.idFromName("cocina"));
}
