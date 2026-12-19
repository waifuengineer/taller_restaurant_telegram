import { afterEach, describe, expect, it, vi } from "vitest";
import {
  clearActiveOrder,
  CONTEXT_TTL_MS,
  getActiveOrder,
  getPendingItems,
  setActiveOrder,
  setPendingItems,
} from "../src/services/context";
import { env, WAITER } from "./helpers";

afterEach(() => vi.useRealTimers());

describe("contexto del mesero", () => {
  it("guarda la orden en mano y los ítems pendientes por separado", async () => {
    await setActiveOrder(env.DB, WAITER, "orden-1");
    await setPendingItems(env.DB, WAITER, [{ product_id: "p", product_name: "refresco", details: null }]);
    expect(await getActiveOrder(env.DB, WAITER)).toBe("orden-1");
    expect(await getPendingItems(env.DB, WAITER)).toHaveLength(1);
    await clearActiveOrder(env.DB, WAITER);
    expect(await getActiveOrder(env.DB, WAITER)).toBeNull();
    expect(await getPendingItems(env.DB, WAITER)).toHaveLength(1);
  });

  it("vence a los 5 minutos sin actividad", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-18T20:00:00Z"));
    await setActiveOrder(env.DB, WAITER, "orden-1");
    vi.setSystemTime(Date.now() + CONTEXT_TTL_MS - 1000);
    expect(await getActiveOrder(env.DB, WAITER)).toBe("orden-1");
    vi.setSystemTime(Date.now() + 2000);
    expect(await getActiveOrder(env.DB, WAITER)).toBeNull();
  });
});
