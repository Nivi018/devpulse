// Solo para generar el esquema con la CLI; no conecta a una base de datos.
import { randomBytes } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { createAuth } from "./src/auth.js";
import { readEnv } from "./src/env.js";

const env = readEnv({
  DATABASE_URL: "postgresql://127.0.0.1/devpulse",
  BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
  BETTER_AUTH_URL: "http://localhost:5178",
});

export const auth = createAuth(drizzle(new pg.Pool({ connectionString: env.DATABASE_URL })), env);
