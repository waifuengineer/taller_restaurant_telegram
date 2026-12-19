export type Product = {
  id: string;
  name: string;
  details: string | null;
  price_cents: number | null; // null = todavía sin precio
  created_at: number;
};

/** Recibe centavos: 1800 -> "$18", 1850 -> "$18.50", 124000 -> "$1,240". */
export function formatPrice(cents: number): string {
  const decimals = cents % 100 === 0 ? 0 : 2;
  const pesos = new Intl.NumberFormat("es-MX", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  return `$${pesos.format(cents / 100)}`;
}

/** Pesos (como los dice el modelo) a centavos. */
export function toCents(pesos: number): number {
  return Math.round(pesos * 100);
}

export async function addProduct(
  db: D1Database,
  name: string,
  details: string | null = null,
  priceCents: number | null = null,
): Promise<Product> {
  const product: Product = {
    id: crypto.randomUUID(),
    name: name.trim().toLowerCase(),
    details,
    price_cents: priceCents,
    created_at: Date.now(),
  };
  const existing = await db.prepare("SELECT id FROM products WHERE name = ?").bind(product.name).first();
  if (existing) throw new Error(`Product already exists: ${product.name}`);
  await db
    .prepare("INSERT INTO products (id, name, details, price_cents, created_at) VALUES (?, ?, ?, ?, ?)")
    .bind(product.id, product.name, product.details, product.price_cents, product.created_at)
    .run();
  return product;
}

/** Cambia el precio de un producto. Lo que ya se pidió conserva su precio. */
export async function setPrice(db: D1Database, productId: string, priceCents: number): Promise<void> {
  await db.prepare("UPDATE products SET price_cents = ? WHERE id = ?").bind(priceCents, productId).run();
}

export async function listProducts(db: D1Database): Promise<Product[]> {
  const { results } = await db.prepare("SELECT * FROM products ORDER BY name").all<Product>();
  return results;
}

export async function findProduct(db: D1Database, id: string): Promise<Product | null> {
  return db.prepare("SELECT * FROM products WHERE id = ?").bind(id).first<Product>();
}
