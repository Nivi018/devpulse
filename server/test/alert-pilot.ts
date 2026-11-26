import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AlertChange } from "@devpulse/domain/alerts";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { deliverNext, pruneTelemetry, slackDelivery } from "../src/alert-worker.js";
import { createAlerts, evaluateAlerts } from "../src/alerts.js";
import { createApp } from "../src/app.js";
import { createTelemetry } from "../src/telemetry.js";
import { createOperations } from "../src/operations.js";

const url = new URL(process.env.DATABASE_URL ?? "");
assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(url.hostname), "El piloto requiere PostgreSQL local.");
const database = `devpulse_test_${randomUUID().replaceAll("-", "")}`;
const admin = new pg.Client({ connectionString: url.href });
await admin.connect();
let databaseCreated = false;
let pool: pg.Pool | undefined;
try {
  await admin.query(`create database ${database}`);
  databaseCreated = true;
  url.pathname = `/${database}`;
  const db = pool = new pg.Pool({ connectionString: url.href });
  await migrate(drizzle(db), { migrationsFolder: "./drizzle" });
  const origin = "https://devpulse.example.test";
  const token = "b".repeat(64);
  const service = "pilot-checkout";
  const alerts = createAlerts(db, true);
  const operations = createOperations(db, { legacy: "c".repeat(64) });
  const telemetry = createTelemetry(db);
  const app = createApp({
    origin, telemetry, alerts, serviceTokens: { [service]: token },
    checkDatabase: async () => true, session: async () => ({
      id: "pilot", name: "Pilot", email: "pilot@example.test", role: "admin", enabled: true,
    }),
    authHandler: async () => new Response(null, { status: 404 }),
    operations,
  });
  const rule = { service, metric: "error_rate", threshold: 5, windowMinutes: 5, minimumRequests: 3, enabled: true };
  const rulesUrl = "/api/alerts/rules";
  const json = { "Content-Type": "application/json", Origin: origin };
  const actor = "pilot@example.test";
  const reader = await operations.createAccount(actor, {
    role: "viewer", email: "reader@example.test", name: "Reader", password: "temporary-test-password",
  });
  assert.equal((await operations.account(reader.id))?.role, "viewer");
  assert.equal((await operations.editAccount(actor, reader.id, { role: "viewer", enabled: false }))?.enabled, false);
  assert.equal((await operations.overview()).accounts[0].enabled, false);
  const issued = await operations.manageToken(actor, service, "create");
  assert.ok(issued.token);
  assert.equal(await operations.verifyToken(service, issued.token), true);
  assert.equal(await operations.verifyToken(service, token), false);
  const rotated = await operations.manageToken(actor, service, "rotate");
  assert.ok(rotated.token);
  assert.equal(await operations.verifyToken(service, issued.token), false);
  assert.equal(await operations.verifyToken(service, rotated.token), true);
  await operations.manageToken(actor, "legacy", "revoke");
  assert.equal(await operations.verifyToken("legacy", "c".repeat(64)), false);
  assert.doesNotMatch(JSON.stringify(await operations.overview()), new RegExp(rotated.token));
  assert.equal((await app.request(rulesUrl, { method: "POST", headers: json, body: JSON.stringify(rule) })).status, 201);
  assert.equal((await app.request(rulesUrl, { method: "POST", headers: json, body: JSON.stringify(rule) })).status, 409);
  const p95 = await alerts.create({ ...rule, metric: "p95", threshold: 500 });
  assert.ok(p95);
  const base = Date.now() - 20 * 60_000;
  const time = (minutes: number) => new Date(base + minutes * 60_000);
  async function sendEvents(amount: number, minutes: number, statusCode: number, durationMs: number) {
    for (let i = 0; i < amount; i++) {
      const response = await app.request("/api/events", {
        method: "POST", headers: { ...json, Authorization: `Bearer ${rotated.token}` },
        body: JSON.stringify({ eventId: randomUUID(), occurredAt: time(minutes).toISOString(),
          service, method: "POST", endpoint: "/v1/payments", statusCode, durationMs }),
      });
      assert.equal(response.status, 201);
    }
  }
  await sendEvents(2, 1, 503, 900);
  assert.equal(await evaluateAlerts(db, true, time(2)), 0);
  await sendEvents(1, 2.5, 503, 900);
  const opened = await Promise.all([evaluateAlerts(db, true, time(3)), evaluateAlerts(db, true, time(3))]);
  assert.equal(opened[0] + opened[1], 2);
  const inbox = (await alerts.overview()).inbox;
  assert.equal(inbox.length, 2);
  const acknowledge = () => app.request(`/api/alerts/${inbox[0].id}/acknowledge`, {
    method: "POST", headers: json, body: "{}",
  });
  assert.equal((await acknowledge()).status, 200);
  assert.equal((await acknowledge()).status, 200);
  assert.equal((await operations.overview()).audit.filter((entry) => entry.action === "alert.acknowledge").length, 1);
  assert.equal((await alerts.overview()).inbox.find(({ id }) => id === inbox[0].id)?.acknowledgedBy, actor);
  assert.equal(await evaluateAlerts(db, true, time(4)), 0);
  assert.equal(await evaluateAlerts(db, true, time(9)), 0, "No recupera sin tráfico suficiente");
  const sent: string[] = [];
  let failOnce = true;
  const slack = slackDelivery("https://hooks.slack.com/services/T/B/mock", origin, async (_input, init) => {
    assert.equal(init?.redirect, "error");
    if (failOnce) {
      failOnce = false;
      return new Response("", { status: 429, headers: { "Retry-After": "30" } });
    }
    const payload = JSON.parse(String(init?.body)) as { text: string };
    sent.push(payload.text);
    return new Response("ok");
  });
  assert.ok(await deliverNext(db, slack));
  const pending = await db.query("select 1 from alert_change where delivery = 'pending' and available_at > now()");
  assert.equal(pending.rowCount, 1);
  await db.query("update alert_change set available_at = now() where delivery = 'pending'");
  await sendEvents(3, 10, 200, 100);
  assert.equal(await evaluateAlerts(db, true, time(11)), 2);
  // Workers concurrentes reclaman cada transición solo una vez.
  await Promise.all([deliverNext(db, slack), deliverNext(db, slack)]);
  while (await deliverNext(db, slack)) { /* drena la cola */ }
  assert.equal(sent.length, 4);
  assert.equal(sent.filter((message) => message.includes("Alerta abierta")).length, 2);
  assert.equal(sent.filter((message) => message.includes("Alerta recuperada")).length, 2);
  assert.ok(sent.every((message) => message.includes(`service=${service}&window=5m&at=`)));
  const overview = await alerts.overview();
  assert.ok(overview.rules.every(({ open }) => !open));
  assert.equal(overview.inbox.length, 0);
  assert.ok(overview.history.every(({ delivery }) => delivery === "sent"));
  const openedError = overview.history.find((change) => change.state === "opened" && change.metric === "error_rate") as AlertChange;
  const snapshot = await telemetry.report("5m", service, undefined, new Date(openedError.occurredAt).toISOString());
  assert.equal(snapshot.summary.errorRate, openedError.value);
  assert.equal(snapshot.summary.requests, openedError.requests);
  const edited = await app.request(`${rulesUrl}/${p95.id}`, {
    method: "PUT", headers: json, body: JSON.stringify({ ...rule, metric: "p95", enabled: false }),
  });
  assert.equal(edited.status, 200);
  const exported = await app.request(`/api/reports/export.csv?${new URLSearchParams({
    service, window: "5m", at: new Date(openedError.occurredAt).toISOString(),
  })}`);
  assert.equal(exported.status, 200);
  const csv = await exported.text();
  assert.match(csv, /actual 5m/);
  assert.match(csv, /anterior 5m/);
  assert.match(csv, /error_reciente/);
  assert.match(csv, /pilot-checkout/);
  await operations.manageToken(actor, service, "revoke");
  assert.equal(await operations.verifyToken(service, rotated.token), false);
  const rejected = await app.request("/api/events", {
    method: "POST", headers: { ...json, Authorization: `Bearer ${rotated.token}` },
    body: JSON.stringify({ eventId: randomUUID(), occurredAt: time(11).toISOString(),
      service, method: "POST", endpoint: "/v1/payments", statusCode: 200, durationMs: 20 }),
  });
  assert.equal(rejected.status, 401);
  await db.query("insert into telemetry_event values ($1, now() - interval '91 days', $2, 'GET', '/', 200, 1)",
    [randomUUID(), service]);
  assert.equal(await pruneTelemetry(db, 90), 1);
  assert.equal(await pruneTelemetry(db, 90), 0);
  console.log("Piloto aislado: cuentas, tokens, auditoría, reconocimiento, CSV, apertura, recuperación, reintentos y retención.");
} finally {
  await pool?.end();
  try {
    if (databaseCreated) await admin.query(`drop database ${database}`);
  } finally {
    await admin.end();
  }
}
