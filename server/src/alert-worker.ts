import type { AlertChange } from "@devpulse/domain/alerts";
import type { Pool } from "pg";
import { evaluateAlerts } from "./alerts.js";

const maxAttempts = 8;
type Delivery = (change: AlertChange) => Promise<void>;

export function slackDelivery(webhook: string, origin: string, request = fetch): Delivery {
  const local = new Set(["localhost", "127.0.0.1", "[::1]"]);
  return async (change) => {
    const url = new URL(origin);
    url.searchParams.set("service", change.service);
    url.searchParams.set("window", `${change.windowMinutes}m`);
    url.searchParams.set("at", new Date(change.occurredAt).toISOString());
    const errors = change.metric === "error_rate";
    const text = [
      `*DevPulse · ${change.state === "opened" ? "Alerta abierta" : "Alerta recuperada"}*`,
      `Servicio: *${change.service}* · ${errors ? "Errores 5xx" : "Latencia p95"}: *${Number(change.value.toFixed(2))} ${errors ? "%" : "ms"}* (umbral: ${change.threshold}).`,
      `${change.requests} solicitudes en ${change.windowMinutes} min · ${new Date(change.occurredAt).toISOString()}.`,
      local.has(url.hostname) ? `Diagnóstico (solo en el equipo que ejecuta DevPulse): ${url.href}` : `<${url.href}|Ver diagnóstico>`,
    ].join("\n");
    const response = await request(webhook, {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(5000),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, unfurl_links: false, unfurl_media: false }),
    });
    if (response.status === 429) {
      const seconds = Math.max(1, Math.min(3600, Number(response.headers.get("Retry-After")) || 60));
      throw new RetryAfter(seconds);
    }
    if (!response.ok || (await response.text()).trim() !== "ok") throw new Error("Slack rechazó el aviso");
  };
}

class RetryAfter extends Error {
  constructor(readonly seconds: number) { super("Límite temporal de Slack"); }
}

export async function deliverNext(pool: Pool, send: Delivery) {
  await pool.query(`
    update alert_change set delivery = 'failed', claimed_until = null
    where delivery = 'pending' and attempts >= $1 and claimed_until <= now()
  `, [maxAttempts]);
  const { rows } = await pool.query<AlertChange & { attempts: number }>(`
    with candidate as (
      select c.id from alert_change c
      where c.delivery = 'pending' and c.available_at <= now()
        and (c.claimed_until is null or c.claimed_until <= now()) and c.attempts < $1
        and not exists (
          select 1 from alert_change earlier
          where earlier.rule_id = c.rule_id and earlier.delivery = 'pending' and earlier.occurred_at < c.occurred_at
        )
      order by c.occurred_at, c.id for update of c skip locked limit 1
    )
    update alert_change c set attempts = attempts + 1, claimed_until = now() + interval '2 minutes'
      from candidate where c.id = candidate.id
    returning c.id, c.service, c.metric, c.threshold, c.window_minutes as "windowMinutes",
      c.value, c.requests, c.occurred_at as "occurredAt", c.state, c.delivery, c.attempts,
      c.acknowledged_at as "acknowledgedAt", c.acknowledged_by as "acknowledgedBy"
  `, [maxAttempts]);
  const change = rows[0];
  if (!change) return false;
  try {
    await send(change);
  } catch (error) {
    const delay = error instanceof RetryAfter ? error.seconds : Math.min(900, 10 * 2 ** (change.attempts - 1));
    await pool.query(`
      update alert_change set delivery = $3, claimed_until = null, available_at = now() + make_interval(secs => $4)
      where id = $1 and attempts = $2
    `, [change.id, change.attempts, change.attempts >= maxAttempts ? "failed" : "pending", delay]);
    return true;
  }
  await pool.query("update alert_change set delivery = 'sent', claimed_until = null where id = $1 and attempts = $2",
    [change.id, change.attempts]);
  return true;
}

export async function pruneTelemetry(pool: Pool, days: number) {
  const result = await pool.query(`
    with expired as (
      select id from telemetry_event where occurred_at < now() - make_interval(hours => $1)
      order by occurred_at limit 10000 for update skip locked
    )
    delete from telemetry_event using expired where telemetry_event.id = expired.id
  `, [days * 24]);
  return result.rowCount ?? 0;
}

export function startAlertWorker(pool: Pool, send?: Delivery, retentionDays?: number) {
  let active = Promise.resolve();
  let stopped = false;
  let running = false;
  let lastEvaluation = -1;
  let lastRetention = -1;
  function tick() {
    if (stopped || running) return;
    running = true;
    active = (async () => {
      const now = new Date();
      const minute = Math.floor(now.getTime() / 60_000);
      if (minute !== lastEvaluation) {
        await evaluateAlerts(pool, Boolean(send), new Date(minute * 60_000)).catch(() => console.error("No se pudieron evaluar las alertas."));
        lastEvaluation = minute;
      }
      if (retentionDays && minute !== lastRetention) {
        await pruneTelemetry(pool, retentionDays).catch(() => console.error("No se pudo aplicar la retención."));
        lastRetention = minute;
      }
      if (send) {
        for (let i = 0; i < 5 && !stopped; i++) {
          if (!(await deliverNext(pool, send))) break;
        }
      }
    })().catch(() => console.error("No se pudo procesar la cola de avisos.")).finally(() => { running = false; });
  }
  const timer = setInterval(tick, 10_000);
  timer.unref();
  tick();
  return async () => { stopped = true; clearInterval(timer); await active; };
}
