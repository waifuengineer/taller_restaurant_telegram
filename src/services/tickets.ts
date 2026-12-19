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

async function withItems(db: D1Database, tickets: Omit<Ticket, "items">[]): Promise<Ticket[]> {
  if (tickets.length === 0) return [];
  const ids = tickets.map((t) => t.id);
  const { results } = await db
    .prepare(
      `SELECT ticket_id, product_id, product_name, details FROM order_items
       WHERE ticket_id IN (${ids.map(() => "?").join(",")}) ORDER BY id`,
    )
    .bind(...ids)
    .all<OrderItem & { ticket_id: number }>();
  return tickets.map((t) => ({ ...t, items: results.filter((r) => r.ticket_id === t.id) }));
}

export async function getTicket(db: D1Database, id: number): Promise<Ticket | null> {
  const row = await db.prepare("SELECT * FROM tickets WHERE id = ?").bind(id).first<Omit<Ticket, "items">>();
  if (!row) return null;
  return (await withItems(db, [row]))[0];
}

/** Las comandas pendientes, en orden de llegada. */
export async function listPendingTickets(db: D1Database): Promise<Ticket[]> {
  const { results } = await db
    .prepare("SELECT * FROM tickets WHERE status = 'pending' ORDER BY id")
    .all<Omit<Ticket, "items">>();
  return withItems(db, results);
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
