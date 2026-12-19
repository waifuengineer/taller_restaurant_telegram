import type { KitchenChange } from "../env";
import { formatPrice } from "./catalog";

export type OrderItem = {
  product_id: string;
  product_name: string;
  details: string | null;
  unit_price_cents?: number | null; // precio al momento de pedirlo; null = sin precio
};

export type Order = {
  id: string;
  label: string;
  waiter_phone: string;
  status: "open" | "closed";
  created_at: number;
  closed_at: number | null;
  items: OrderItem[];
};

/** Minúsculas y espacios colapsados: "  Mesa   1 " -> "mesa 1". */
export function normalizeLabel(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, " ");
}

export async function getOrder(db: D1Database, id: string): Promise<Order | null> {
  const order = await db.prepare("SELECT * FROM orders WHERE id = ?").bind(id).first<Order>();
  if (!order) return null;
  const { results } = await db
    .prepare(
      "SELECT product_id, product_name, details, unit_price_cents FROM order_items WHERE order_id = ? ORDER BY id",
    )
    .bind(id)
    .all<OrderItem>();
  return { ...order, items: results };
}

export async function findOpenOrder(db: D1Database, label: string): Promise<Order | null> {
  const row = await db
    .prepare("SELECT id FROM orders WHERE label = ? AND status = 'open'")
    .bind(label)
    .first<{ id: string }>();
  return row ? getOrder(db, row.id) : null;
}

function insertItems(db: D1Database, orderId: string, items: OrderItem[], now: number): D1PreparedStatement[] {
  // Cada ítem va a la comanda pendiente más reciente de la orden, y solo si la orden sigue
  // abierta. Si otra petición la cerró o despachó la comanda en medio, MAX(id) sale NULL,
  // la restricción NOT NULL truena y el batch completo se deshace.
  return items.map((item) =>
    db
      .prepare(
        `INSERT INTO order_items (order_id, ticket_id, product_id, product_name, details, unit_price_cents, created_at)
         SELECT ?, MAX(id), ?, ?, ?, ?, ? FROM tickets
         WHERE order_id = ? AND status = 'pending'
           AND EXISTS (SELECT 1 FROM orders WHERE id = ? AND status = 'open')`,
      )
      .bind(orderId, item.product_id, item.product_name, item.details, item.unit_price_cents ?? null, now, orderId, orderId),
  );
}

function insertTicket(db: D1Database, orderId: string, label: string, now: number): D1PreparedStatement {
  return db
    .prepare("INSERT INTO tickets (order_id, label, status, created_at) VALUES (?, ?, 'pending', ?)")
    .bind(orderId, label, now);
}

async function lastPendingTicket(db: D1Database, orderId: string): Promise<number | null> {
  const row = await db
    .prepare("SELECT MAX(id) AS id FROM tickets WHERE order_id = ? AND status = 'pending'")
    .bind(orderId)
    .first<{ id: number | null }>();
  return row?.id ?? null;
}

/** Abre una orden con al menos un ítem y su primera comanda. */
export async function openOrder(
  db: D1Database,
  label: string,
  waiterPhone: string,
  items: OrderItem[],
): Promise<{ order: Order; changes: KitchenChange[] }> {
  if (items.length === 0) throw new Error("An order needs at least one item");
  const id = crypto.randomUUID();
  const now = Date.now();
  try {
    await db.batch([
      db
        .prepare("INSERT INTO orders (id, label, waiter_phone, status, created_at) VALUES (?, ?, ?, 'open', ?)")
        .bind(id, label, waiterPhone, now),
      insertTicket(db, id, label, now),
      ...insertItems(db, id, items, now),
    ]);
  } catch (err) {
    if (String(err).includes("UNIQUE")) throw new Error(`An open order already exists for label: ${label}`);
    throw err;
  }
  const ticketId = (await lastPendingTicket(db, id))!;
  const order = (await getOrder(db, id))!;
  return { order, changes: [{ type: "new", ticketId }] };
}

/**
 * Suma ítems a una orden abierta. Si su comanda sigue pendiente, van a esa misma card;
 * si ya se despachó, se abre una comanda nueva solo con lo nuevo.
 */
export async function appendItems(
  db: D1Database,
  orderId: string,
  items: OrderItem[],
): Promise<{ order: Order; changes: KitchenChange[] }> {
  const order = await getOrder(db, orderId);
  if (!order) throw new Error(`Order not found: ${orderId}`);
  if (order.status !== "open") throw new Error(`Order is already closed: ${orderId}`);

  const now = Date.now();
  const pending = await lastPendingTicket(db, orderId);
  if (pending !== null) {
    await db.batch(insertItems(db, orderId, items, now));
    return { order: (await getOrder(db, orderId))!, changes: [{ type: "updated", ticketId: pending }] };
  }
  await db.batch([insertTicket(db, orderId, order.label, now), ...insertItems(db, orderId, items, now)]);
  const ticketId = (await lastPendingTicket(db, orderId))!;
  return { order: (await getOrder(db, orderId))!, changes: [{ type: "new", ticketId }] };
}

/** Quita hasta `quantity` unidades de un producto, empezando por las últimas que se pidieron. */
export async function removeItem(
  db: D1Database,
  orderId: string,
  productId: string,
  quantity = 1,
): Promise<{ removed: number; changes: KitchenChange[] }> {
  const order = await getOrder(db, orderId);
  if (!order) throw new Error(`Order not found: ${orderId}`);
  if (order.status !== "open") throw new Error(`Order is already closed: ${orderId}`);

  const { results } = await db
    .prepare(
      `SELECT order_items.id, order_items.ticket_id, tickets.status AS ticket_status
       FROM order_items JOIN tickets ON tickets.id = order_items.ticket_id
       WHERE order_items.order_id = ? AND order_items.product_id = ?
       ORDER BY order_items.id DESC LIMIT ?`,
    )
    .bind(orderId, productId, quantity)
    .all<{ id: number; ticket_id: number; ticket_status: string }>();
  if (results.length === 0) return { removed: 0, changes: [] };

  await db.batch(results.map((row) => db.prepare("DELETE FROM order_items WHERE id = ?").bind(row.id)));

  // Las comandas que siguen en la cocina se actualizan; si se quedan vacías, se quitan.
  const changes: KitchenChange[] = [];
  const pendingTickets = new Set(results.filter((r) => r.ticket_status === "pending").map((r) => r.ticket_id));
  for (const ticketId of pendingTickets) {
    const left = await db
      .prepare("SELECT COUNT(*) AS n FROM order_items WHERE ticket_id = ?")
      .bind(ticketId)
      .first<{ n: number }>();
    if (left!.n === 0) {
      await db.prepare("DELETE FROM tickets WHERE id = ?").bind(ticketId).run();
      changes.push({ type: "removed", ticketId });
    } else {
      changes.push({ type: "updated", ticketId });
    }
  }
  return { removed: results.length, changes };
}

export async function closeOrder(db: D1Database, orderId: string): Promise<void> {
  const result = await db
    .prepare("UPDATE orders SET status = 'closed', closed_at = ? WHERE id = ? AND status = 'open'")
    .bind(Date.now(), orderId)
    .run();
  if (result.meta.changes === 0) throw new Error(`Order not found or already closed: ${orderId}`);
}

/** Agrupa por (nombre, detalles): "- 2 × taco de asada (sin cebolla)". */
export function groupItems(items: OrderItem[]): { name: string; details: string | null; count: number }[] {
  const groups = new Map<string, { name: string; details: string | null; count: number }>();
  for (const item of items) {
    const key = JSON.stringify([item.product_name, item.details]);
    const group = groups.get(key) ?? { name: item.product_name, details: item.details, count: 0 };
    group.count += 1;
    groups.set(key, group);
  }
  return [...groups.values()];
}

/**
 * La cuenta completa: un renglón por (producto, detalles, precio) con su importe y el total.
 * Usa el precio que tenía cada ítem cuando se pidió. Lo que no tenía precio se avisa aparte.
 */
export function billText(order: Order): string {
  const groups = new Map<string, { name: string; details: string | null; price: number | null; count: number }>();
  for (const item of order.items) {
    const price = item.unit_price_cents ?? null;
    const key = JSON.stringify([item.product_name, item.details, price]);
    const group = groups.get(key) ?? { name: item.product_name, details: item.details, price, count: 0 };
    group.count += 1;
    groups.set(key, group);
  }

  let total = 0;
  let unpriced = 0;
  const lines = [...groups.values()].map((g) => {
    const what = g.details ? `${g.count} × ${g.name} (${g.details})` : `${g.count} × ${g.name}`;
    if (g.price === null) {
      unpriced += g.count;
      return `- ${what} (sin precio)`;
    }
    total += g.price * g.count;
    return `- ${what} ${formatPrice(g.price * g.count)}`;
  });

  const count = order.items.length;
  let text = `Cuenta de la orden '${order.label}':\n${lines.join("\n")}\nTotal: ${formatPrice(total)} (${count} platillo${count === 1 ? "" : "s"})`;
  if (unpriced > 0) {
    text += `\nOjo: ${unpriced} platillo(s) sin precio no están sumados. Pídele a la dueña que les ponga precio.`;
  }
  return text;
}
