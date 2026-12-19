// Avisarle a la cocina: convierte los cambios de comandas en HTML y lo manda al Durable Object.
import { appendCard, deleteCard, fullBoard, replaceCard, undoBar } from "./board";
import { cocinaStub } from "./cocina";
import type { Env, KitchenChange } from "./env";
import { getTicket, listPendingTickets } from "./services/tickets";

export async function notifyKitchen(env: Env, changes: KitchenChange[]): Promise<void> {
  if (changes.length === 0) return;
  const parts: string[] = [];
  for (const change of changes) {
    if (change.type === "removed") {
      parts.push(deleteCard(change.ticketId));
      continue;
    }
    const ticket = await getTicket(env.DB, change.ticketId);
    if (!ticket || ticket.status !== "pending") continue;
    // Si la tablet se conectó justo entre que se guardó y este aviso, ya la trae del
    // tablero completo; la página quita la repetida (ver index.html).
    parts.push(change.type === "new" ? appendCard(ticket) : replaceCard(ticket));
  }
  if (parts.length > 0) await cocinaStub(env).broadcast(parts.join(""));
}

export async function notifyDispatched(env: Env, ticketId: number): Promise<void> {
  const ticket = await getTicket(env.DB, ticketId);
  await cocinaStub(env).broadcast(deleteCard(ticketId) + undoBar(ticket));
}

/** Una comanda que ya no está pendiente: solo se quita de las tablets. */
export async function notifyGone(env: Env, ticketId: number): Promise<void> {
  await cocinaStub(env).broadcast(deleteCard(ticketId));
}

export async function notifyFullBoard(env: Env): Promise<void> {
  await cocinaStub(env).broadcast(fullBoard(await listPendingTickets(env.DB)) + undoBar(null));
}
