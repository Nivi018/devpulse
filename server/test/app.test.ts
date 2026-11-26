import assert from "node:assert/strict";
import { test } from "node:test";
import { hc } from "hono/client";
import { createApp } from "../src/app.js";
import type { AppType } from "../src/app.js";
import { readEnv } from "../src/env.js";

function appWith(databaseReady = true, signedIn = false, role: "admin" | "viewer" = "admin") {
  return createApp({
    checkDatabase: async () => databaseReady,
    session: async () => signedIn ? { id: "local", email: "user@example.test", name: "User", role, enabled: true } : undefined,
    authHandler: async (request) => new Response(request.method),
    ingestToken: "a".repeat(64),
    origin: "http://localhost:5178",
    serviceTokens: { scoped: "c".repeat(64) },
    alerts: {
      async overview() { return { slackConfigured: false, rules: [], history: [], inbox: [] }; },
      async create(rule) { return { ...rule, open: false, id: "f8e63aa9-40e5-40f9-90b0-fe3f1484c0e5" }; },
      async update(id, rule) { return { ...rule, open: false, id }; },
      async acknowledge() { return true; },
    },
    operations: {
      async overview() { return { accounts: [], tokens: [], audit: [] }; },
      async createAccount() { throw new Error("not used"); },
      async editAccount() { return undefined; },
      async manageToken() { throw new Error("not used"); },
      async verifyToken() { return undefined; },
    },
    telemetry: {
      async record() { return true; },
      async report() {
        return {
          services: [], summary: { requests: 0, errors: 0, errorRate: 0, p95Ms: null },
          comparison: {
            previous: { requests: 0, errors: 0, errorRate: 0, p95Ms: null },
            previousStart: "", currentStart: "", currentEnd: "",
            minimumRequests: 20, comparableEndpoints: 0, regressions: { errors: [], latency: [] },
          },
          trend: [], endpoints: [], recentErrors: [],
        };
      },
    },
  });
}

test("la API sigue viva si la base no responde", async () => {
  const response = await appWith(false).request("/api/health");
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: "ok" });
});

test("el cliente RPC distingue disponibilidad y respuesta 503", async () => {
  for (const ready of [true, false]) {
    const app = appWith(ready);
    const client = hc<AppType>("http://localhost", { fetch: app.request.bind(app) });
    const response = await client.api.ready.$get();
    assert.equal(response.status, ready ? 200 : 503);
    assert.deepEqual(await response.json(), { status: ready ? "ready" : "unavailable" });
  }
});

test("la ruta privada rechaza solicitudes sin sesión", async () => {
  const response = await appWith().request("/api/private/session-check");
  assert.equal(response.status, 401);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
});

test("la ruta privada acepta solicitudes con sesión", async () => {
  const response = await appWith(true, true).request("/api/private/session-check");
  assert.equal(response.status, 200);
  assert.equal((await response.json()).account.role, "admin");
});

test("las solicitudes de autenticación llegan al handler", async () => {
  const app = appWith();
  const get = await app.request("/api/auth/get-session");
  const post = await app.request("/api/auth/sign-in/email", { method: "POST" });
  assert.equal(await get.text(), "GET");
  assert.equal(await post.text(), "POST");
});

test("producción rechaza un origen HTTP para autenticación", () => {
  assert.throws(() => readEnv({
    NODE_ENV: "production",
    DATABASE_URL: "postgresql://localhost:5432/test",
    BETTER_AUTH_SECRET: "x".repeat(32),
    BETTER_AUTH_URL: "http://localhost:5178",
  }), /Producción requiere HTTPS/);
});

test("el reporte exige sesión y valida filtros", async () => {
  assert.equal((await appWith().request("/api/reports")).status, 401);
  assert.equal((await appWith(true, true).request("/api/reports?window=100d")).status, 400);
  assert.equal((await appWith(true, true).request("/api/reports?service=gateway&window=7d")).status, 200);
  assert.equal((await appWith(true, true).request("/api/reports?service=gateway&endpoint=%2Fv1")).status, 400);
  assert.equal((await appWith(true, true).request("/api/reports?method=GET&endpoint=%2Fv1")).status, 400);
  assert.equal((await appWith(true, true).request("/api/reports?service=gateway&method=GET&endpoint=%2Fv1")).status, 200);
});

test("la ingesta exige token, valida el evento y rechaza campos extra", async () => {
  const app = appWith();
  const event = {
    eventId: "f8e63aa9-40e5-40f9-90b0-fe3f1484c0e5", occurredAt: new Date().toISOString(),
    service: "gateway", method: "GET", endpoint: "/v1/accounts/:id", statusCode: 503, durationMs: 800,
  };
  const submit = (body: object, token = "") => app.request("/api/events", {
    method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  assert.equal((await submit(event)).status, 401);
  assert.equal((await submit(event, "b".repeat(64))).status, 401);
  assert.equal((await submit({ ...event, headers: {} }, "a".repeat(64))).status, 400);
  assert.equal((await submit({ ...event, endpoint: "/v1/accounts?token=x" }, "a".repeat(64))).status, 400);
  assert.equal((await submit(event, "a".repeat(64))).status, 201);
  assert.equal((await submit({ ...event, service: "scoped" }, "a".repeat(64))).status, 401);
  assert.equal((await submit(event, "c".repeat(64))).status, 401);
  assert.equal((await submit({ ...event, service: "scoped" }, "c".repeat(64))).status, 201);
});

test("las reglas requieren sesión, origen propio y valores válidos", async () => {
  const rule = { service: "scoped", metric: "error_rate", threshold: 5, windowMinutes: 15, minimumRequests: 100, enabled: true };
  const app = appWith(true, true);
  const send = (origin: string, body: object) => app.request("/api/alerts/rules", {
    method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  assert.equal((await appWith().request("/api/alerts")).status, 401);
  assert.equal((await send("https://example.test", rule)).status, 403);
  assert.equal((await send("http://localhost:5178", { ...rule, threshold: 101 })).status, 400);
  assert.equal((await send("http://localhost:5178", rule)).status, 201);
  assert.equal((await app.request("/api/alerts")).headers.get("Cache-Control"), "no-store");
});

test("un lector exporta reportes pero no administra cuentas ni reconoce alertas", async () => {
  const app = appWith(true, true, "viewer");
  assert.equal((await app.request("/api/operations")).status, 403);
  assert.equal((await app.request("/api/alerts/f8e63aa9-40e5-40f9-90b0-fe3f1484c0e5/acknowledge", {
    method: "POST", headers: { Origin: "http://localhost:5178", "Content-Type": "application/json" }, body: "{}",
  })).status, 403);
  const csv = await app.request("/api/reports/export.csv?window=7d");
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get("Content-Disposition") ?? "", /devpulse-7d\.csv/);
  assert.match(await csv.text(), /anterior 7d/);
});
