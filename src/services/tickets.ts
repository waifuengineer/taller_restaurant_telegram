// Comandas: los papelitos que ve el cocinero.
import type { OrderItem } from "./orders";

export type Ticket = {
  id: number;
  order_id: string;
  label: string;
  status: "pending" | "dispatched";
  created_at: number;
  dispatched_at: number | null;
  items: OrderItem[];
};

type ItemRow = OrderItem & { ticket_id: number };

function attach(tickets: Omit<Ticket, "items">[], items: ItemRow[]): Ticket[] {
  return tickets.map((t) => ({ ...t, items: items.filter((r) => r.ticket_id === t.id) }));
}

export async function getTicket(db: D1Database, id: number): Promise<Ticket | null> {
  const row = await db.prepare("SELECT * FROM tickets WHERE id = ?").bind(id).first<Omit<Ticket, "items">>();
  if (!row) return null;
  const { results } = await db
    .prepare("SELECT ticket_id, product_id, product_name, details FROM order_items WHERE ticket_id = ? ORDER BY id")
    .bind(id)
    .all<ItemRow>();
  return attach([row], results)[0];
}

/** Las comandas pendientes, en orden de llegada. Dos consultas, sin importar cuántas sean. */
export async function listPendingTickets(db: D1Database): Promise<Ticket[]> {
  const { results: tickets } = await db
    .prepare("SELECT * FROM tickets WHERE status = 'pending' ORDER BY id")
    .all<Omit<Ticket, "items">>();
  if (tickets.length === 0) return [];
  const { results: items } = await db
    .prepare(
      `SELECT order_items.ticket_id, order_items.product_id, order_items.product_name, order_items.details
       FROM order_items JOIN tickets ON tickets.id = order_items.ticket_id
       WHERE tickets.status = 'pending' ORDER BY order_items.id`,
    )
    .all<ItemRow>();
  return attach(tickets, items);
}

export async function dispatchTicket(db: D1Database, id: number): Promise<boolean> {
  const result = await db
    .prepare("UPDATE tickets SET status = 'dispatched', dispatched_at = ? WHERE id = ? AND status = 'pending'")
    .bind(Date.now(), id)
    .run();
  return result.meta.changes > 0;
}

export async function undoDispatch(db: D1Database, id: number): Promise<boolean> {
  const result = await db
    .prepare("UPDATE tickets SET status = 'pending', dispatched_at = NULL WHERE id = ? AND status = 'dispatched'")
    .bind(id)
    .run();
  return result.meta.changes > 0;
}
