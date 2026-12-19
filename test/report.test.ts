import { afterEach, describe, expect, it, vi } from "vitest";
import { handleMessage } from "../src/brain";
import { addProduct, formatPrice } from "../src/services/catalog";
import { businessDate, businessDayRange, longDate } from "../src/services/report";
import { ADMIN, env, fakeModel, seed, WAITER, AS_WAITER } from "./helpers";

afterEach(() => vi.useRealTimers());

/** Fija la hora del "servidor" (en UTC; Monterrey es UTC-6). */
function at(isoUtc: string) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(isoUtc));
}

async function order(label: string, items: [string, number][]) {
  await handleMessage(env, AS_WAITER, `${label} ...`, fakeModel({
    mesero_classify: { intent: "order" },
    mesero_order: {
      label,
      items: items.map(([product_id, quantity]) => ({ product_id, requested: "x", details: null, quantity })),
    },
  }));
}

async function pay(label: string) {
  await handleMessage(env, AS_WAITER, `ya pagó ${label}`, fakeModel({
    mesero_classify: { intent: "paid" },
    mesero_paid: { label },
  }));
}

async function corte(date: string | null, message = "corte de hoy") {
  const model = fakeModel({
    admin_classify: { intent: "report" },
    admin_report: (human: string) => {
      // El extractor recibe el día de la semana y la fecha de hoy para calcular "ayer" o "el viernes".
      expect(human).toMatch(/Hoy es [a-záéíóúñ]+ \d{4}-\d{2}-\d{2}\./);
      return { date };
    },
  });
  const { reply } = await handleMessage(env, ADMIN, message, model);
  expect(model.calls).toEqual(["admin_classify", "admin_report"]);
  return reply;
}

describe("jornada", () => {
  it("las 2 AM todavía son la jornada del día anterior", () => {
    expect(businessDate(6, Date.parse("2026-12-19T08:00:00Z"))).toBe("2026-12-18"); // 2 AM local
    expect(businessDate(6, Date.parse("2026-12-19T12:00:00Z"))).toBe("2026-12-19"); // 6 AM local
  });

  it("va de 6 AM a 5:59 AM hora de Monterrey", () => {
    const [start, end] = businessDayRange("2026-12-18", 6);
    expect(new Date(start).toISOString()).toBe("2026-12-18T12:00:00.000Z");
    expect(new Date(end).toISOString()).toBe("2026-12-19T12:00:00.000Z");
  });

  it("formatea fechas y pesos", () => {
    expect(longDate("2026-12-18")).toBe("18 de diciembre");
    expect(formatPrice(124000)).toBe("$1,240");
    expect(formatPrice(2250)).toBe("$22.50");
  });
});

describe("corte de caja", () => {
  it("corte de hoy: cobrado, platillos del más vendido al menos y lo que sigue abierto", async () => {
    const ids = await seed();
    at("2026-12-18T20:00:00Z"); // 2 PM en Monterrey
    await order("mesa 1", [[ids["taco de asada"], 2], [ids["refresco"], 1]]);
    await pay("mesa 1");
    await order("mesa 2", [[ids["burrito"], 1], [ids["taco de asada"], 1]]);
    await pay("mesa 2");
    await order("mesa 3", [[ids["taco de pastor"], 1]]);

    expect(await corte(null)).toBe(
      [
        "Corte del 18 de diciembre:",
        "Cobrado: $139 en 2 órdenes.",
        "",
        "Vendido:",
        "- 3 × taco de asada $54",
        "- 1 × burrito $60",
        "- 1 × refresco $25",
        "",
        "Sigue abierta 1 orden sin cobrar (mesa 3), con $17.",
      ].join("\n"),
    );
  });

  it("lo cobrado a la 1:30 AM entra en el corte que se pide a las 2 AM", async () => {
    const ids = await seed();
    at("2026-12-19T07:30:00Z"); // 1:30 AM del 19 en Monterrey
    await order("mesa 1", [[ids["burrito"], 2]]);
    await pay("mesa 1");
    at("2026-12-19T08:00:00Z"); // 2 AM
    const reply = await corte(null);
    expect(reply).toContain("Corte del 18 de diciembre:");
    expect(reply).toContain("Cobrado: $120 en 1 orden.");
  });

  it("corte de ayer: solo lo de esa jornada y sin lo abierto de hoy", async () => {
    const ids = await seed();
    at("2026-12-17T22:00:00Z"); // 17 dic, 4 PM
    await order("mesa 1", [[ids["refresco"], 4]]);
    await pay("mesa 1");
    at("2026-12-18T18:00:00Z"); // 18 dic, mediodía
    await order("mesa 2", [[ids["burrito"], 1]]);
    await pay("mesa 2");
    await order("mesa 3", [[ids["taco de pastor"], 1]]);

    const reply = await corte("2026-12-17", "corte de ayer");
    expect(reply).toBe("Corte del 17 de diciembre:\nCobrado: $100 en 1 orden.\n\nVendido:\n- 4 × refresco $100");
  });

  it("una venta cuenta el día en que se cobró, no el que se pidió", async () => {
    const ids = await seed();
    at("2026-12-17T22:00:00Z"); // pidió el 17
    await order("mesa 1", [[ids["burrito"], 1]]);
    at("2026-12-18T15:00:00Z"); // pagó el 18
    await pay("mesa 1");
    expect(await corte("2026-12-17")).toBe("Corte del 17 de diciembre:\nNo se cobró ninguna orden.");
    expect(await corte(null)).toContain("Cobrado: $60 en 1 orden.");
  });

  it("avisa los platillos sin precio que no se sumaron", async () => {
    const ids = await seed();
    const gringa = (await addProduct(env.DB, "gringa")).id;
    at("2026-12-18T20:00:00Z");
    await order("mesa 1", [[gringa, 2], [ids["refresco"], 1]]);
    await pay("mesa 1");
    const reply = await corte(null);
    expect(reply).toContain("Cobrado: $25 en 1 orden.");
    expect(reply).toContain("- 2 × gringa (sin precio)");
    expect(reply).toContain("Ojo: 2 platillo(s) sin precio no están sumados.");
  });

  it("un día sin ventas no regresa un total en cero como si nada", async () => {
    await seed();
    at("2026-12-18T20:00:00Z");
    expect(await corte(null)).toBe("Corte del 18 de diciembre:\nNo se cobró ninguna orden.");
  });

  it("no da corte de un día que no ha llegado ni de una fecha rara", async () => {
    await seed();
    at("2026-12-18T20:00:00Z");
    expect(await corte("2026-12-25")).toBe("Ese día todavía no llega, no hay corte.");
    expect(await corte("el viernes")).toContain("No entendí de qué día");
  });

  it("solo la dueña puede pedir el corte", async () => {
    await seed();
    const { reply } = await handleMessage(env, AS_WAITER, "corte de hoy", fakeModel({ mesero_classify: { intent: "other" } }));
    expect(reply).toContain("No entendí tu mensaje");
  });
});
