// Quién puede usar el bot: la dueña y los meseros. Nadie se identifica por teléfono
// (Telegram no lo da): la dueña da de alta un mesero por nombre, el bot le da un código
// de invitación y el mesero se lo escribe al bot. Así su cuenta de Telegram queda ligada.

export const INVITE_TTL_MS = 72 * 60 * 60 * 1000;

export type Waiter = {
  id: string;
  name: string;
  telegram_id: number | null;
  invite_code: string | null;
  invite_expires_at: number | null;
  created_at: number;
};

export type Invite = { name: string; code: string; expiresAt: number };

/** Quién escribe: la dueña o un mesero. `id` es la llave con la que el cerebro guarda su contexto. */
export type Who = { role: "admin" | "mesero"; id: string; name: string };

/** "  juan   pérez " -> "juan pérez". */
export function cleanName(raw: string): string {
  return raw.trim().replace(/\s+/g, " ");
}

/** Con lo que se compara un nombre: "Ángel", "ángel" y "Angel" son el mismo mesero. */
export function nameKey(raw: string): string {
  return cleanName(raw).normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

/** 8 dígitos al azar. Se muestran como "4821 0937" para que se dicten fácil. */
function randomCode(): string {
  const [n] = crypto.getRandomValues(new Uint32Array(1));
  return String(n % 100_000_000).padStart(8, "0");
}

export function formatCode(code: string): string {
  return `${code.slice(0, 4)} ${code.slice(4)}`;
}

/**
 * El código de invitación que trae el mensaje, o null. Sirve aunque venga con más texto
 * ("mi código es 4821-0937", o el mensaje entero que le reenvió la dueña), siempre que traiga
 * uno solo.
 */
export function inviteCodeIn(text: string): string | null {
  const found = text.match(/(?<!\d)\d{4}[\s-]?\d{4}(?!\d)/g);
  return found?.length === 1 ? found[0].replace(/\D/g, "") : null;
}

/** Le pone a un mesero un código nuevo (el anterior deja de servir). Reintenta si el código ya existe. */
async function setInvite(db: D1Database, waiterId: string, now: number): Promise<{ code: string; expiresAt: number }> {
  const expiresAt = now + INVITE_TTL_MS;
  for (let attempt = 0; ; attempt++) {
    const code = randomCode();
    try {
      await db
        .prepare("UPDATE waiters SET invite_code = ?, invite_expires_at = ? WHERE id = ?")
        .bind(code, expiresAt, waiterId)
        .run();
      return { code, expiresAt };
    } catch (err) {
      if (!String(err).includes("UNIQUE") || attempt >= 4) throw err;
    }
  }
}

/** Da de alta un mesero y regresa su código. null si ya hay uno con ese nombre. */
export async function addWaiter(db: D1Database, rawName: string, now = Date.now()): Promise<Invite | null> {
  const name = cleanName(rawName);
  const id = crypto.randomUUID();
  const result = await db
    .prepare("INSERT INTO waiters (id, name, name_key, created_at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING")
    .bind(id, name, nameKey(name), now)
    .run();
  if (result.meta.changes === 0) return null;
  return { name, ...(await setInvite(db, id, now)) };
}

export async function findWaiter(db: D1Database, rawName: string): Promise<Waiter | null> {
  return db.prepare("SELECT * FROM waiters WHERE name_key = ?").bind(nameKey(rawName)).first<Waiter>();
}

/** Código nuevo para un mesero que ya existe (se le perdió, o cambió de teléfono). */
export async function newInvite(db: D1Database, rawName: string, now = Date.now()): Promise<Invite | null> {
  const waiter = await findWaiter(db, rawName);
  if (!waiter) return null;
  return { name: waiter.name, ...(await setInvite(db, waiter.id, now)) };
}

/** Da de baja por nombre. Regresa el nombre como estaba guardado, o null si no existe. */
export async function removeWaiter(db: D1Database, rawName: string): Promise<string | null> {
  const row = await db
    .prepare("DELETE FROM waiters WHERE name_key = ? RETURNING name")
    .bind(nameKey(rawName))
    .first<{ name: string }>();
  return row?.name ?? null;
}

export async function listWaiters(db: D1Database): Promise<Waiter[]> {
  const { results } = await db.prepare("SELECT * FROM waiters ORDER BY name").all<Waiter>();
  return results;
}

/**
 * El mesero escribió su código: si sirve y no ha vencido, liga su cuenta de Telegram y el
 * código ya no vuelve a servir. Regresa su nombre, o null. Es un solo UPDATE, así que dos
 * cuentas con el mismo código al mismo tiempo no pueden entrar las dos.
 */
export async function redeemInvite(db: D1Database, code: string, telegramId: number, now = Date.now()): Promise<string | null> {
  const row = await db
    .prepare(
      `UPDATE waiters SET telegram_id = ?, invite_code = NULL, invite_expires_at = NULL
       WHERE invite_code = ? AND invite_expires_at > ? RETURNING name`,
    )
    .bind(telegramId, code, now)
    .first<{ name: string }>();
  return row?.name ?? null;
}

/** La dueña entró con ADMIN_CODE: esta cuenta queda como la suya y la anterior deja de serlo. */
export async function setAdmin(db: D1Database, telegramId: number, now = Date.now()): Promise<void> {
  await db.batch([
    db.prepare("DELETE FROM admins"),
    db.prepare("INSERT INTO admins (telegram_id, created_at) VALUES (?, ?)").bind(telegramId, now),
  ]);
}

/** Quién es esta cuenta de Telegram, o null si no está dada de alta. */
export async function whoIs(db: D1Database, telegramId: number): Promise<Who | null> {
  const admin = await db.prepare("SELECT telegram_id FROM admins WHERE telegram_id = ?").bind(telegramId).first();
  if (admin) return { role: "admin", id: `admin-${telegramId}`, name: "dueña" };
  const waiter = await db
    .prepare("SELECT id, name FROM waiters WHERE telegram_id = ?")
    .bind(telegramId)
    .first<{ id: string; name: string }>();
  return waiter ? { role: "mesero", id: waiter.id, name: waiter.name } : null;
}

/** Anota que a esta cuenta ya se le pidió el código. true si es la primera vez. */
export async function firstContact(db: D1Database, telegramId: number, now = Date.now()): Promise<boolean> {
  const result = await db
    .prepare("INSERT INTO telegram_strangers (telegram_id, asked_at) VALUES (?, ?) ON CONFLICT DO NOTHING")
    .bind(telegramId, now)
    .run();
  return result.meta.changes > 0;
}

export async function forgetStranger(db: D1Database, telegramId: number): Promise<void> {
  await db.prepare("DELETE FROM telegram_strangers WHERE telegram_id = ?").bind(telegramId).run();
}
