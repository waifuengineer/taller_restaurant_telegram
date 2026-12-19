export type Product = {
  id: string;
  name: string;
  details: string | null;
  created_at: number;
};

/**
 * Deja el teléfono como "+" y dígitos.
 * Los celulares de México se guardan sin el "1" viejo, porque así los manda Telegram:
 * "+52 1 81 1234 5678" -> "+528112345678".
 */
export function normalizePhone(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (digits.startsWith("521") && digits.length === 13) {
    return "+52" + digits.slice(3);
  }
  return "+" + digits;
}

export async function addProduct(db: D1Database, name: string, details: string | null = null): Promise<Product> {
  const product: Product = {
    id: crypto.randomUUID(),
    name: name.trim().toLowerCase(),
    details,
    created_at: Date.now(),
  };
  const existing = await db.prepare("SELECT id FROM products WHERE name = ?").bind(product.name).first();
  if (existing) throw new Error(`Product already exists: ${product.name}`);
  await db
    .prepare("INSERT INTO products (id, name, details, created_at) VALUES (?, ?, ?, ?)")
    .bind(product.id, product.name, product.details, product.created_at)
    .run();
  return product;
}

export async function listProducts(db: D1Database): Promise<Product[]> {
  const { results } = await db.prepare("SELECT * FROM products ORDER BY name").all<Product>();
  return results;
}

export async function findProduct(db: D1Database, id: string): Promise<Product | null> {
  return db.prepare("SELECT * FROM products WHERE id = ?").bind(id).first<Product>();
}

export async function addWaiter(db: D1Database, phone: string): Promise<void> {
  const result = await db
    .prepare("INSERT INTO waiters (phone, created_at) VALUES (?, ?) ON CONFLICT DO NOTHING")
    .bind(phone, Date.now())
    .run();
  if (result.meta.changes === 0) throw new Error(`Waiter already registered: ${phone}`);
}

export async function removeWaiter(db: D1Database, phone: string): Promise<boolean> {
  const result = await db.prepare("DELETE FROM waiters WHERE phone = ?").bind(phone).run();
  return result.meta.changes > 0;
}

export async function isWaiter(db: D1Database, phone: string): Promise<boolean> {
  const row = await db.prepare("SELECT phone FROM waiters WHERE phone = ?").bind(phone).first();
  return row !== null;
}
