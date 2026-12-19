import { Annotation, END, START, StateGraph, type LangGraphRunnableConfig } from "@langchain/langgraph";
import { z } from "zod";
import { addProduct, addWaiter, normalizePhone, removeWaiter } from "../services/catalog";
import { ask, deps, orNull } from "./shared";

export const AdminState = Annotation.Root({
  chatId: Annotation<string>,
  message: Annotation<string>,
  intent: Annotation<string | null>,
  extractedWaiter: Annotation<{ phone: string } | null>,
  extractedProduct: Annotation<{ name: string; details: string | null } | null>,
  reply: Annotation<string | null>,
});
type State = typeof AdminState.State;
type Config = LangGraphRunnableConfig;

// ─── Clasificar ──────────────────────────────────────────────────────────────

const CLASSIFY_SYSTEM = `Eres el asistente del administrador de un taquero. Clasifica el mensaje en una de estas categorías:
- "add_waiter": quiere dar de alta a un mesero
- "remove_waiter": quiere dar de baja a un mesero
- "add_product": quiere agregar un producto al menú
- "other": cualquier otro mensaje

Responde solo con la categoría exacta.`;

export const ClassifySchema = z.object({
  intent: z.enum(["add_waiter", "remove_waiter", "add_product", "other"]),
});

async function classify(state: State, config: Config) {
  const { model } = deps(config);
  const result = await ask<z.infer<typeof ClassifySchema>>(
    model, "admin_classify", ClassifySchema, CLASSIFY_SYSTEM, state.message,
  );
  return { intent: result.intent };
}

// ─── Meseros ─────────────────────────────────────────────────────────────────

const EXTRACT_ADD_WAITER_SYSTEM = `Extrae el número de teléfono del mesero que el administrador quiere dar de alta.
Devuelve el número exactamente como aparece en el mensaje (con el signo + si lo tiene).`;

const EXTRACT_REMOVE_WAITER_SYSTEM = `Extrae el número de teléfono del mesero que el administrador quiere dar de baja.
Devuelve el número exactamente como aparece en el mensaje (con el signo + si lo tiene).`;

export const WaiterSchema = z.object({
  phone: z.string().describe("Número de teléfono del mesero"),
});

async function extractAddWaiter(state: State, config: Config) {
  const { model } = deps(config);
  const result = await ask<z.infer<typeof WaiterSchema>>(
    model, "admin_add_waiter", WaiterSchema, EXTRACT_ADD_WAITER_SYSTEM, state.message,
  );
  return { extractedWaiter: result };
}

async function actAddWaiter(state: State, config: Config) {
  const { db } = deps(config);
  const phone = normalizePhone(state.extractedWaiter!.phone);
  try {
    await addWaiter(db, phone);
    return { reply: `Mesero ${phone} dado de alta correctamente.` };
  } catch {
    return { reply: `El mesero ${phone} ya está registrado.` };
  }
}

async function extractRemoveWaiter(state: State, config: Config) {
  const { model } = deps(config);
  const result = await ask<z.infer<typeof WaiterSchema>>(
    model, "admin_remove_waiter", WaiterSchema, EXTRACT_REMOVE_WAITER_SYSTEM, state.message,
  );
  return { extractedWaiter: result };
}

async function actRemoveWaiter(state: State, config: Config) {
  const { db } = deps(config);
  const phone = normalizePhone(state.extractedWaiter!.phone);
  const removed = await removeWaiter(db, phone);
  return { reply: removed ? `Mesero ${phone} dado de baja.` : `No encontré al mesero ${phone}.` };
}

// ─── Productos ───────────────────────────────────────────────────────────────

const EXTRACT_ADD_PRODUCT_SYSTEM = `Extrae el nombre del producto y sus detalles opcionales del mensaje del administrador.
El nombre es obligatorio. Los detalles son una descripción adicional y deben ser null si no se mencionan.`;

export const ProductSchema = z.object({
  name: z.string().describe("Nombre del producto"),
  details: z.string().nullable().describe("Descripción adicional, o null si no se menciona"),
});

async function extractAddProduct(state: State, config: Config) {
  const { model } = deps(config);
  const result = await ask<z.infer<typeof ProductSchema>>(
    model, "admin_add_product", ProductSchema, EXTRACT_ADD_PRODUCT_SYSTEM, state.message,
  );
  return { extractedProduct: { name: result.name, details: orNull(result.details) } };
}

async function actAddProduct(state: State, config: Config) {
  const { db } = deps(config);
  const data = state.extractedProduct!;
  try {
    const product = await addProduct(db, data.name, data.details);
    return { reply: `Producto '${product.name}' agregado al menú.` };
  } catch {
    return { reply: `El producto '${data.name.trim().toLowerCase()}' ya está en el menú.` };
  }
}

// ─── Otro ────────────────────────────────────────────────────────────────────

async function actOther() {
  return {
    reply: "No entendí tu mensaje. Puedes dar de alta meseros, dar de baja meseros o agregar productos al menú.",
  };
}

// ─── Grafo ───────────────────────────────────────────────────────────────────

function routeIntent(state: State): string {
  if (state.intent === "add_waiter") return "extract_add_waiter";
  if (state.intent === "remove_waiter") return "extract_remove_waiter";
  if (state.intent === "add_product") return "extract_add_product";
  return "act_other";
}

// Se compila una sola vez, al cargar el Worker.
export const adminGraph = new StateGraph(AdminState)
  .addNode("classify", classify)
  .addNode("extract_add_waiter", extractAddWaiter)
  .addNode("act_add_waiter", actAddWaiter)
  .addNode("extract_remove_waiter", extractRemoveWaiter)
  .addNode("act_remove_waiter", actRemoveWaiter)
  .addNode("extract_add_product", extractAddProduct)
  .addNode("act_add_product", actAddProduct)
  .addNode("act_other", actOther)
  .addEdge(START, "classify")
  .addConditionalEdges("classify", routeIntent, [
    "extract_add_waiter",
    "extract_remove_waiter",
    "extract_add_product",
    "act_other",
  ])
  .addEdge("extract_add_waiter", "act_add_waiter")
  .addEdge("extract_remove_waiter", "act_remove_waiter")
  .addEdge("extract_add_product", "act_add_product")
  .addEdge("act_add_waiter", END)
  .addEdge("act_remove_waiter", END)
  .addEdge("act_add_product", END)
  .addEdge("act_other", END)
  .compile();
