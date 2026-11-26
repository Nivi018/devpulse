import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { createApp } from "./app.js";
import { createAuth } from "./auth.js";
import { readEnv } from "./env.js";
import { createTelemetry } from "./telemetry.js";
import { createAlerts } from "./alerts.js";
import { slackDelivery, startAlertWorker } from "./alert-worker.js";
import { createOperations } from "./operations.js";

const env = readEnv(process.env);
const pool = new pg.Pool({
  connectionString: env.DATABASE_URL,
  connectionTimeoutMillis: 2000,
  query_timeout: 2000,
});
pool.on("error", () => console.error("Conexión inactiva de PostgreSQL interrumpida"));
const operations = createOperations(pool, env.INGEST_SERVICE_TOKENS);
const auth = createAuth(drizzle(pool), env, false, async (id) => Boolean((await operations.account(id))?.enabled));
const app = createApp({
  async checkDatabase() {
    try {
      await pool.query("select 1 from local_access limit 1");
      return true;
    } catch {
      return false;
    }
  },
  async session(headers) {
    const session = await auth.api.getSession({ headers });
    return session ? operations.account(session.user.id) : undefined;
  },
  authHandler: (request) => auth.handler(request),
  telemetry: createTelemetry(pool),
  ingestToken: env.INGEST_TOKEN,
  serviceTokens: env.INGEST_SERVICE_TOKENS,
  origin: env.BETTER_AUTH_URL,
  alerts: createAlerts(pool, Boolean(env.SLACK_WEBHOOK_URL)),
  operations,
});

const clientRoot = fileURLToPath(new URL("../../client/dist/", import.meta.url));
if (existsSync(clientRoot)) {
  app.get("/", serveStatic({ root: clientRoot, path: "index.html" }));
  app.get("/assets/*", serveStatic({ root: clientRoot }));
}

const server = serve({ fetch: app.fetch, hostname: env.HOST, port: env.PORT }, ({ port }) => {
  console.log(`DevPulse API: puerto ${port}`);
});
const stopWorker = startAlertWorker(pool,
  env.SLACK_WEBHOOK_URL ? slackDelivery(env.SLACK_WEBHOOK_URL, env.BETTER_AUTH_URL) : undefined,
  env.TELEMETRY_RETENTION_DAYS);

function stop() {
  const workerStopped = stopWorker();
  server.close(() => { void workerStopped.then(() => pool.end()); });
}

process.once("SIGINT", stop);
process.once("SIGTERM", stop);
