import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import * as schema from "./db/schema.js";
import type { Env } from "./env.js";

export function createAuth(db: NodePgDatabase, env: Env, provisionOnly = false, canSignIn?: (id: string) => Promise<boolean>) {
  return betterAuth({
    appName: "DevPulse",
    baseURL: env.BETTER_AUTH_URL,
    secret: env.BETTER_AUTH_SECRET,
    database: drizzleAdapter(db, { provider: "pg", schema }),
    emailAndPassword: { enabled: true, disableSignUp: !provisionOnly },
    databaseHooks: canSignIn ? { session: { create: {
      before: async (session) => await canSignIn(session.userId) ? undefined : false,
    } } } : undefined,
    advanced: { useSecureCookies: env.NODE_ENV === "production" },
  });
}
