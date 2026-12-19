import { describe, expect, it } from "vitest";
import { addProduct, findProduct, listProducts } from "../src/services/catalog";
import { env } from "./helpers";

describe("productos", () => {
  it("guarda el nombre en minúsculas y no permite duplicados", async () => {
    const product = await addProduct(env.DB, "  Taco de Asada ", "con todo");
    expect(product.name).toBe("taco de asada");
    expect(await findProduct(env.DB, product.id)).toMatchObject({ name: "taco de asada", details: "con todo" });
    await expect(addProduct(env.DB, "TACO DE ASADA")).rejects.toThrow(/already exists/);
    expect(await listProducts(env.DB)).toHaveLength(1);
  });
});

