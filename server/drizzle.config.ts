import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "drizzle-kit";

const envFile = fileURLToPath(new URL("../.env", import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

const url = process.env.DATABASE_URL;
export default defineConfig({
  dialect: "postgresql",
  schema: ["./src/db/schema.ts", "./src/db/telemetry-schema.ts", "./src/db/alerts-schema.ts", "./src/db/operations-schema.ts"],
  out: "./drizzle",
  ...(url ? { dbCredentials: { url } } : {}),
});
