import { Annotation, END, START, StateGraph, type LangGraphRunnableConfig } from "@langchain/langgraph";
import { z } from "zod";
import { addProduct, findProduct, formatPrice, listProducts, setPrice, toCents } from "../services/catalog";
import { buildReport, businessDate, reportText } from "../services/report";
import { addWaiter, formatCode, type Invite, listWaiters, newInvite, removeWaiter } from "../services/staff";
import { localMoment, weekday } from "../time";
import { ask, deps, orNull } from "./shared";

export const AdminState = Annotation.Root({
  chatId: Annotation<string>,
  message: Annotation<string>,
  intent: Annotation<string | null>,
  extractedWaiter: Annotation<{ name: string } | null>,
  extractedProduct: Annotation<{ name: string; details: string | null; price: number | null } | null>,
  extractedPrice: Annotation<{ product_id: string | null; requested: string; price: number } | null>,
  extractedReport: Annotation<{ date: string | null } | null>,
  reply: Annotation<string | null>,
});
type State = typeof AdminState.State;
type Config = LangGraphRunnableConfig;

// ─── Clasificar ──────────────────────────────────────────────────────────────

const CLASSIFY_SYSTEM = `Eres el asistente del administrador de un taquero. Clasifica el mensaje en una de estas categorías:
- "add_waiter": quiere dar de alta a un mesero nuevo
- "new_code": quiere un código nuevo para un mesero que ya existe (se le perdió, cambió de teléfono, se le venció)
- "remove_waiter": quiere dar de baja a un mesero
- "list_waiters": pregunta quiénes son sus meseros
- "add_product": quiere agregar un producto nuevo al menú (puede traer su precio)
- "set_price": quiere ponerle o cambiarle el precio a un producto que ya está en el menú
- "report": pide el corte de caja o cuánto se vendió en un día
- "other": cualquier otro mensaje

Responde solo con la categoría exacta.`;

export const ClassifySchema = z.object({
  intent: z.enum(["add_waiter", "new_code", "remove_waiter", "list_waiters", "add_product", "set_price", "report", "other"]),
});

async function classify(state: State, config: Config) {
  const { model } = deps(config);
  const result = await ask<z.infer<typeof ClassifySchema>>(
    model, "admin_classify", ClassifySchema, CLASSIFY_SYSTEM, state.message,
  );
  return { intent: result.intent };
}

// ─── Meseros ─────────────────────────────────────────────────────────────────

const EXTRACT_WAITER_SYSTEM = `Extrae el nombre del mesero del mensaje del administrador, tal como lo escribió
("da de alta a Juan" → "Juan", "código nuevo para la Güera" → "Güera"). Sin "el", "la" ni "mesero".`;

export const WaiterSchema = z.object({
  name: z.string().describe("Nombre del mesero"),
});

async function extractWaiter(state: State, config: Config) {
  const { model } = deps(config);
  const result = await ask<z.infer<typeof WaiterSchema>>(
    model, "admin_waiter", WaiterSchema, EXTRACT_WAITER_SYSTEM, state.message,
  );
  return { extractedWaiter: { name: result.name.trim() } };
}

const NO_NAME = "¿Cómo se llama el mesero?";

function inviteText(invite: Invite): string {
  return (
    `Pásale a ${invite.name} este código: ${formatCode(invite.code)}\n` +
    `Que se lo escriba al bot de Telegram. Sirve una sola vez y vence el ${localMoment(invite.expiresAt)}.`
  );
}

async function actAddWaiter(state: State, config: Config) {
  const { db } = deps(config);
  const name = state.extractedWaiter!.name;
  if (!name) return { reply: NO_NAME };
  const invite = await addWaiter(db, name);
  if (!invite) {
    return { reply: `Ya hay un mesero que se llama ${name}. Si se le perdió el código, dime "código nuevo para ${name}".` };
  }
  return { reply: `Listo, di de alta a ${invite.name}.\n${inviteText(invite)}` };
}

async function actNewCode(state: State, config: Config) {
  const { db } = deps(config);
  const name = state.extractedWaiter!.name;
  if (!name) return { reply: NO_NAME };
  const invite = await newInvite(db, name);
  if (!invite) return { reply: `No encontré al mesero ${name}.` };
  return {
    reply:
      `Código nuevo para ${invite.name}; el anterior ya no sirve. Su Telegram de ahora sigue ` +
      `funcionando hasta que use este código.\n${inviteText(invite)}`,
  };
}

async function actRemoveWaiter(state: State, config: Config) {
  const { db } = deps(config);
  const name = state.extractedWaiter!.name;
  if (!name) return { reply: NO_NAME };
  const removed = await removeWaiter(db, name);
  return { reply: removed ? `Mesero ${removed} dado de baja. El bot ya no le contesta.` : `No encontré al mesero ${name}.` };
}

async function actListWaiters(_state: State, config: Config) {
  const { db } = deps(config);
  const waiters = await listWaiters(db);
  if (waiters.length === 0) return { reply: "No tienes meseros dados de alta. Dime \"da de alta a Juan\"." };
  const now = Date.now();
  const lines = waiters.map((w) => {
    if (w.telegram_id !== null) return `- ${w.name}`;
    if (w.invite_expires_at !== null && w.invite_expires_at > now) return `- ${w.name} (todavía no entra con su código)`;
    return `- ${w.name} (su código venció; pídeme uno nuevo)`;
  });
  return { reply: `Tus meseros:\n${lines.join("\n")}` };
}

// ─── Alta de producto ────────────────────────────────────────────────────────

const EXTRACT_ADD_PRODUCT_SYSTEM = `Extrae el nombre del producto, sus detalles opcionales y su precio del mensaje del administrador.
El nombre es obligatorio. Los detalles son una descripción adicional y deben ser null si no se mencionan.
El precio es en pesos mexicanos, como número ("a 18", "$18", "18 pesos" → 18); null si no se menciona.`;

export const ProductSchema = z.object({
  name: z.string().describe("Nombre del producto"),
  details: z.string().nullable().describe("Descripción adicional, o null si no se menciona"),
  price: z.number().min(0).nullable().describe("Precio en pesos, o null si no se menciona"),
});

async function extractAddProduct(state: State, config: Config) {
  const { model } = deps(config);
  const result = await ask<z.infer<typeof ProductSchema>>(
    model, "admin_add_product", ProductSchema, EXTRACT_ADD_PRODUCT_SYSTEM, state.message,
  );
  return { extractedProduct: { name: result.name, details: orNull(result.details), price: result.price } };
}

async function actAddProduct(state: State, config: Config) {
  const { db } = deps(config);
  const data = state.extractedProduct!;
  const priceCents = data.price === null ? null : toCents(data.price);
  try {
    const product = await addProduct(db, data.name, data.details, priceCents);
    if (priceCents === null) {
      return {
        reply: `Producto '${product.name}' agregado al menú, pero sin precio. Dime "${product.name} a 25" para ponérselo.`,
      };
    }
    return { reply: `Producto '${product.name}' agregado al menú a ${formatPrice(priceCents)}.` };
  } catch {
    return { reply: `El producto '${data.name.trim().toLowerCase()}' ya está en el menú.` };
  }
}

// ─── Cambiar precio ──────────────────────────────────────────────────────────

const EXTRACT_PRICE_SYSTEM = `Eres el asistente del administrador de un taquero. Extrae a qué producto del catálogo
le quiere poner o cambiar el precio, y el precio nuevo en pesos mexicanos.

- product_id: el id del catálogo (null si el nombre no coincide con ningún producto)
- requested: el nombre como lo escribió el administrador
- price: el precio nuevo como número ("a 20", "$20", "20 pesos" → 20)`;

export const PriceSchema = z.object({
  product_id: z.string().nullable().describe("ID del catálogo, o null si no coincide"),
  requested: z.string().describe("Nombre del producto según el administrador"),
  price: z.number().min(0).describe("Precio nuevo en pesos"),
});

async function extractPrice(state: State, config: Config) {
  const { db, model } = deps(config);
  const products = await listProducts(db);
  const catalog = products.length
    ? products.map((p) => `- id: ${p.id}, nombre: ${p.name}`).join("\n")
    : "(catálogo vacío)";
  const result = await ask<z.infer<typeof PriceSchema>>(
    model, "admin_set_price", PriceSchema, EXTRACT_PRICE_SYSTEM, `Catálogo:\n${catalog}\n\nMensaje: ${state.message}`,
  );
  return { extractedPrice: { ...result, product_id: orNull(result.product_id) } };
}

async function actSetPrice(state: State, config: Config) {
  const { db } = deps(config);
  const data = state.extractedPrice!;
  const product = data.product_id ? await findProduct(db, data.product_id) : null;
  if (!product) return { reply: `No encontré '${data.requested}' en el menú.` };

  const priceCents = toCents(data.price);
  await setPrice(db, product.id, priceCents);
  const before = product.price_cents === null ? "" : ` (antes ${formatPrice(product.price_cents)})`;
  return { reply: `Listo, '${product.name}' ahora cuesta ${formatPrice(priceCents)}${before}.` };
}

// ─── Corte de caja ───────────────────────────────────────────────────────────

const EXTRACT_REPORT_SYSTEM = `Eres el asistente del administrador de un taquero. Te piden el corte de caja de un día.
Devuelve la fecha del corte en formato AAAA-MM-DD.
- "corte de hoy", "corte" sin fecha o "cuánto vendimos": null
- "ayer", "antier", "el viernes", "el 17 de diciembre": calcula la fecha a partir de la fecha de hoy que te doy`;

export const ReportSchema = z.object({
  date: z.string().nullable().describe("Fecha AAAA-MM-DD del corte, o null para hoy"),
});

async function extractReport(state: State, config: Config) {
  const { model, businessDayStartHour } = deps(config);
  const today = businessDate(businessDayStartHour);
  const result = await ask<z.infer<typeof ReportSchema>>(
    model, "admin_report", ReportSchema, EXTRACT_REPORT_SYSTEM, `Hoy es ${weekday(today)} ${today}.\n\nMensaje: ${state.message}`,
  );
  return { extractedReport: { date: orNull(result.date) } };
}

/** "2026-12-17" sí; "2026-02-30" no (Date.parse lo pasaría al 2 de marzo). */
function isRealDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const time = Date.parse(date);
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === date;
}

async function actReport(state: State, config: Config) {
  const { db, businessDayStartHour } = deps(config);
  const today = businessDate(businessDayStartHour);
  const date = state.extractedReport!.date ?? today;
  if (!isRealDate(date)) {
    return { reply: "No entendí de qué día quieres el corte. Dime por ejemplo \"corte de hoy\" o \"corte del 17 de diciembre\"." };
  }
  if (date > today) return { reply: "Ese día todavía no llega, no hay corte." };

  // Lo que sigue abierto solo tiene sentido en el corte de la jornada actual.
  const report = await buildReport(db, date, businessDayStartHour, date === today);
  return { reply: reportText(report) };
}

// ─── Otro ────────────────────────────────────────────────────────────────────

async function actOther() {
  return {
    reply:
      "No entendí tu mensaje. Puedes dar de alta o de baja meseros, pedir un código nuevo para uno, ver tus meseros, agregar productos al menú, cambiarles el precio o pedir el corte de caja.",
  };
}

// ─── Grafo ───────────────────────────────────────────────────────────────────

function routeIntent(state: State): string {
  if (state.intent === "add_waiter" || state.intent === "new_code" || state.intent === "remove_waiter") {
    return "extract_waiter";
  }
  if (state.intent === "list_waiters") return "act_list_waiters";
  if (state.intent === "add_product") return "extract_add_product";
  if (state.intent === "set_price") return "extract_price";
  if (state.intent === "report") return "extract_report";
  return "act_other";
}

// Se compila una sola vez, al cargar el Worker.
export const adminGraph = new StateGraph(AdminState)
  .addNode("classify", classify)
  .addNode("extract_waiter", extractWaiter)
  .addNode("act_add_waiter", actAddWaiter)
  .addNode("act_new_code", actNewCode)
  .addNode("act_remove_waiter", actRemoveWaiter)
  .addNode("act_list_waiters", actListWaiters)
  .addNode("extract_add_product", extractAddProduct)
  .addNode("act_add_product", actAddProduct)
  .addNode("extract_price", extractPrice)
  .addNode("act_set_price", actSetPrice)
  .addNode("extract_report", extractReport)
  .addNode("act_report", actReport)
  .addNode("act_other", actOther)
  .addEdge(START, "classify")
  .addConditionalEdges("classify", routeIntent, [
    "extract_waiter",
    "act_list_waiters",
    "extract_add_product",
    "extract_price",
    "extract_report",
    "act_other",
  ])
  .addEdge("extract_report", "act_report")
  .addEdge("act_report", END)
  .addConditionalEdges("extract_waiter", (state: State) => {
    if (state.intent === "add_waiter") return "act_add_waiter";
    if (state.intent === "new_code") return "act_new_code";
    return "act_remove_waiter";
  }, ["act_add_waiter", "act_new_code", "act_remove_waiter"])
  .addEdge("extract_add_product", "act_add_product")
  .addEdge("extract_price", "act_set_price")
  .addEdge("act_add_waiter", END)
  .addEdge("act_new_code", END)
  .addEdge("act_remove_waiter", END)
  .addEdge("act_list_waiters", END)
  .addEdge("act_add_product", END)
  .addEdge("act_set_price", END)
  .addEdge("act_other", END)
  .compile();
