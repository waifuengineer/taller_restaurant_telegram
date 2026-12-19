import { describe, expect, it } from "vitest";
import { removeItem, appendItems, billText, closeOrder, findOpenOrder, normalizeLabel, openOrder } from "../src/services/orders";
import { dispatchTicket, listPendingTickets } from "../src/services/tickets";
import { count, env, seed, WAITER } from "./helpers";

const asada = (id: string, details: string | null = null) => ({
  product_id: id,
  product_name: "taco de asada",
  details,
  unit_price_cents: 1800,
});
const refresco = (id: string) => ({ product_id: id, product_name: "refresco", details: null, unit_price_cents: 2500 });

describe("órdenes", () => {
  it("normaliza la clave", () => {
    expect(normalizeLabel("  Mesa   1 ")).toBe("mesa 1");
  });

  it("abre una orden con su primera comanda", async () => {
    const ids = await seed();
    const { order, changes } = await openOrder(env.DB, "mesa 1", WAITER, [asada(ids["taco de asada"]), asada(ids["taco de asada"])]);
    expect(order.items).toHaveLength(2);
    expect(changes).toEqual([{ type: "new", ticketId: expect.any(Number) }]);
    const [ticket] = await listPendingTickets(env.DB);
    expect(ticket).toMatchObject({ label: "mesa 1", status: "pending" });
    expect(ticket.items).toHaveLength(2);
  });

  it("no permite dos órdenes abiertas con la misma clave", async () => {
    const ids = await seed();
    await openOrder(env.DB, "mesa 1", WAITER, [asada(ids["taco de asada"])]);
    await expect(openOrder(env.DB, "mesa 1", WAITER, [asada(ids["taco de asada"])])).rejects.toThrow(/already exists/);
  });

  it("no abre una orden vacía", async () => {
    await expect(openOrder(env.DB, "mesa 1", WAITER, [])).rejects.toThrow();
  });

  it("lo que se agrega mientras la comanda está pendiente va a la misma card", async () => {
    const ids = await seed();
    const { order } = await openOrder(env.DB, "mesa 1", WAITER, [asada(ids["taco de asada"])]);
    const { changes } = await appendItems(env.DB, order.id, [refresco(ids["refresco"])]);
    expect(changes[0].type).toBe("updated");
    const tickets = await listPendingTickets(env.DB);
    expect(tickets).toHaveLength(1);
    expect(tickets[0].items).toHaveLength(2);
  });

  it("si la comanda ya se despachó, lo nuevo sale en una comanda aparte", async () => {
    const ids = await seed();
    const { order, changes } = await openOrder(env.DB, "mesa 1", WAITER, [asada(ids["taco de asada"])]);
    await dispatchTicket(env.DB, changes[0].ticketId);
    const extra = await appendItems(env.DB, order.id, [{ product_id: ids["burrito"], product_name: "burrito", details: null }]);
    expect(extra.changes[0].type).toBe("new");
    const tickets = await listPendingTickets(env.DB);
    expect(tickets).toHaveLength(1);
    expect(tickets[0].items.map((i) => i.product_name)).toEqual(["burrito"]);
    expect(extra.order.items).toHaveLength(2); // la cuenta sí suma todo
  });

  it("quitar actualiza la card y si se vacía la quita", async () => {
    const ids = await seed();
    const { order } = await openOrder(env.DB, "mesa 1", WAITER, [
      refresco(ids["refresco"]), refresco(ids["refresco"]), asada(ids["taco de asada"]),
    ]);
    const one = await removeItem(env.DB, order.id, ids["refresco"], 1);
    expect(one.removed).toBe(1);
    expect(one.changes[0].type).toBe("updated");
    expect(await count("order_items", "product_id = ?", ids["refresco"])).toBe(1);

    const rest = await removeItem(env.DB, order.id, ids["taco de asada"], 5);
    expect(rest.removed).toBe(1);
    await removeItem(env.DB, order.id, ids["refresco"], 1);
    expect(await count("tickets")).toBe(0);
  });

  it("cerrar libera la clave; la orden nueva no toca la anterior", async () => {
    const ids = await seed();
    const { order } = await openOrder(env.DB, "mesa 1", WAITER, [asada(ids["taco de asada"], "sin cebolla")]);
    expect(billText(order)).toBe("Cuenta de la orden 'mesa 1':\n- 1 × taco de asada (sin cebolla) $18\nTotal: $18 (1 platillo)");
    await closeOrder(env.DB, order.id);
    await expect(closeOrder(env.DB, order.id)).rejects.toThrow();
    expect(await findOpenOrder(env.DB, "mesa 1")).toBeNull();
    const second = await openOrder(env.DB, "mesa 1", WAITER, [refresco(ids["refresco"])]);
    expect(second.order.id).not.toBe(order.id);
    await expect(appendItems(env.DB, order.id, [refresco(ids["refresco"])])).rejects.toThrow(/closed/);
  });
});
