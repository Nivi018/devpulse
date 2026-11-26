import { randomBytes } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { z } from "zod";
import { createAuth } from "../src/auth.js";
import { readEnv } from "../src/env.js";
import { bootstrapAdmin } from "../src/operations.js";

const env = readEnv(process.env);
const demo = process.argv.includes("--demo");
const admin = process.argv.includes("--admin");
const pool = new pg.Pool({ connectionString: env.DATABASE_URL, connectionTimeoutMillis: 2000 });

try {
  if (demo) {
    const loopback = new Set(["localhost", "127.0.0.1", "[::1]"]);
    if (env.NODE_ENV === "production" || !loopback.has(new URL(env.DATABASE_URL).hostname) ||
        !loopback.has(new URL(env.BETTER_AUTH_URL).hostname)) {
      throw new Error("La demostración solo se puede aprovisionar en local y fuera de producción.");
    }
    if (!existsSync("../.env.demo")) {
      writeFileSync("../.env.demo", [
        "DEVPULSE_ACCOUNT_EMAIL=demo@devpulse.local",
        `DEVPULSE_ACCOUNT_PASSWORD=${randomBytes(15).toString("base64url")}`,
        'DEVPULSE_ACCOUNT_NAME="Equipo demo"',
        "",
      ].join("\n"), { flag: "wx", mode: 0o600 });
    }
    process.loadEnvFile("../.env.demo");
  }

  const account = z.object({
    DEVPULSE_ACCOUNT_EMAIL: z.email(),
    DEVPULSE_ACCOUNT_PASSWORD: z.string().min(12).max(128),
    DEVPULSE_ACCOUNT_NAME: z.string().trim().min(1).max(100),
  }).safeParse(process.env);
  if (!account.success) throw new Error("Define un correo válido, un nombre y una contraseña de 12–128 caracteres.");
  const { DEVPULSE_ACCOUNT_EMAIL: email, DEVPULSE_ACCOUNT_PASSWORD: password, DEVPULSE_ACCOUNT_NAME: name } = account.data;
  const auth = createAuth(drizzle(pool), env, true);
  const exists = await pool.query('select 1 from "user" where email = $1', [email.toLowerCase()]);
  if (!exists.rowCount) {
    await auth.api.signUpEmail({ body: { name, email, password } });
  } else if (demo || admin) {
    await auth.api.signInEmail({ body: { email, password } });
  } else {
    throw new Error("Ya hay una cuenta para ese correo. No se cambió su contraseña.");
  }
  if (admin) {
    await bootstrapAdmin(pool, email.toLowerCase());
    console.log("Administrador local listo.");
  }

  if (demo) {
    const result = await pool.query(`
      with samples as (
        select h + (n * interval '1 minute') as time, n,
               service, method, endpoint, base,
               extract(hour from h)::integer as hour,
               extract(doy from h)::integer as day
        from generate_series(date_trunc('hour', now()) - interval '60 days',
                             date_trunc('hour', now()), interval '1 hour') h
        cross join (values
          ('gateway-demo', 'GET', '/v1/search', 106),
          ('gateway-demo', 'GET', '/v1/accounts/:id', 70),
          ('payments-demo', 'POST', '/v1/payments', 268),
          ('payments-demo', 'POST', '/v1/checkout', 182),
          ('payments-demo', 'GET', '/v1/invoices', 116),
          ('jobs-demo', 'POST', '/v1/jobs', 173),
          ('jobs-demo', 'POST', '/v1/exports', 142),
          ('jobs-demo', 'GET', '/v1/jobs/:id', 52)
        ) routes(service, method, endpoint, base)
        cross join lateral generate_series(1, case when extract(hour from h) between 7 and 21 then 17 else 6 end) n
      ), traffic as (
        select *, (n * 13 + hour * 17 + day * 7 + base) % 100 as jitter,
               (hour between 13 and 15 or hour = 21) and service = 'payments-demo' as spike,
               case when time >= now() - interval '24 hours' then 3
                    when time >= now() - interval '7 days' then 2
                    when time >= now() - interval '30 days' then 1 else 0 end as phase
        from samples where time <= now()
      )
      insert into telemetry_event (id, occurred_at, service, method, endpoint, status_code, duration_ms)
      select md5(concat('devpulse-demo:', extract(epoch from time), ':', service, ':', endpoint))::uuid,
             time, service, method, endpoint,
             case when jitter < case when endpoint = '/v1/checkout' then 3 + phase * 7
                                     when spike then 26 else 3 end
                  then case when jitter % 3 = 0 then 503 else 500 end
                  when jitter > 96 then 404 else 200 end,
             base + jitter * 2 + (case when spike then 285 else 0 end) +
               (case when endpoint = '/v1/exports' then phase * 130 else 0 end) +
               (case when jitter > 93 then 220 else 0 end)
      from traffic on conflict (id) do nothing
    `);
    console.log(`Demo lista: ${result.rowCount ?? 0} eventos nuevos. Credenciales en .env.demo.`);
  } else {
    console.log("Cuenta creada.");
  }
} finally {
  await pool.end();
}
