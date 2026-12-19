import { Annotation, END, START, StateGraph, type LangGraphRunnableConfig } from "@langchain/langgraph";
import { z } from "zod";
import type { KitchenChange } from "../env";
import { findProduct, listProducts, type Product } from "../services/catalog";
import {
  clearActiveOrder,
  clearPendingItems,
  getActiveOrder,
  getPendingItems,
  setActiveOrder,
  setPendingItems,
} from "../services/context";
import {
  appendItems,
  billText,
  closeOrder,
  findOpenOrder,
  getOrder,
  normalizeLabel,
  openOrder,
  removeItem,
  type Order,
  type OrderItem,
} from "../services/orders";
import { ask, deps, orNull } from "./shared";

// Más de esto de un solo platillo en un mensaje se pregunta antes de capturarlo.
export const MAX_QUANTITY = 30;

type ExtractedItem = { product_id: string | null; requested: string; details: string | null; quantity: number };

export const MeseroState = Annotation.Root({
  chatId: Annotation<string>,
  message: Annotation<string>,
  intent: Annotation<string | null>,
  extractedOrder: Annotation<{ label: string | null; items: ExtractedItem[] } | null>,
  extractedRemoval: Annotation<{ label: string | null; product_id: string | null; requested: string; quantity: number } | null>,
  extractedBill: Annotation<{ label: string | null } | null>,
  extractedPaid: Annotation<{ label: string | null } | null>,
  reply: Annotation<string | null>,
  // Comandas que cambiaron en este turno; el Worker se las avisa a la cocina.
  kitchen: Annotation<KitchenChange[]>({ reducer: (a, b) => a.concat(b), default: () => [] }),
});
type State = typeof MeseroState.State;
type Config = LangGraphRunnableConfig;

// ─── Ayudantes ───────────────────────────────────────────────────────────────

async function catalogText(db: D1Database): Promise<string> {
  const products = await listProducts(db);
  if (products.length === 0) return "(catálogo vacío)";
  return products
    .map((p) => `- id: ${p.id}, nombre: ${p.name}` + (p.details ? `, descripción: ${p.details}` : ""))
    .join("\n");
}

/** La orden abierta con esa clave, o la que el mesero trae en mano si no dijo clave. */
async function resolveOrder(db: D1Database, waiterId: string, label: string | null): Promise<Order | null> {
  if (label) return findOpenOrder(db, normalizeLabel(label));
  const activeId = await getActiveOrder(db, waiterId);
  if (!activeId) return null;
  const order = await getOrder(db, activeId);
  return order && order.status === "open" ? order : null;
}

/** Separa los ítems que sí están en el catálogo de los que no (o que el modelo inventó). */
async function resolveProducts(db: D1Database, items: ExtractedItem[]) {
  const resolved: [ExtractedItem, Product][] = [];
  const unmatched: string[] = [];
  for (const item of items) {
    const product = item.product_id ? await findProduct(db, item.product_id) : null;
    if (product) resolved.push([item, product]);
    else unmatched.push(item.requested);
  }
  return { resolved, unmatched };
}

/** Una entrada por unidad: "2 de asada" son dos ítems. */
function expandItems(resolved: [ExtractedItem, Product][]): OrderItem[] {
  const result: OrderItem[] = [];
  for (const [item, product] of resolved) {
    for (let i = 0; i < item.quantity; i++) {
      // El precio se copia ahora: si luego cambia, esta orden conserva el de hoy.
      result.push({
        product_id: product.id,
        product_name: product.name,
        details: item.details,
        unit_price_cents: product.price_cents,
      });
    }
  }
  return result;
}

/**
 * Lo que se escribe del contexto del mesero DESPUÉS de guardar la orden. Si falla, solo se
 * registra: la orden ya quedó y el mesero debe recibir su confirmación (si no, la reenvía y
 * se duplica), y la tablet su aviso.
 */
async function afterSave(write: () => Promise<unknown>): Promise<void> {
  try {
    await write();
  } catch (err) {
    console.error("No se guardó el contexto del mesero", err);
  }
}

/** Suma a la orden abierta con esa clave o la crea, y la deja en mano del mesero. */
async function openOrAppend(db: D1Database, waiterId: string, label: string, items: OrderItem[]) {
  const existing = await findOpenOrder(db, label);
  const { order, changes } = existing
    ? await appendItems(db, existing.id, items)
    : await openOrder(db, label, waiterId, items);
  await afterSave(() => setActiveOrder(db, waiterId, order.id));
  return changes;
}

/** Si otra petición cerró la orden a media acción, el servicio lanza error: se contesta bonito. */
function safeAct(fn: (state: State, config: Config) => Promise<Partial<State>>) {
  return async (state: State, config: Config) => {
    try {
      return await fn(state, config);
    } catch (err) {
      console.error(err);
      return { reply: "La orden cambió mientras procesaba tu mensaje. Inténtalo de nuevo." };
    }
  };
}

// ─── Clasificar ──────────────────────────────────────────────────────────────

const CLASSIFY_SYSTEM = `Eres el asistente de un taquero. Clasifica el mensaje del mesero en una de estas categorías:
- "order": quiere capturar platillos, indicar la mesa de una orden, o continuar una orden en curso
- "remove_item": quiere quitar o eliminar un platillo de una comanda
- "bill": pide la cuenta de una mesa u orden
- "paid": avisa que una mesa u orden ya pagó
- "other": cualquier otro mensaje (saludo, pregunta general, etc.)

Responde solo con la categoría exacta.`;

export const ClassifySchema = z.object({
  intent: z.enum(["order", "remove_item", "bill", "paid", "other"]),
});

async function classify(state: State, config: Config) {
  const { model } = deps(config);
  const result = await ask<z.infer<typeof ClassifySchema>>(
    model, "mesero_classify", ClassifySchema, CLASSIFY_SYSTEM, state.message,
  );
  return { intent: result.intent };
}

// ─── Ordenar ─────────────────────────────────────────────────────────────────

const EXTRACT_ORDER_SYSTEM = `Eres un asistente para capturar pedidos en un taquero.
Tu tarea: extraer el pedido del mensaje del mesero y compararlo con el catálogo de productos.

Para cada producto mencionado:
- Busca el product_id en el catálogo (usa null si el nombre no coincide con ningún producto)
- Extrae detalles especiales en "details" (ej: "sin cebolla", "con todo")
- Registra la cantidad exacta (por defecto 1)

Para la clave del área (mesa, orden, etc.):
- Normaliza a minúsculas con dígitos: "Mesa Uno" → "mesa 1", "Mesa 2" → "mesa 2"
- Si no se menciona ninguna clave, devuelve null

Si el mensaje solo indica una mesa u orden sin platillos, devuelve items vacío y la clave en label.`;

export const OrderSchema = z.object({
  label: z.string().nullable().describe("Clave de mesa u orden normalizada, o null si no se menciona"),
  items: z.array(
    z.object({
      product_id: z.string().nullable().describe("ID del catálogo, o null si no coincide"),
      requested: z.string().describe("Nombre original del mesero"),
      details: z.string().nullable().describe("Detalles especiales, o null si no hay"),
      quantity: z.number().int().min(1).describe("Cantidad pedida"),
    }),
  ),
});

async function extractOrder(state: State, config: Config) {
  const { db, model } = deps(config);
  const human = `Catálogo de productos:\n${await catalogText(db)}\n\nMensaje del mesero: ${state.message}`;
  const result = await ask<z.infer<typeof OrderSchema>>(model, "mesero_order", OrderSchema, EXTRACT_ORDER_SYSTEM, human);
  return {
    extractedOrder: {
      label: orNull(result.label),
      items: result.items.map((i) => ({ ...i, product_id: orNull(i.product_id), details: orNull(i.details) })),
    },
  };
}

async function actOrder(state: State, config: Config): Promise<Partial<State>> {
  const { db } = deps(config);
  const waiterId = state.chatId;
  const { label, items } = state.extractedOrder!;

  // Algo que no está en el catálogo: no se captura nada.
  const { resolved, unmatched } = await resolveProducts(db, items ?? []);
  if (unmatched.length > 0) {
    const names = unmatched.map((u) => `"${u}"`).join(", ");
    return { reply: `No encontré en el catálogo: ${names}. Usa el nombre exacto del producto.` };
  }

  // Una cantidad enorme suele ser un error de dictado ("mil" en vez de "un"): se pregunta antes.
  const tooMany = resolved.find(([item]) => item.quantity > MAX_QUANTITY);
  if (tooMany) {
    const [item, product] = tooMany;
    return {
      reply: `¿Seguro que son ${item.quantity} de ${product.name}? Es mucho de una vez; mándalo en partes de hasta ${MAX_QUANTITY}.`,
    };
  }

  // Clave y platillos. Si había platillos esperando su mesa, se van con estos.
  if (label && resolved.length > 0) {
    const norm = normalizeLabel(label);
    const pending = (await getPendingItems(db, waiterId)) ?? [];
    const newItems = [...pending, ...expandItems(resolved)];
    const kitchen = await openOrAppend(db, waiterId, norm, newItems);
    if (pending.length > 0) await afterSave(() => clearPendingItems(db, waiterId));
    const extra = pending.length > 0 ? ` (incluye ${pending.length} que tenías anotado(s))` : "";
    return { reply: `Listo, agregué ${newItems.length} platillo(s) a la orden '${norm}'${extra}.`, kitchen };
  }

  // Platillos sin clave: van a la orden en mano o se guardan esperando la mesa.
  if (resolved.length > 0) {
    const newItems = expandItems(resolved);
    const activeId = await getActiveOrder(db, waiterId);
    const active = activeId ? await getOrder(db, activeId) : null;
    if (active && active.status === "open") {
      const { changes } = await appendItems(db, active.id, newItems);
      await afterSave(() => setActiveOrder(db, waiterId, active.id));
      return { reply: `Listo, agregué ${newItems.length} platillo(s) a la orden '${active.label}'.`, kitchen: changes };
    }
    // Se suman a lo que ya esperaba su mesa, no lo reemplazan.
    const pending = (await getPendingItems(db, waiterId)) ?? [];
    await setPendingItems(db, waiterId, [...pending, ...newItems]);
    return { reply: "Anotado. ¿Para qué mesa u orden es?" };
  }

  // Clave sin platillos: completa lo pendiente o cambia de orden.
  if (label) {
    const norm = normalizeLabel(label);
    const pending = await getPendingItems(db, waiterId);
    if (pending && pending.length > 0) {
      const kitchen = await openOrAppend(db, waiterId, norm, pending);
      await afterSave(() => clearPendingItems(db, waiterId));
      return { reply: `Orden '${norm}' con ${pending.length} platillo(s) anotado(s).`, kitchen };
    }
    const existing = await findOpenOrder(db, norm);
    if (existing) {
      await setActiveOrder(db, waiterId, existing.id);
      return { reply: `Cambié a la orden '${norm}'.` };
    }
    return { reply: `No hay orden abierta con la clave '${norm}'. ¿Qué quieres ordenar?` };
  }

  return { reply: "No entendí el pedido. ¿Para qué mesa y qué platillos?" };
}

// ─── Quitar ──────────────────────────────────────────────────────────────────

const EXTRACT_REMOVAL_SYSTEM = `Eres un asistente para un taquero. Extrae la información para quitar un platillo de una comanda.

Identifica:
- El product_id del catálogo que se quiere quitar (null si no coincide)
- El nombre como lo mencionó el mesero
- La cantidad a quitar (por defecto 1)
- La clave de la mesa u orden (null si no se menciona). Consérvala completa,
  normalizada a minúsculas con dígitos: "de la Mesa Uno" → "mesa 1".`;

export const RemovalSchema = z.object({
  label: z.string().nullable().describe("Clave de la orden, o null si no se menciona"),
  product_id: z.string().nullable().describe("ID del producto a quitar, o null si no coincide"),
  requested: z.string().describe("Nombre del producto según el mesero"),
  quantity: z.number().int().min(1).describe("Cantidad a quitar"),
});

async function extractRemoval(state: State, config: Config) {
  const { db, model } = deps(config);
  const human = `Catálogo:\n${await catalogText(db)}\n\nMensaje: ${state.message}`;
  const result = await ask<z.infer<typeof RemovalSchema>>(
    model, "mesero_removal", RemovalSchema, EXTRACT_REMOVAL_SYSTEM, human,
  );
  return { extractedRemoval: { ...result, label: orNull(result.label), product_id: orNull(result.product_id) } };
}

async function actRemoval(state: State, config: Config): Promise<Partial<State>> {
  const { db } = deps(config);
  const data = state.extractedRemoval!;

  if (data.product_id === null) return { reply: `No encontré '${data.requested}' en el catálogo.` };

  const order = await resolveOrder(db, state.chatId, data.label);
  if (!order) {
    const labelMsg = data.label ? `'${normalizeLabel(data.label)}'` : "activa";
    return { reply: `No hay ninguna orden abierta ${labelMsg}.` };
  }

  const { removed, changes } = await removeItem(db, order.id, data.product_id, data.quantity);
  if (removed === 0) return { reply: `No había '${data.requested}' en la orden '${order.label}'.` };
  return { reply: `Quité ${removed} × '${data.requested}' de la orden '${order.label}'.`, kitchen: changes };
}

// ─── Cuenta ──────────────────────────────────────────────────────────────────

const EXTRACT_BILL_SYSTEM = `Eres un asistente para un taquero. Identifica la clave de la mesa u orden para la que el mesero pide la cuenta.
Normaliza a minúsculas con dígitos (ej: "Mesa 1" → "mesa 1").
Si no se menciona ninguna clave específica, devuelve null.`;

export const BillSchema = z.object({
  label: z.string().nullable().describe("Clave de la orden, o null si no se menciona"),
});

async function extractBill(state: State, config: Config) {
  const { model } = deps(config);
  const result = await ask<z.infer<typeof BillSchema>>(
    model, "mesero_bill", BillSchema, EXTRACT_BILL_SYSTEM, `Mensaje: ${state.message}`,
  );
  return { extractedBill: { label: orNull(result.label) } };
}

async function actBill(state: State, config: Config): Promise<Partial<State>> {
  const { db, billClosesOrder } = deps(config);
  const waiterId = state.chatId;
  const label = state.extractedBill!.label;

  const order = await resolveOrder(db, waiterId, label);
  if (!order) {
    const labelMsg = label ? `'${normalizeLabel(label)}'` : "activa";
    return { reply: `No hay ninguna orden abierta ${labelMsg}.` };
  }
  if (order.items.length === 0) {
    return { reply: `La orden '${order.label}' no tiene platillos capturados. No se cerró.` };
  }

  const bill = billText(order);

  // Con BILL_CLOSES_ORDER apagado (default), la orden sigue abierta hasta que digan "ya pagó".
  if (!billClosesOrder) return { reply: bill };

  await closeOrder(db, order.id);
  await afterSave(async () => {
    if ((await getActiveOrder(db, waiterId)) === order.id) await clearActiveOrder(db, waiterId);
  });
  return { reply: bill };
}

// ─── Ya pagó ─────────────────────────────────────────────────────────────────

const EXTRACT_PAID_SYSTEM = `Eres un asistente para un taquero. Identifica la clave de la mesa u orden que el mesero avisa que ya pagó.
Normaliza a minúsculas con dígitos (ej: "la Mesa Uno" → "mesa 1").
Si no se menciona ninguna clave específica, devuelve null.`;

async function extractPaid(state: State, config: Config) {
  const { model } = deps(config);
  const result = await ask<z.infer<typeof BillSchema>>(
    model, "mesero_paid", BillSchema, EXTRACT_PAID_SYSTEM, `Mensaje: ${state.message}`,
  );
  return { extractedPaid: { label: orNull(result.label) } };
}

/** Cierra la orden: la mesa queda lista para reciclarse. */
async function actPaid(state: State, config: Config): Promise<Partial<State>> {
  const { db } = deps(config);
  const waiterId = state.chatId;
  const label = state.extractedPaid!.label;

  const order = await resolveOrder(db, waiterId, label);
  if (!order) {
    const labelMsg = label ? `'${normalizeLabel(label)}'` : "activa";
    return { reply: `No hay ninguna orden abierta ${labelMsg}.` };
  }

  await closeOrder(db, order.id);
  await afterSave(async () => {
    if ((await getActiveOrder(db, waiterId)) === order.id) await clearActiveOrder(db, waiterId);
  });
  return { reply: `Listo, la orden '${order.label}' quedó pagada y cerrada.` };
}

// ─── Otro ────────────────────────────────────────────────────────────────────

async function actOther() {
  return { reply: "No entendí tu mensaje. Puedes decirme qué pedir, qué quitar, pedir la cuenta o avisar que una mesa ya pagó." };
}

// ─── Grafo ───────────────────────────────────────────────────────────────────

function routeIntent(state: State): string {
  if (state.intent === "order") return "extract_order";
  if (state.intent === "remove_item") return "extract_removal";
  if (state.intent === "bill") return "extract_bill";
  if (state.intent === "paid") return "extract_paid";
  return "act_other";
}

// Se compila una sola vez, al cargar el Worker.
export const meseroGraph = new StateGraph(MeseroState)
  .addNode("classify", classify)
  .addNode("extract_order", extractOrder)
  .addNode("act_order", safeAct(actOrder))
  .addNode("extract_removal", extractRemoval)
  .addNode("act_removal", safeAct(actRemoval))
  .addNode("extract_bill", extractBill)
  .addNode("act_bill", safeAct(actBill))
  .addNode("extract_paid", extractPaid)
  .addNode("act_paid", safeAct(actPaid))
  .addNode("act_other", actOther)
  .addEdge(START, "classify")
  .addConditionalEdges("classify", routeIntent, [
    "extract_order",
    "extract_removal",
    "extract_bill",
    "extract_paid",
    "act_other",
  ])
  .addEdge("extract_order", "act_order")
  .addEdge("extract_removal", "act_removal")
  .addEdge("extract_bill", "act_bill")
  .addEdge("extract_paid", "act_paid")
  .addEdge("act_order", END)
  .addEdge("act_removal", END)
  .addEdge("act_bill", END)
  .addEdge("act_paid", END)
  .addEdge("act_other", END)
  .compile();
