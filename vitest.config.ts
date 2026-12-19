import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig(async () => {
  const migrations = await readD1Migrations("./migrations");
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: "./wrangler.toml" },
        miniflare: {
          bindings: {
            TEST_MIGRATIONS: migrations,
            ADMIN_PHONE: "+528100000000",
            DEEPSEEK_API_KEY: "no-se-usa-en-pruebas",
            TELEGRAM_WEBHOOK_SECRET: "secreto-telegram",
            CODE_SECRET: "secreto-codigo",
            DEV_CHAT: "1",
          },
        },
      }),
    ],
    test: {
      setupFiles: ["./test/setup.ts"],
    },
  };
});
