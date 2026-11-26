import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";

const { BETTER_AUTH_URL: origin, DATABASE_URL, INGEST_TOKEN, DEVPULSE_ACCOUNT_EMAIL: email,
  DEVPULSE_ACCOUNT_PASSWORD: password } = process.env;
const local = new Set(["localhost", "127.0.0.1", "[::1]"]);
assert.ok(origin && DATABASE_URL && INGEST_TOKEN && email && password, "Faltan .env o .env.demo.");
assert.ok(process.env.NODE_ENV !== "production" && [origin, DATABASE_URL].every((url) => local.has(new URL(url).hostname)));

const eventId = randomUUID();
const service = `integration-${eventId.slice(0, 8)}`;
const comparisonServices = ["24h", "7d", "30d"].map((window) => `${service}-${window}`);
const post = (path, body, headers) => fetch(origin + path, {
  method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json", Origin: origin, ...headers },
});
const pool = new pg.Pool({ connectionString: DATABASE_URL });
const event = { eventId, occurredAt: new Date().toISOString(), service,
  method: "GET", endpoint: "/v1/test", statusCode: 503, durationMs: 711 };
let cookie;
try {
  assert.equal((await fetch(`${origin}/api/ready`)).status, 200);
  assert.equal((await fetch(`${origin}/api/reports`)).status, 401);
  assert.equal((await post("/api/events", event)).status, 401);
  const headers = { Authorization: `Bearer ${INGEST_TOKEN}` };
  const inserted = await post("/api/events", event, headers);
  assert.equal(inserted.status, 201);
  const duplicate = await post("/api/events", event, headers);
  assert.equal(duplicate.status, 200);
  assert.deepEqual(await duplicate.json(), { status: "duplicate" });
  const signIn = await post("/api/auth/sign-in/email", { email, password });
  assert.equal(signIn.status, 200);
  cookie = signIn.headers.getSetCookie().map((entry) => entry.split(";")[0]).join("; ");
  assert.ok(cookie);
  for (const window of ["24h", "7d", "30d"]) {
    const report = await fetch(`${origin}/api/reports?window=${window}&service=${service}`, { headers: { cookie } });
    assert.equal(report.status, 200);
    assert.equal(report.headers.get("cache-control"), "no-store");
    const data = await report.json();
    assert.deepEqual(data.summary, { requests: 1, errors: 1, errorRate: 100, p95Ms: 711 });
    assert.equal(data.endpoints[0].endpoint, event.endpoint);
    assert.equal(data.recentErrors[0].id, eventId);
    assert.equal(data.trend.reduce((requests, bin) => requests + bin.requests, 0), 1);
  }
  for (const [method, endpoint, expected] of [
    ["GET", event.endpoint, 1],
    ["POST", event.endpoint, 0],
    ["GET", "/v1/not-this-endpoint", 0],
  ]) {
    const query = new URLSearchParams({ window: "24h", service, method, endpoint });
    const report = await fetch(`${origin}/api/reports?${query}`, { headers: { cookie } });
    assert.equal(report.status, 200);
    const data = await report.json();
    assert.equal(data.summary.requests, expected);
    assert.equal(data.endpoints.length, expected);
    assert.equal(data.recentErrors.length, expected);
    assert.equal(data.trend.reduce((requests, bin) => requests + bin.requests, 0), expected);
    assert.equal(data.comparison.previous.requests, 0);
    assert.equal(data.comparison.comparableEndpoints, 0);
  }
  for (const [i, [window, hours, baselineHours]] of [
    ["24h", 24, 36], ["7d", 168, 240], ["30d", 720, 1080],
  ].entries()) {
    const fixtureService = comparisonServices[i];
    await pool.query(`
      with fixtures as (
        select '/v1/rank-' || rank as endpoint, 25 as count, rank as failures,
               300 - rank * 20 as duration, 1 as age
        from generate_series(1, 6) rank
        union all select '/v1/rank-' || rank, 25, 0, 100, $2::int from generate_series(1, 6) rank
        union all select '/v1/sparse', 19, 19, 1000, 1
        union all select '/v1/sparse', 20, 0, 50, $2::int
        union all select '/v1/new', 20, 20, 2000, 1
        union all select '/v1/retired', 20, 0, 50, $2::int
        union all select '/v1/improved', 20, 0, 50, 1
        union all select '/v1/improved', 20, 20, 100, $2::int
      )
      insert into telemetry_event (id, occurred_at, service, method, endpoint, status_code, duration_ms)
      select gen_random_uuid(), now() - make_interval(hours => age), $1, 'GET', endpoint,
             case when n <= failures then 503 else 200 end, duration
      from fixtures cross join lateral generate_series(1, count) n
    `, [fixtureService, baselineHours]);
    const report = await fetch(`${origin}/api/reports?window=${window}&service=${fixtureService}`, { headers: { cookie } });
    assert.equal(report.status, 200);
    const data = await report.json();
    const { comparison } = data;
    assert.equal(data.summary.requests, 209);
    assert.equal(comparison.previous.requests, 210);
    assert.equal(comparison.previous.errors, 20);
    assert.equal(comparison.comparableEndpoints, 7);
    assert.equal(comparison.minimumRequests, 20);
    assert.equal(Date.parse(comparison.currentStart) - Date.parse(comparison.previousStart), hours * 3_600_000);
    assert.equal(Date.parse(comparison.currentEnd) - Date.parse(comparison.currentStart), hours * 3_600_000);
    assert.deepEqual(comparison.regressions.errors.map(({ delta }) => delta), [24, 20, 16, 12, 8]);
    assert.deepEqual(comparison.regressions.latency.map(({ delta }) => delta), [180, 160, 140, 120, 100]);
    for (const item of [...comparison.regressions.errors, ...comparison.regressions.latency]) {
      assert.ok(item.endpoint.startsWith("/v1/rank-"));
      assert.equal(item.currentRequests, 25);
      assert.equal(item.previousRequests, 25);
      assert.equal(item.after - item.before, item.delta);
    }
    const sparse = new URLSearchParams({ window, service: fixtureService, method: "GET", endpoint: "/v1/sparse" });
    const filtered = await fetch(`${origin}/api/reports?${sparse}`, { headers: { cookie } });
    assert.equal(filtered.status, 200);
    const filteredReport = await filtered.json();
    assert.equal(filteredReport.summary.requests, 19);
    assert.equal(filteredReport.comparison.previous.requests, 20);
    assert.deepEqual(filteredReport.comparison.regressions, { errors: [], latency: [] });
  }
  assert.equal((await post("/api/auth/sign-out", {}, { cookie })).status, 200);
  assert.equal((await fetch(`${origin}/api/reports`, { headers: { cookie } })).status, 401);
  cookie = undefined;
  console.log("Integración verificada: sesión, ingesta, deduplicación, tres comparaciones, rankings y muestra insuficiente.");
} finally {
  if (cookie) await post("/api/auth/sign-out", {}, { cookie }).catch(() => undefined);
  await pool.query("delete from telemetry_event where id = $1 or service = any($2::text[])",
    [eventId, comparisonServices]).finally(() => pool.end());
}
