import { randomUUID } from "node:crypto";
import pg from "pg";
import { readEnv } from "../src/env.js";

const env = readEnv(process.env);
const local = new Set(["localhost", "127.0.0.1", "[::1]"]);
if (env.NODE_ENV === "production" || ![env.DATABASE_URL, env.BETTER_AUTH_URL].every((value) => local.has(new URL(value).hostname))) {
  throw new Error("La demostración de alertas solo se puede sembrar en local, fuera de producción.");
}
const pool = new pg.Pool({ connectionString: env.DATABASE_URL });
const client = await pool.connect();
const service = "checkout-alerts-demo";
try {
  await client.query("begin");
  const { rows } = await client.query<{ id: string }>(`
    insert into alert_rule (service, metric, threshold, window_minutes, minimum_requests, enabled)
    values ($1, 'error_rate', 5, 5, 3, true)
    on conflict (service, metric) do nothing returning id
  `, [service]);
  if (rows[0]) {
    await client.query(`
      insert into telemetry_event (id, occurred_at, service, method, endpoint, status_code, duration_ms)
      select gen_random_uuid(), date_trunc('minute', now()) - make_interval(mins => age) + n * interval '1 second',
             $1, 'POST', '/v1/checkout', status, duration
      from (values (14, 503, 850), (6, 200, 180)) bins(age, status, duration)
      cross join generate_series(1, 3) n
    `, [service]);
    await client.query(`
      insert into alert_change (id, rule_id, service, metric, threshold, window_minutes, value, requests, occurred_at, state, delivery)
      values ($1, $3, $4, 'error_rate', 5, 5, 100, 3, date_trunc('minute', now()) - interval '13 minutes', 'opened', 'not_configured'),
             ($2, $3, $4, 'error_rate', 5, 5, 0, 3, date_trunc('minute', now()) - interval '5 minutes', 'recovered', 'not_configured')
    `, [randomUUID(), randomUUID(), rows[0].id, service]);
  }
  await client.query("commit");
  console.log(rows[0] ? "Demostración local de alertas creada: una apertura y una recuperación sin enviar avisos." : "La demostración ya existe; no se modificó.");
} catch (error) {
  await client.query("rollback");
  throw error;
} finally {
  client.release();
  await pool.end();
}
