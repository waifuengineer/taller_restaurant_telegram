// Contexto del mesero que dura minutos (antes en Redis): la orden que tiene "en mano"
// y los ítems que mandó sin decir la mesa. Cada escritura renueva el vencimiento.
import type { OrderItem } from "./orders";

export const CONTEXT_TTL_MS = 5 * 60 * 1000;

type Row = { active_order_id: string | null; pending_items: string | null };

async function read(db: D1Database, phone: string): Promise<Row | null> {
  return db
    .prepare("SELECT active_order_id, pending_items FROM waiter_context WHERE phone = ? AND expires_at > ?")
    .bind(phone, Date.now())
    .first<Row>();
}

async function write(db: D1Database, phone: string, activeOrderId: string | null, pendingItems: OrderItem[] | null) {
  await db
    .prepare(
      `INSERT INTO waiter_context (phone, active_order_id, pending_items, expires_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (phone) DO UPDATE SET
         active_order_id = excluded.active_order_id,
         pending_items = excluded.pending_items,
         expires_at = excluded.expires_at`,
    )
    .bind(phone, activeOrderId, pendingItems ? JSON.stringify(pendingItems) : null, Date.now() + CONTEXT_TTL_MS)
    .run();
}

export async function getActiveOrder(db: D1Database, phone: string): Promise<string | null> {
  return (await read(db, phone))?.active_order_id ?? null;
}

export async function setActiveOrder(db: D1Database, phone: string, orderId: string): Promise<void> {
  const row = await read(db, phone);
  await write(db, phone, orderId, row?.pending_items ? JSON.parse(row.pending_items) : null);
}

export async function clearActiveOrder(db: D1Database, phone: string): Promise<void> {
  const row = await read(db, phone);
  await write(db, phone, null, row?.pending_items ? JSON.parse(row.pending_items) : null);
}

export async function getPendingItems(db: D1Database, phone: string): Promise<OrderItem[] | null> {
  const row = await read(db, phone);
  return row?.pending_items ? JSON.parse(row.pending_items) : null;
}

export async function setPendingItems(db: D1Database, phone: string, items: OrderItem[]): Promise<void> {
  const row = await read(db, phone);
  await write(db, phone, row?.active_order_id ?? null, items);
}

export async function clearPendingItems(db: D1Database, phone: string): Promise<void> {
  const row = await read(db, phone);
  await write(db, phone, row?.active_order_id ?? null, null);
}
