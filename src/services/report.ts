// Corte de caja: lo cobrado en una jornada, contado en la hora de Monterrey.
import { localDate } from "../access";
import { formatPrice } from "./catalog";

// Monterrey es UTC-6 todo el año (sin horario de verano).
const UTC_OFFSET_HOURS = -6;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * La jornada a la que pertenece un momento. Si la jornada empieza a las 6 AM,
 * las 2 AM del 19 todavía son la jornada del 18 (el local cerró tarde).
 */
export function businessDate(startHour: number, now = Date.now()): string {
  return localDate(new Date(now - startHour * 60 * 60 * 1000));
}

/** Inicio y fin (ms) de la jornada `date`, de startHour a startHour del día siguiente. */
export function businessDayRange(date: string, startHour: number): [number, number] {
  const [y, m, d] = date.split("-").map(Number);
  const start = Date.UTC(y, m - 1, d, startHour - UTC_OFFSET_HOURS);
  return [start, start + DAY_MS];
}

/** "2026-12-18" -> "18 de diciembre". */
export function longDate(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Intl.DateTimeFormat("es-MX", { day: "numeric", month: "long", timeZone: "UTC" }).format(
    Date.UTC(y, m - 1, d),
  );
}

type ItemRow = { product_name: string; unit_price_cents: number | null };
type ProductSales = { name: string; count: number; cents: number; unpriced: number };

export type Report = {
  date: string;
  paidOrders: number;
  totalCents: number;
  products: ProductSales[]; // del más vendido al menos
  unpricedCount: number;
  openOrders: { label: string; cents: number }[]; // solo en el corte de la jornada actual
};

export async function buildReport(db: D1Database, date: string, startHour: number, includeOpen: boolean): Promise<Report> {
  const [start, end] = businessDayRange(date, startHour);

  const paid = await db
    .prepare("SELECT COUNT(*) AS n FROM orders WHERE status = 'closed' AND closed_at >= ? AND closed_at < ?")
    .bind(start, end)
    .first<{ n: number }>();

  const { results: items } = await db
    .prepare(
      `SELECT order_items.product_name, order_items.unit_price_cents FROM order_items
       JOIN orders ON orders.id = order_items.order_id
       WHERE orders.status = 'closed' AND orders.closed_at >= ? AND orders.closed_at < ?`,
    )
    .bind(start, end)
    .all<ItemRow>();

  let totalCents = 0;
  let unpricedCount = 0;
  const byProduct = new Map<string, ProductSales>();
  for (const item of items) {
    const product = byProduct.get(item.product_name) ?? { name: item.product_name, count: 0, cents: 0, unpriced: 0 };
    product.count += 1;
    if (item.unit_price_cents === null) {
      product.unpriced += 1;
      unpricedCount += 1;
    } else {
      product.cents += item.unit_price_cents;
      totalCents += item.unit_price_cents;
    }
    byProduct.set(item.product_name, product);
  }
  const products = [...byProduct.values()].sort((a, b) => b.count - a.count || b.cents - a.cents);

  let openOrders: Report["openOrders"] = [];
  if (includeOpen) {
    const { results } = await db
      .prepare(
        `SELECT orders.label, COALESCE(SUM(order_items.unit_price_cents), 0) AS cents FROM orders
         LEFT JOIN order_items ON order_items.order_id = orders.id
         WHERE orders.status = 'open' GROUP BY orders.id ORDER BY orders.created_at`,
      )
      .all<{ label: string; cents: number }>();
    openOrders = results;
  }

  return { date, paidOrders: paid!.n, totalCents, products, unpricedCount, openOrders };
}

export function reportText(report: Report): string {
  const lines = [`Corte del ${longDate(report.date)}:`];

  if (report.paidOrders === 0) {
    lines.push("No se cobró ninguna orden.");
  } else {
    const orders = report.paidOrders === 1 ? "1 orden" : `${report.paidOrders} órdenes`;
    lines.push(`Cobrado: ${formatPrice(report.totalCents)} en ${orders}.`, "", "Vendido:");
    for (const p of report.products) {
      if (p.unpriced === p.count) lines.push(`- ${p.count} × ${p.name} (sin precio)`);
      else if (p.unpriced > 0) lines.push(`- ${p.count} × ${p.name} ${formatPrice(p.cents)} (${p.unpriced} sin precio)`);
      else lines.push(`- ${p.count} × ${p.name} ${formatPrice(p.cents)}`);
    }
    if (report.unpricedCount > 0) {
      lines.push("", `Ojo: ${report.unpricedCount} platillo(s) sin precio no están sumados.`);
    }
  }

  if (report.openOrders.length > 0) {
    const pending = report.openOrders.reduce((sum, o) => sum + o.cents, 0);
    const labels = report.openOrders.map((o) => o.label).join(", ");
    const count = report.openOrders.length === 1 ? "Sigue abierta 1 orden" : `Siguen abiertas ${report.openOrders.length} órdenes`;
    lines.push("", `${count} sin cobrar (${labels}), con ${formatPrice(pending)}.`);
  }
  return lines.join("\n");
}
