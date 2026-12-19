import { describe, expect, it } from "vitest";
import { handleMessage, REJECTION } from "../src/brain";
import { getActiveOrder } from "../src/services/context";
import { findOpenOrder } from "../src/services/orders";
import { listPendingTickets } from "../src/services/tickets";
import { ADMIN, count, env, fakeModel, seed, WAITER } from "./helpers";

describe("despacho por rol", () => {
  it("un número desconocido se rechaza sin llamar al modelo", async () => {
    const model = fakeModel({});
    const { reply } = await handleMessage(env, "+528199999999", "hola", model);
    expect(reply).toBe(REJECTION);
    expect(model.calls).toEqual([]);
  });

  it("cada turno deja su instantánea", async () => {
    await seed();
    await handleMessage(env, WAITER, "hola", fakeModel({ mesero_classify: { intent: "other" } }));
    const turn = await env.DB.prepare("SELECT * FROM turns").first<any>();
    expect(turn).toMatchObject({ chat_id: WAITER, role: "mesero", message: "hola" });
    expect(JSON.parse(turn.final_state).intent).toBe("other");
  });
});

describe("mesero", () => {
  it("toma una orden con modificadores y la manda a la cocina", async () => {
    const ids = await seed();
    const model = fakeModel({
      mesero_classify: { intent: "order" },
      mesero_order: (human: string) => {
        // El extractor recibe el catálogo con los ids reales.
        expect(human).toContain(ids["taco de asada"]);
        return {
          label: "mesa 3",
          items: [
            { product_id: ids["taco de asada"], requested: "asada", details: "con todo", quantity: 2 },
            { product_id: ids["taco de pastor"], requested: "pastor", details: "sin cebolla", quantity: 1 },
          ],
        };
      },
    });
    const { reply, kitchen } = await handleMessage(env, WAITER, "mesa tres, dos de asada con todo y un pastor sin cebolla", model);
    expect(model.calls).toEqual(["mesero_classify", "mesero_order"]);
    expect(reply).toBe("Listo, agregué 3 platillo(s) a la orden 'mesa 3'.");
    expect(kitchen).toEqual([{ type: "new", ticketId: expect.any(Number) }]);
    const [ticket] = await listPendingTickets(env.DB);
    expect(ticket.items.map((i) => i.details)).toEqual(["con todo", "con todo", "sin cebolla"]);
  });

  it("no captura nada si algo no está en el catálogo", async () => {
    const ids = await seed();
    const model = fakeModel({
      mesero_classify: { intent: "order" },
      mesero_order: {
        label: "mesa 1",
        items: [
          { product_id: ids["refresco"], requested: "refresco", details: null, quantity: 1 },
          { product_id: null, requested: "pizza", details: null, quantity: 1 },
        ],
      },
    });
    const { reply, kitchen } = await handleMessage(env, WAITER, "mesa 1 un refresco y una pizza", model);
    expect(reply).toBe('No encontré en el catálogo: "pizza". Usa el nombre exacto del producto.');
    expect(kitchen).toEqual([]);
    expect(await count("orders")).toBe(0);
  });

  it("un id inventado por el modelo cuenta como no encontrado", async () => {
    await seed();
    const model = fakeModel({
      mesero_classify: { intent: "order" },
      mesero_order: { label: "mesa 1", items: [{ product_id: "id-inventado", requested: "gringa", details: "null", quantity: 1 }] },
    });
    const { reply } = await handleMessage(env, WAITER, "mesa 1 una gringa", model);
    expect(reply).toContain('"gringa"');
  });

  it("ítems sin mesa esperan la clave en el siguiente mensaje", async () => {
    const ids = await seed();
    const first = await handleMessage(env, WAITER, "dos refrescos", fakeModel({
      mesero_classify: { intent: "order" },
      mesero_order: { label: null, items: [{ product_id: ids["refresco"], requested: "refrescos", details: null, quantity: 2 }] },
    }));
    expect(first.reply).toBe("Anotado. ¿Para qué mesa u orden es?");
    expect(await count("orders")).toBe(0);

    const second = await handleMessage(env, WAITER, "mesa 5", fakeModel({
      mesero_classify: { intent: "order" },
      mesero_order: { label: "Mesa 5", items: [] },
    }));
    expect(second.reply).toBe("Orden 'mesa 5' con 2 platillo(s) anotado(s).");
    expect(second.kitchen[0].type).toBe("new");
  });

  it("lo que llega sin mesa se suma a la orden en mano", async () => {
    const ids = await seed();
    await handleMessage(env, WAITER, "mesa 1 un asada", fakeModel({
      mesero_classify: { intent: "order" },
      mesero_order: { label: "mesa 1", items: [{ product_id: ids["taco de asada"], requested: "asada", details: null, quantity: 1 }] },
    }));
    const { reply, kitchen } = await handleMessage(env, WAITER, "y un burrito", fakeModel({
      mesero_classify: { intent: "order" },
      mesero_order: { label: null, items: [{ product_id: ids["burrito"], requested: "burrito", details: null, quantity: 1 }] },
    }));
    expect(reply).toBe("Listo, agregué 1 platillo(s) a la orden 'mesa 1'.");
    expect(kitchen[0].type).toBe("updated");
    expect((await findOpenOrder(env.DB, "mesa 1"))!.items).toHaveLength(2);
  });

  it("cambiar de mesa sin platillos mueve la orden en mano", async () => {
    const ids = await seed();
    await handleMessage(env, WAITER, "mesa 1 un asada", fakeModel({
      mesero_classify: { intent: "order" },
      mesero_order: { label: "mesa 1", items: [{ product_id: ids["taco de asada"], requested: "asada", details: null, quantity: 1 }] },
    }));
    const empty = await handleMessage(env, WAITER, "mesa 9", fakeModel({
      mesero_classify: { intent: "order" },
      mesero_order: { label: "mesa 9", items: [] },
    }));
    expect(empty.reply).toBe("No hay orden abierta con la clave 'mesa 9'. ¿Qué quieres ordenar?");
    const switched = await handleMessage(env, WAITER, "mesa 1", fakeModel({
      mesero_classify: { intent: "order" },
      mesero_order: { label: "mesa 1", items: [] },
    }));
    expect(switched.reply).toBe("Cambié a la orden 'mesa 1'.");
  });

  it("quita un refresco de la mesa uno", async () => {
    const ids = await seed();
    await handleMessage(env, WAITER, "mesa 1 tres refrescos", fakeModel({
      mesero_classify: { intent: "order" },
      mesero_order: { label: "mesa 1", items: [{ product_id: ids["refresco"], requested: "refrescos", details: null, quantity: 3 }] },
    }));
    const { reply, kitchen } = await handleMessage(env, WAITER, "quita un refresco de la mesa uno", fakeModel({
      mesero_classify: { intent: "remove_item" },
      mesero_removal: { label: "mesa 1", product_id: ids["refresco"], requested: "refresco", quantity: 1 },
    }));
    expect(reply).toBe("Quité 1 × 'refresco' de la orden 'mesa 1'.");
    expect(kitchen[0].type).toBe("updated");
    expect((await findOpenOrder(env.DB, "mesa 1"))!.items).toHaveLength(2);
  });

  it("quitar de una mesa sin orden avisa", async () => {
    const ids = await seed();
    const { reply } = await handleMessage(env, WAITER, "quita un refresco de la mesa 4", fakeModel({
      mesero_classify: { intent: "remove_item" },
      mesero_removal: { label: "mesa 4", product_id: ids["refresco"], requested: "refresco", quantity: 1 },
    }));
    expect(reply).toBe("No hay ninguna orden abierta 'mesa 4'.");
  });

  async function orderMesa1(ids: Record<string, string>) {
    await handleMessage(env, WAITER, "mesa 1 dos asada sin cebolla y un refresco", fakeModel({
      mesero_classify: { intent: "order" },
      mesero_order: {
        label: "mesa 1",
        items: [
          { product_id: ids["taco de asada"], requested: "asada", details: "sin cebolla", quantity: 2 },
          { product_id: ids["refresco"], requested: "refresco", details: null, quantity: 1 },
        ],
      },
    }));
  }

  const BILL = "Cuenta de la orden 'mesa 1':\n- 2 × taco de asada (sin cebolla)\n- 1 × refresco\nTotal: 3 platillo(s).";
  const askBill = () => fakeModel({ mesero_classify: { intent: "bill" }, mesero_bill: { label: "mesa 1" } });
  const paid = (label: string | null) => fakeModel({ mesero_classify: { intent: "paid" }, mesero_paid: { label } });

  it("por default la cuenta trae el desglose y la mesa sigue abierta", async () => {
    const ids = await seed();
    await orderMesa1(ids);
    const { reply } = await handleMessage(env, WAITER, "cuenta de la mesa uno", askBill());
    expect(reply).toBe(BILL);
    expect(await findOpenOrder(env.DB, "mesa 1")).not.toBeNull();
    expect(await getActiveOrder(env.DB, WAITER)).not.toBeNull();
  });

  it("con BILL_CLOSES_ORDER=true pedir la cuenta también cierra la orden", async () => {
    const ids = await seed();
    await orderMesa1(ids);
    const closing = { ...env, BILL_CLOSES_ORDER: "true" };
    const { reply } = await handleMessage(closing, WAITER, "cuenta de la mesa uno", askBill());
    expect(reply).toBe(BILL);
    expect(await findOpenOrder(env.DB, "mesa 1")).toBeNull();
    expect(await getActiveOrder(env.DB, WAITER)).toBeNull();
  });

  it("ya pagó la mesa uno cierra la orden y libera la mesa", async () => {
    const ids = await seed();
    await orderMesa1(ids);
    await handleMessage(env, WAITER, "cuenta de la mesa uno", askBill());
    const model = paid("Mesa 1");
    const { reply } = await handleMessage(env, WAITER, "ya pagó la mesa uno", model);
    expect(model.calls).toEqual(["mesero_classify", "mesero_paid"]);
    expect(reply).toBe("Listo, la orden 'mesa 1' quedó pagada y cerrada.");
    expect(await findOpenOrder(env.DB, "mesa 1")).toBeNull();
    expect(await getActiveOrder(env.DB, WAITER)).toBeNull();
  });

  it("ya pagó sin decir mesa cierra la orden en mano", async () => {
    const ids = await seed();
    await orderMesa1(ids);
    const { reply } = await handleMessage(env, WAITER, "ya pagaron", paid(null));
    expect(reply).toBe("Listo, la orden 'mesa 1' quedó pagada y cerrada.");
  });

  it("ya pagó de una mesa sin orden abierta avisa", async () => {
    await seed();
    const { reply } = await handleMessage(env, WAITER, "ya pagó la mesa 7", paid("mesa 7"));
    expect(reply).toBe("No hay ninguna orden abierta 'mesa 7'.");
  });

  it("después de pagar, la misma mesa abre una orden nueva sin mezclar", async () => {
    const ids = await seed();
    await orderMesa1(ids);
    const first = (await findOpenOrder(env.DB, "mesa 1"))!;
    await handleMessage(env, WAITER, "ya pagó la mesa uno", paid("mesa 1"));
    await handleMessage(env, WAITER, "mesa 1 un burrito", fakeModel({
      mesero_classify: { intent: "order" },
      mesero_order: { label: "mesa 1", items: [{ product_id: ids["burrito"], requested: "burrito", details: null, quantity: 1 }] },
    }));
    const second = (await findOpenOrder(env.DB, "mesa 1"))!;
    expect(second.id).not.toBe(first.id);
    expect(second.items.map((i) => i.product_name)).toEqual(["burrito"]);
  });

  it("la cuenta de una mesa sin pedidos no regresa un total en cero", async () => {
    await seed();
    const { reply } = await handleMessage(env, WAITER, "cuenta de la mesa cinco", fakeModel({
      mesero_classify: { intent: "bill" },
      mesero_bill: { label: "mesa 5" },
    }));
    expect(reply).toBe("No hay ninguna orden abierta 'mesa 5'.");
  });

  it("un mensaje que no se entiende pide aclaración con una sola llamada", async () => {
    await seed();
    const model = fakeModel({ mesero_classify: { intent: "other" } });
    const { reply } = await handleMessage(env, WAITER, "qué onda", model);
    expect(reply).toContain("No entendí tu mensaje");
    expect(model.calls).toEqual(["mesero_classify"]);
  });
});

describe("admin", () => {
  it("da de alta y de baja a un mesero", async () => {
    const alta = await handleMessage(env, ADMIN, "agrega al mesero +52 1 81 2222 3333", fakeModel({
      admin_classify: { intent: "add_waiter" },
      admin_add_waiter: { phone: "+52 1 81 2222 3333" },
    }));
    expect(alta.reply).toBe("Mesero +528122223333 dado de alta correctamente.");

    const repetida = await handleMessage(env, ADMIN, "agrega al mesero +528122223333", fakeModel({
      admin_classify: { intent: "add_waiter" },
      admin_add_waiter: { phone: "+528122223333" },
    }));
    expect(repetida.reply).toBe("El mesero +528122223333 ya está registrado.");

    const baja = await handleMessage(env, ADMIN, "quita al mesero +528122223333", fakeModel({
      admin_classify: { intent: "remove_waiter" },
      admin_remove_waiter: { phone: "+528122223333" },
    }));
    expect(baja.reply).toBe("Mesero +528122223333 dado de baja.");
    expect(await count("waiters")).toBe(0);
  });

  it("da de alta un producto con descripción y no duplica", async () => {
    const model = () =>
      fakeModel({
        admin_classify: { intent: "add_product" },
        admin_add_product: { name: "Agua Fresca", details: "sabor del día" },
      });
    const first = await handleMessage(env, ADMIN, "agrega el producto agua fresca, descripción: sabor del día", model());
    expect(first.reply).toBe("Producto 'agua fresca' agregado al menú.");
    const second = await handleMessage(env, ADMIN, "agrega el producto agua fresca", model());
    expect(second.reply).toBe("El producto 'agua fresca' ya está en el menú.");
  });

  it("detalles 'null' en texto se guardan como null", async () => {
    await handleMessage(env, ADMIN, "agrega el producto gringa", fakeModel({
      admin_classify: { intent: "add_product" },
      admin_add_product: { name: "gringa", details: "null" },
    }));
    const row = await env.DB.prepare("SELECT details FROM products WHERE name = 'gringa'").first<any>();
    expect(row.details).toBeNull();
  });
});
