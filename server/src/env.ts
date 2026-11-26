import { z } from "zod";
import { serviceName } from "./telemetry.js";

const token = z.string().regex(/^[a-f0-9]{64}$/);
const serviceTokens = z.string().transform((value, ctx): unknown => {
  try { return JSON.parse(value) as unknown; } catch {
    ctx.addIssue({ code: "custom", message: "Usa un objeto JSON con servicio y token" });
    return z.NEVER;
  }
}).pipe(z.record(serviceName, token).refine((tokens) => new Set(Object.values(tokens)).size === Object.keys(tokens).length,
  "Usa un token distinto para cada servicio"));

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  HOST: z.string().min(1).default("127.0.0.1"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  BETTER_AUTH_SECRET: z.string().min(32),
  INGEST_TOKEN: token.optional(),
  INGEST_SERVICE_TOKENS: serviceTokens.optional(),
  TELEMETRY_RETENTION_DAYS: z.coerce.number().int().min(60).max(3650).optional(),
  SLACK_WEBHOOK_URL: z.url().refine((value) => /^https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+$/.test(value),
    "Usa una URL de Incoming Webhooks de Slack").optional(),
  BETTER_AUTH_URL: z.url({ protocol: /^https?$/ })
    .refine((url) => new URL(url).origin === url, "Debe ser un origen sin ruta ni barra final"),
}).refine(
  (env) => env.NODE_ENV !== "production" || env.BETTER_AUTH_URL.startsWith("https://"),
  { path: ["BETTER_AUTH_URL"], message: "Producción requiere HTTPS" },
).refine(
  (env) => !env.INGEST_TOKEN || !Object.values(env.INGEST_SERVICE_TOKENS ?? {}).includes(env.INGEST_TOKEN),
  { path: ["INGEST_SERVICE_TOKENS"], message: "No reutilices el token global" },
);

export function readEnv(input: NodeJS.ProcessEnv) {
  const result = schema.safeParse(input);
  if (!result.success) {
    const details = result.error.issues
      .map(({ path, message }) => `${path.join(".")}: ${message}`)
      .join("; ");
    throw new Error(`Configuración inválida: ${details}`);
  }
  return result.data;
}

export type Env = ReturnType<typeof readEnv>;
