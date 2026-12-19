// Contexto del mesero que dura minutos (antes en Redis): la orden que tiene "en mano"
// y los ítems que mandó sin decir la mesa. Cada escritura renueva el vencimiento.
import type { OrderItem } from "./orders";

export const CONTEXT_TTL_MS = 5 * 60 * 1000;

type Row = { active_order_id: string | null; pending_items: string | null };

async function read(db: D1Database, waiterId: string): Promise<Row | null> {
  return db
    .prepare("SELECT active_order_id, pending_items FROM waiter_context WHERE waiter_id = ? AND expires_at > ?")
    .bind(waiterId, Date.now())
    .first<Row>();
}

async function write(db: D1Database, waiterId: string, activeOrderId: string | null, pendingItems: OrderItem[] | null) {
  await db
    .prepare(
      `INSERT INTO waiter_context (waiter_id, active_order_id, pending_items, expires_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (waiter_id) DO UPDATE SET
         active_order_id = excluded.active_order_id,
         pending_items = excluded.pending_items,
         expires_at = excluded.expires_at`,
    )
    .bind(waiterId, activeOrderId, pendingItems ? JSON.stringify(pendingItems) : null, Date.now() + CONTEXT_TTL_MS)
    .run();
}

export async function getActiveOrder(db: D1Database, waiterId: string): Promise<string | null> {
  return (await read(db, waiterId))?.active_order_id ?? null;
}

export async function setActiveOrder(db: D1Database, waiterId: string, orderId: string): Promise<void> {
  const row = await read(db, waiterId);
  await write(db, waiterId, orderId, row?.pending_items ? JSON.parse(row.pending_items) : null);
}

export async function clearActiveOrder(db: D1Database, waiterId: string): Promise<void> {
  const row = await read(db, waiterId);
  await write(db, waiterId, null, row?.pending_items ? JSON.parse(row.pending_items) : null);
}

export async function getPendingItems(db: D1Database, waiterId: string): Promise<OrderItem[] | null> {
  const row = await read(db, waiterId);
  return row?.pending_items ? JSON.parse(row.pending_items) : null;
}

export async function setPendingItems(db: D1Database, waiterId: string, items: OrderItem[]): Promise<void> {
  const row = await read(db, waiterId);
  await write(db, waiterId, row?.active_order_id ?? null, items);
}

export async function clearPendingItems(db: D1Database, waiterId: string): Promise<void> {
  const row = await read(db, waiterId);
  await write(db, waiterId, row?.active_order_id ?? null, null);
}
