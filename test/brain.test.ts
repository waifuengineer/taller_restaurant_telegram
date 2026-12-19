import { describe, expect, it } from "vitest";
import { handleMessage } from "../src/brain";
import { getActiveOrder } from "../src/services/context";
import { findOpenOrder } from "../src/services/orders";
import { listPendingTickets } from "../src/services/tickets";
import { addProduct } from "../src/services/catalog";
import { ADMIN, count, env, fakeModel, seed, WAITER, AS_WAITER } from "./helpers";

describe("despacho por rol", () => {
  it("cada turno deja su instantánea", async () => {
    await seed();
    await handleMessage(env, AS_WAITER, "hola", fakeModel({ mesero_classify: { intent: "other" } }));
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
    const { reply, kitchen } = await handleMessage(env, AS_WAITER, "mesa tres, dos de asada con todo y un pastor sin cebolla", model);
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
    const { reply, kitchen } = await handleMessage(env, AS_WAITER, "mesa 1 un refresco y una pizza", model);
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
    const { reply } = await handleMessage(env, AS_WAITER, "mesa 1 una gringa", model);
    expect(reply).toContain('"gringa"');
  });

  it("ítems sin mesa esperan la clave en el siguiente mensaje", async () => {
    const ids = await seed();
    const first = await handleMessage(env, AS_WAITER, "dos refrescos", fakeModel({
      mesero_classify: { intent: "order" },
      mesero_order: { label: null, items: [{ product_id: ids["refresco"], requested: "refrescos", details: null, quantity: 2 }] },
    }));
    expect(first.reply).toBe("Anotado. ¿Para qué mesa u orden es?");
    expect(await count("orders")).toBe(0);

    const second = await handleMessage(env, AS_WAITER, "mesa 5", fakeModel({
      mesero_classify: { intent: "order" },
      mesero_order: { label: "Mesa 5", items: [] },
    }));
    expect(second.reply).toBe("Orden 'mesa 5' con 2 platillo(s) anotado(s).");
    expect(second.kitchen[0].type).toBe("new");
  });

  it("lo que llega sin mesa se suma a la orden en mano", async () => {
    const ids = await seed();
    await handleMessage(env, AS_WAITER, "mesa 1 un asada", fakeModel({
      mesero_classify: { intent: "order" },
      mesero_order: { label: "mesa 1", items: [{ product_id: ids["taco de asada"], requested: "asada", details: null, quantity: 1 }] },
    }));
    const { reply, kitchen } = await handleMessage(env, AS_WAITER, "y un burrito", fakeModel({
      mesero_classify: { intent: "order" },
      mesero_order: { label: null, items: [{ product_id: ids["burrito"], requested: "burrito", details: null, quantity: 1 }] },
    }));
    expect(reply).toBe("Listo, agregué 1 platillo(s) a la orden 'mesa 1'.");
    expect(kitchen[0].type).toBe("updated");
    expect((await findOpenOrder(env.DB, "mesa 1"))!.items).toHaveLength(2);
  });

  it("cambiar de mesa sin platillos mueve la orden en mano", async () => {
    const ids = await seed();
    await handleMessage(env, AS_WAITER, "mesa 1 un asada", fakeModel({
      mesero_classify: { intent: "order" },
      mesero_order: { label: "mesa 1", items: [{ product_id: ids["taco de asada"], requested: "asada", details: null, quantity: 1 }] },
    }));
    const empty = await handleMessage(env, AS_WAITER, "mesa 9", fakeModel({
      mesero_classify: { intent: "order" },
      mesero_order: { label: "mesa 9", items: [] },
    }));
    expect(empty.reply).toBe("No hay orden abierta con la clave 'mesa 9'. ¿Qué quieres ordenar?");
    const switched = await handleMessage(env, AS_WAITER, "mesa 1", fakeModel({
      mesero_classify: { intent: "order" },
      mesero_order: { label: "mesa 1", items: [] },
    }));
    expect(switched.reply).toBe("Cambié a la orden 'mesa 1'.");
  });

  it("quita un refresco de la mesa uno", async () => {
    const ids = await seed();
    await handleMessage(env, AS_WAITER, "mesa 1 tres refrescos", fakeModel({
      mesero_classify: { intent: "order" },
      mesero_order: { label: "mesa 1", items: [{ product_id: ids["refresco"], requested: "refrescos", details: null, quantity: 3 }] },
    }));
    const { reply, kitchen } = await handleMessage(env, AS_WAITER, "quita un refresco de la mesa uno", fakeModel({
      mesero_classify: { intent: "remove_item" },
      mesero_removal: { label: "mesa 1", product_id: ids["refresco"], requested: "refresco", quantity: 1 },
    }));
    expect(reply).toBe("Quité 1 × 'refresco' de la orden 'mesa 1'.");
    expect(kitchen[0].type).toBe("updated");
    expect((await findOpenOrder(env.DB, "mesa 1"))!.items).toHaveLength(2);
  });

  it("quitar de una mesa sin orden avisa", async () => {
    const ids = await seed();
    const { reply } = await handleMessage(env, AS_WAITER, "quita un refresco de la mesa 4", fakeModel({
      mesero_classify: { intent: "remove_item" },
      mesero_removal: { label: "mesa 4", product_id: ids["refresco"], requested: "refresco", quantity: 1 },
    }));
    expect(reply).toBe("No hay ninguna orden abierta 'mesa 4'.");
  });

  async function orderMesa1(ids: Record<string, string>) {
    await handleMessage(env, AS_WAITER, "mesa 1 dos asada sin cebolla y un refresco", fakeModel({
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

  const BILL = "Cuenta de la orden 'mesa 1':\n- 2 × taco de asada (sin cebolla) $36\n- 1 × refresco $25\nTotal: $61 (3 platillos)";
  const askBill = () => fakeModel({ mesero_classify: { intent: "bill" }, mesero_bill: { label: "mesa 1" } });
  const paid = (label: string | null) => fakeModel({ mesero_classify: { intent: "paid" }, mesero_paid: { label } });

  it("por default la cuenta trae el desglose y la mesa sigue abierta", async () => {
    const ids = await seed();
    await orderMesa1(ids);
    const { reply } = await handleMessage(env, AS_WAITER, "cuenta de la mesa uno", askBill());
    expect(reply).toBe(BILL);
    expect(await findOpenOrder(env.DB, "mesa 1")).not.toBeNull();
    expect(await getActiveOrder(env.DB, WAITER)).not.toBeNull();
  });

  it("con BILL_CLOSES_ORDER=true pedir la cuenta también cierra la orden", async () => {
    const ids = await seed();
    await orderMesa1(ids);
    const closing = { ...env, BILL_CLOSES_ORDER: "true" };
    const { reply } = await handleMessage(closing, AS_WAITER, "cuenta de la mesa uno", askBill());
    expect(reply).toBe(BILL);
    expect(await findOpenOrder(env.DB, "mesa 1")).toBeNull();
    expect(await getActiveOrder(env.DB, WAITER)).toBeNull();
  });

  it("ya pagó la mesa uno cierra la orden y libera la mesa", async () => {
    const ids = await seed();
    await orderMesa1(ids);
    await handleMessage(env, AS_WAITER, "cuenta de la mesa uno", askBill());
    const model = paid("Mesa 1");
    const { reply } = await handleMessage(env, AS_WAITER, "ya pagó la mesa uno", model);
    expect(model.calls).toEqual(["mesero_classify", "mesero_paid"]);
    expect(reply).toBe("Listo, la orden 'mesa 1' quedó pagada y cerrada.");
    expect(await findOpenOrder(env.DB, "mesa 1")).toBeNull();
    expect(await getActiveOrder(env.DB, WAITER)).toBeNull();
  });

  it("ya pagó sin decir mesa cierra la orden en mano", async () => {
    const ids = await seed();
    await orderMesa1(ids);
    const { reply } = await handleMessage(env, AS_WAITER, "ya pagaron", paid(null));
    expect(reply).toBe("Listo, la orden 'mesa 1' quedó pagada y cerrada.");
  });

  it("ya pagó de una mesa sin orden abierta avisa", async () => {
    await seed();
    const { reply } = await handleMessage(env, AS_WAITER, "ya pagó la mesa 7", paid("mesa 7"));
    expect(reply).toBe("No hay ninguna orden abierta 'mesa 7'.");
  });

  it("después de pagar, la misma mesa abre una orden nueva sin mezclar", async () => {
    const ids = await seed();
    await orderMesa1(ids);
    const first = (await findOpenOrder(env.DB, "mesa 1"))!;
    await handleMessage(env, AS_WAITER, "ya pagó la mesa uno", paid("mesa 1"));
    await handleMessage(env, AS_WAITER, "mesa 1 un burrito", fakeModel({
      mesero_classify: { intent: "order" },
      mesero_order: { label: "mesa 1", items: [{ product_id: ids["burrito"], requested: "burrito", details: null, quantity: 1 }] },
    }));
    const second = (await findOpenOrder(env.DB, "mesa 1"))!;
    expect(second.id).not.toBe(first.id);
    expect(second.items.map((i) => i.product_name)).toEqual(["burrito"]);
  });

  it("la cuenta de una mesa sin pedidos no regresa un total en cero", async () => {
    await seed();
    const { reply } = await handleMessage(env, AS_WAITER, "cuenta de la mesa cinco", fakeModel({
      mesero_classify: { intent: "bill" },
      mesero_bill: { label: "mesa 5" },
    }));
    expect(reply).toBe("No hay ninguna orden abierta 'mesa 5'.");
  });

  it("un mensaje que no se entiende pide aclaración con una sola llamada", async () => {
    await seed();
    const model = fakeModel({ mesero_classify: { intent: "other" } });
    const { reply } = await handleMessage(env, AS_WAITER, "qué onda", model);
    expect(reply).toContain("No entendí tu mensaje");
    expect(model.calls).toEqual(["mesero_classify"]);
  });
});

describe("admin", () => {
  it("da de alta a un mesero por nombre con su código, no duplica, y lo da de baja", async () => {
    const waiter = (intent: string, name: string) =>
      fakeModel({ admin_classify: { intent }, admin_waiter: { name } });

    const alta = await handleMessage(env, ADMIN, "da de alta a Pedro", waiter("add_waiter", "Pedro"));
    const row = await env.DB.prepare("SELECT * FROM waiters WHERE name = 'Pedro'").first<any>();
    expect(row.invite_code).toMatch(/^\d{8}$/);
    expect(alta.reply).toContain(`Listo, di de alta a Pedro.\nPásale a Pedro este código: ${row.invite_code.slice(0, 4)} ${row.invite_code.slice(4)}`);
    expect(alta.reply).toMatch(/vence el \w+ \d+ de \w+ a las/);

    const repetida = await handleMessage(env, ADMIN, "da de alta a pedro", waiter("add_waiter", "pedro"));
    expect(repetida.reply).toContain("Ya hay un mesero que se llama pedro");

    const baja = await handleMessage(env, ADMIN, "da de baja a PEDRO", waiter("remove_waiter", "PEDRO"));
    expect(baja.reply).toBe("Mesero Pedro dado de baja. El bot ya no le contesta.");
    expect(await count("waiters")).toBe(0);

    const otra = await handleMessage(env, ADMIN, "da de baja a Pedro", waiter("remove_waiter", "Pedro"));
    expect(otra.reply).toBe("No encontré al mesero Pedro.");
  });

  it("código nuevo para un mesero: el anterior deja de servir", async () => {
    const waiter = (intent: string, name: string) =>
      fakeModel({ admin_classify: { intent }, admin_waiter: { name } });
    await handleMessage(env, ADMIN, "da de alta a Pedro", waiter("add_waiter", "Pedro"));
    const before = (await env.DB.prepare("SELECT invite_code FROM waiters").first<any>()).invite_code;
    const { reply } = await handleMessage(env, ADMIN, "código nuevo para Pedro", waiter("new_code", "Pedro"));
    const after = (await env.DB.prepare("SELECT invite_code FROM waiters").first<any>()).invite_code;
    expect(after).not.toBe(before);
    expect(reply).toContain("Código nuevo para Pedro; el anterior ya no sirve.");
    expect(reply).toContain(`${after.slice(0, 4)} ${after.slice(4)}`);

    const nadie = await handleMessage(env, ADMIN, "código nuevo para Luis", waiter("new_code", "Luis"));
    expect(nadie.reply).toBe("No encontré al mesero Luis.");
  });

  it("lista sus meseros y dice quién no ha entrado", async () => {
    await seed(); // Juan, sin entrar y sin código
    await env.DB.prepare("UPDATE waiters SET telegram_id = 77").run();
    await handleMessage(env, ADMIN, "da de alta a Pedro", fakeModel({ admin_classify: { intent: "add_waiter" }, admin_waiter: { name: "Pedro" } }));
    const { reply } = await handleMessage(env, ADMIN, "quiénes son mis meseros", fakeModel({ admin_classify: { intent: "list_waiters" } }));
    expect(reply).toBe("Tus meseros:\n- Juan\n- Pedro (todavía no entra con su código)");
  });

  it("da de alta un producto con descripción y precio, y no duplica", async () => {
    const model = () =>
      fakeModel({
        admin_classify: { intent: "add_product" },
        admin_add_product: { name: "Agua Fresca", details: "sabor del día", price: 22.5 },
      });
    const first = await handleMessage(env, ADMIN, "agrega agua fresca a 22.50, descripción: sabor del día", model());
    expect(first.reply).toBe("Producto 'agua fresca' agregado al menú a $22.50.");
    const row = await env.DB.prepare("SELECT price_cents FROM products WHERE name = 'agua fresca'").first<any>();
    expect(row.price_cents).toBe(2250);
    const second = await handleMessage(env, ADMIN, "agrega el producto agua fresca", model());
    expect(second.reply).toBe("El producto 'agua fresca' ya está en el menú.");
  });

  it("un producto sin precio se da de alta y la dueña recibe cómo ponérselo", async () => {
    const { reply } = await handleMessage(env, ADMIN, "agrega el producto gringa", fakeModel({
      admin_classify: { intent: "add_product" },
      admin_add_product: { name: "gringa", details: "null", price: null },
    }));
    expect(reply).toBe("Producto 'gringa' agregado al menú, pero sin precio. Dime \"gringa a 25\" para ponérselo.");
    const row = await env.DB.prepare("SELECT details, price_cents FROM products WHERE name = 'gringa'").first<any>();
    expect(row).toEqual({ details: null, price_cents: null });
  });

  it("cambia el precio de un producto que ya existe", async () => {
    const ids = await seed();
    const model = fakeModel({
      admin_classify: { intent: "set_price" },
      admin_set_price: (human: string) => {
        expect(human).toContain(ids["taco de pastor"]);
        return { product_id: ids["taco de pastor"], requested: "pastor", price: 20 };
      },
    });
    const { reply } = await handleMessage(env, ADMIN, "el pastor ahora a 20", model);
    expect(model.calls).toEqual(["admin_classify", "admin_set_price"]);
    expect(reply).toBe("Listo, 'taco de pastor' ahora cuesta $20 (antes $17).");
  });

  it("cambiar el precio de algo que no está en el menú avisa", async () => {
    await seed();
    const { reply } = await handleMessage(env, ADMIN, "la pizza a 90", fakeModel({
      admin_classify: { intent: "set_price" },
      admin_set_price: { product_id: null, requested: "pizza", price: 90 },
    }));
    expect(reply).toBe("No encontré 'pizza' en el menú.");
  });
});

describe("precios en la cuenta", () => {
  const orderOne = (ids: Record<string, string>, product: string) =>
    fakeModel({
      mesero_classify: { intent: "order" },
      mesero_order: { label: "mesa 1", items: [{ product_id: ids[product], requested: product, details: null, quantity: 1 }] },
    });
  const askBill = () => fakeModel({ mesero_classify: { intent: "bill" }, mesero_bill: { label: "mesa 1" } });

  it("si la dueña sube el precio, lo ya pedido conserva el de antes", async () => {
    const ids = await seed();
    await handleMessage(env, AS_WAITER, "mesa 1 un pastor", orderOne(ids, "taco de pastor"));
    await handleMessage(env, ADMIN, "el pastor a 20", fakeModel({
      admin_classify: { intent: "set_price" },
      admin_set_price: { product_id: ids["taco de pastor"], requested: "pastor", price: 20 },
    }));
    await handleMessage(env, AS_WAITER, "otro pastor", orderOne(ids, "taco de pastor"));
    const { reply } = await handleMessage(env, AS_WAITER, "cuenta de la mesa 1", askBill());
    expect(reply).toBe(
      "Cuenta de la orden 'mesa 1':\n- 1 × taco de pastor $17\n- 1 × taco de pastor $20\nTotal: $37 (2 platillos)",
    );
  });

  it("lo que no tiene precio se puede pedir y la cuenta lo avisa aparte", async () => {
    const ids = await seed();
    const gringa = (await addProduct(env.DB, "gringa")).id;
    await handleMessage(env, AS_WAITER, "mesa 1 una gringa y un refresco", fakeModel({
      mesero_classify: { intent: "order" },
      mesero_order: {
        label: "mesa 1",
        items: [
          { product_id: gringa, requested: "gringa", details: null, quantity: 1 },
          { product_id: ids["refresco"], requested: "refresco", details: null, quantity: 1 },
        ],
      },
    }));
    const { reply } = await handleMessage(env, AS_WAITER, "cuenta de la mesa 1", askBill());
    expect(reply).toBe(
      "Cuenta de la orden 'mesa 1':\n- 1 × gringa (sin precio)\n- 1 × refresco $25\nTotal: $25 (2 platillos)\n" +
        "Ojo: 1 platillo(s) sin precio no están sumados. Pídele a la dueña que les ponga precio.",
    );
  });
});
