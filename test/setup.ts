import { applyD1Migrations, env as testEnv } from "cloudflare:test";
import { beforeEach } from "vitest";

const env = testEnv as unknown as { DB: D1Database; TEST_MIGRATIONS: any };

await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);

const TABLES = [
  "order_items",
  "tickets",
  "orders",
  "products",
  "waiters",
  "admins",
  "telegram_strangers",
  "waiter_context",
  "turns",
  "telegram_updates",
  "login_attempts",
];

beforeEach(async () => {
  await env.DB.batch(TABLES.map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
});
