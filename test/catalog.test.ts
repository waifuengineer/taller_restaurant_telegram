import { describe, expect, it } from "vitest";
import {
  addProduct,
  addWaiter,
  findProduct,
  isWaiter,
  listProducts,
  normalizePhone,
  removeWaiter,
} from "../src/services/catalog";
import { env } from "./helpers";

describe("normalizePhone", () => {
  it("deja + y dígitos", () => {
    expect(normalizePhone("+1 (555) 000-1111")).toBe("+15550001111");
  });

  it("quita el 1 viejo de los celulares de México", () => {
    expect(normalizePhone("+52 1 81 1234 5678")).toBe("+528112345678");
    expect(normalizePhone("+52 81 1234 5678")).toBe("+528112345678");
  });

  it("agrega el + que Telegram a veces no manda", () => {
    expect(normalizePhone("528112345678")).toBe("+528112345678");
  });
});

describe("productos", () => {
  it("guarda el nombre en minúsculas y no permite duplicados", async () => {
    const product = await addProduct(env.DB, "  Taco de Asada ", "con todo");
    expect(product.name).toBe("taco de asada");
    expect(await findProduct(env.DB, product.id)).toMatchObject({ name: "taco de asada", details: "con todo" });
    await expect(addProduct(env.DB, "TACO DE ASADA")).rejects.toThrow(/already exists/);
    expect(await listProducts(env.DB)).toHaveLength(1);
  });
});

describe("meseros", () => {
  it("alta, duplicado y baja", async () => {
    await addWaiter(env.DB, "+528111111111");
    expect(await isWaiter(env.DB, "+528111111111")).toBe(true);
    await expect(addWaiter(env.DB, "+528111111111")).rejects.toThrow(/already registered/);
    expect(await removeWaiter(env.DB, "+528111111111")).toBe(true);
    expect(await removeWaiter(env.DB, "+528111111111")).toBe(false);
    expect(await isWaiter(env.DB, "+528111111111")).toBe(false);
  });
});
