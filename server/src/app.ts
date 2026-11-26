import type { Health, Readiness } from "@devpulse/domain";
import type { LocalAccount } from "@devpulse/domain/operations";
import { timingSafeEqual } from "node:crypto";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { createMiddleware } from "hono/factory";
import { z } from "zod";
import { ruleInput } from "./alerts.js";
import type { Alerts } from "./alerts.js";
import { eventSchema, reportQuery, serviceName } from "./telemetry.js";
import type { Telemetry } from "./telemetry.js";
import { accessInput, accountInput, Conflict } from "./operations.js";
import type { Operations } from "./operations.js";
import { reportCsv } from "./report-csv.js";

type Services = {
  checkDatabase: () => Promise<boolean>;
  session: (headers: Headers) => Promise<LocalAccount | undefined>;
  authHandler: (request: Request) => Promise<Response>;
  telemetry: Telemetry;
  ingestToken?: string;
  serviceTokens?: Record<string, string>;
  alerts: Alerts;
  origin: string;
  operations: Pick<Operations, "overview" | "createAccount" | "editAccount" | "manageToken" | "verifyToken">;
};

function tokenMatches(received: string, expected?: string) {
  return expected !== undefined && timingSafeEqual(Buffer.from(received), Buffer.from(expected));
}

export function createApp(services: Services) {
  type SessionEnv = { Variables: { account: LocalAccount } };
  const requireSession = createMiddleware<SessionEnv>(async (c, next) => {
    c.header("Cache-Control", "no-store");
    const account = await services.session(c.req.raw.headers);
    if (!account?.enabled) {
      return c.json({ error: "unauthorized" } as const, 401);
    }
    c.set("account", account);
    await next();
  });
  const requireAdmin = createMiddleware<SessionEnv>(async (c, next) => {
    if (c.get("account").role !== "admin") return c.json({ error: "forbidden" } as const, 403);
    await next();
  });
  const requireSameOrigin = createMiddleware(async (c, next) => {
    if (c.req.header("Origin") !== services.origin) return c.json({ error: "invalid_origin" } as const, 403);
    if (c.req.header("Content-Type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
      return c.json({ error: "expected_json" } as const, 415);
    }
    await next();
  });

  const limit = bodyLimit({ maxSize: 8192 });
  return new Hono<SessionEnv>()
    .onError((error, c) => {
      if (error instanceof Conflict) return c.json({ error: error.message }, 409);
      console.error("Error interno de DevPulse");
      return c.json({ error: "internal_error" } as const, 500);
    })
    .get("/api/health", (c) => c.json({ status: "ok" } satisfies Health, 200))
    .get("/api/ready", async (c) => {
      c.header("Cache-Control", "no-store");
      if (!(await services.checkDatabase())) {
        return c.json({ status: "unavailable" } satisfies Readiness, 503);
      }
      return c.json({ status: "ready" } satisfies Readiness, 200);
    })
    .on(["GET", "POST"], "/api/auth/*", (c) => services.authHandler(c.req.raw))
    .get("/api/operations", requireSession, requireAdmin, async (c) => c.json(await services.operations.overview(), 200))
    .post("/api/operations/accounts", requireSession, requireSameOrigin, requireAdmin, limit, async (c) => {
      const parsed = accountInput.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.json({ error: "invalid_account" } as const, 400);
      return c.json(await services.operations.createAccount(c.get("account").email, parsed.data), 201);
    })
    .put("/api/operations/accounts/:id", requireSession, requireSameOrigin, requireAdmin, limit, async (c) => {
      const parsed = accessInput.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.json({ error: "invalid_account" } as const, 400);
      const result = await services.operations.editAccount(c.get("account").email, c.req.param("id"), parsed.data);
      return result ? c.json(result, 200) : c.json({ error: "account_not_found" } as const, 404);
    })
    .post("/api/operations/tokens", requireSession, requireSameOrigin, requireAdmin, limit, async (c) => {
      const parsed = z.strictObject({ service: serviceName, action: z.enum(["create", "rotate", "revoke"]) })
        .safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.json({ error: "invalid_token_request" } as const, 400);
      return c.json(await services.operations.manageToken(c.get("account").email, parsed.data.service, parsed.data.action), 200);
    })
    .get("/api/alerts", requireSession, async (c) => c.json(await services.alerts.overview(), 200))
    .post("/api/alerts/:id/acknowledge", requireSession, requireSameOrigin, requireAdmin, limit, async (c) => {
      const id = z.uuid().safeParse(c.req.param("id"));
      if (!id.success) return c.json({ error: "invalid_alert" } as const, 400);
      return await services.alerts.acknowledge(id.data, c.get("account").email)
        ? c.json({ acknowledged: true } as const, 200) : c.json({ error: "alert_not_found" } as const, 404);
    })
    .post("/api/alerts/rules", requireSession, requireSameOrigin, requireAdmin, limit, async (c) => {
      const parsed = ruleInput.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.json({ error: "invalid_rule" } as const, 400);
      const rule = await services.alerts.create(parsed.data, c.get("account").email);
      return rule ? c.json(rule, 201) : c.json({ error: "rule_exists" } as const, 409);
    })
    .put("/api/alerts/rules/:id", requireSession, requireSameOrigin, requireAdmin, limit, async (c) => {
      const id = z.uuid().safeParse(c.req.param("id"));
      const parsed = ruleInput.safeParse(await c.req.json().catch(() => null));
      if (!id.success || !parsed.success) return c.json({ error: "invalid_rule" } as const, 400);
      const rule = await services.alerts.update(id.data, parsed.data, c.get("account").email);
      return rule ? c.json(rule, 200) : c.json({ error: "rule_not_found" } as const, 404);
    })
    .get("/api/reports", requireSession, async (c) => {
      const selection = reportQuery.safeParse(c.req.query());
      if (!selection.success) return c.json({ error: "invalid_filters" } as const, 400);
      const { window, service, method, endpoint, at } = selection.data;
      return c.json(await services.telemetry.report(window, service, method && endpoint ? { method, endpoint } : undefined, at), 200);
    })
    .get("/api/reports/export.csv", requireSession, async (c) => {
      const selection = reportQuery.safeParse(c.req.query());
      if (!selection.success) return c.json({ error: "invalid_filters" } as const, 400);
      const { window, service, method, endpoint, at } = selection.data;
      const report = await services.telemetry.report(window, service, method && endpoint ? { method, endpoint } : undefined, at);
      return c.body(reportCsv(report, selection.data), 200, {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="devpulse-${window}.csv"`,
        "X-Content-Type-Options": "nosniff",
      });
    })
    .post("/api/events", limit, async (c) => {
      const token = c.req.header("Authorization")?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
      if (!token) {
        return c.json({ error: "unauthorized" } as const, 401);
      }
      if (c.req.header("Content-Type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
        return c.json({ error: "expected_json" } as const, 415);
      }
      const body: unknown = await c.req.json().catch(() => undefined);
      const parsed = eventSchema.safeParse(body);
      if (!parsed.success) return c.json({ error: "invalid_event", fields: parsed.error.issues.map((issue) => issue.path.join(".")) }, 400);
      const tokens = services.serviceTokens ?? {};
      const scoped = Object.hasOwn(tokens, parsed.data.service) ? tokens[parsed.data.service] : undefined;
      const dedicated = await services.operations.verifyToken(parsed.data.service, token);
      if (!(dedicated ?? tokenMatches(token, scoped ?? services.ingestToken))) {
        return c.json({ error: "unauthorized" } as const, 401);
      }
      if (!(await services.telemetry.record(parsed.data))) return c.json({ status: "duplicate" } as const, 200);
      return c.json({ status: "accepted" } as const, 201);
    })
    .get("/api/private/session-check", requireSession, (c) =>
      c.json({ authenticated: true, account: c.get("account") } as const, 200),
    );
}

export type AppType = ReturnType<typeof createApp>;
