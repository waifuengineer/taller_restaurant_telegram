// Avisarle a la cocina: convierte los cambios de comandas en HTML y lo manda al Durable Object.
import { appendCard, deleteCard, fullBoard, replaceCard, undoBar } from "./board";
import { cocinaStub } from "./cocina";
import type { Env, KitchenChange } from "./env";
import { getTicket, listPendingTickets, type Ticket } from "./services/tickets";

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
    parts.push(change.type === "new" ? appendCard(ticket) : replaceCard(ticket));
  }
  if (parts.length > 0) await cocinaStub(env).broadcast(parts.join(""));
}

export async function notifyDispatched(env: Env, ticket: Ticket): Promise<void> {
  await cocinaStub(env).broadcast(deleteCard(ticket.id) + undoBar(ticket));
}

export async function notifyFullBoard(env: Env): Promise<void> {
  await cocinaStub(env).broadcast(fullBoard(await listPendingTickets(env.DB)) + undoBar(null));
}
