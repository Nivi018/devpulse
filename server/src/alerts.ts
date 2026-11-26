import type { AlertChange, AlertOverview, AlertRule, RuleInput } from "@devpulse/domain/alerts";
import type { Pool } from "pg";
import { z } from "zod";
import { serviceName } from "./telemetry.js";
import { audit, transact } from "./operations.js";

export const ruleInput = z.strictObject({
  service: serviceName,
  metric: z.enum(["error_rate", "p95"]),
  threshold: z.number().min(0).max(3_600_000),
  windowMinutes: z.union([z.literal(5), z.literal(15), z.literal(30), z.literal(60)]),
  minimumRequests: z.number().int().min(1).max(1_000_000),
  enabled: z.boolean(),
}).refine(({ metric, threshold }) => metric !== "error_rate" || threshold <= 100);
export type Alerts = {
  overview: () => Promise<AlertOverview>;
  create: (rule: RuleInput, actor?: string) => Promise<AlertRule | undefined>;
  update: (id: string, rule: RuleInput, actor?: string) => Promise<AlertRule | undefined>;
  acknowledge: (id: string, actor: string) => Promise<boolean>;
};

const ruleColumns = `id, service, metric, threshold, window_minutes as "windowMinutes",
  minimum_requests as "minimumRequests", enabled, open`;
const changeColumns = `c.id, c.service, c.metric, c.threshold, c.window_minutes as "windowMinutes",
  c.value, c.requests, c.occurred_at as "occurredAt", c.state, c.delivery,
  c.acknowledged_at as "acknowledgedAt", c.acknowledged_by as "acknowledgedBy"`;

export function createAlerts(pool: Pool, slackConfigured: boolean): Alerts {
  return {
    async overview() {
      const [rules, history, inbox] = await Promise.all([
        pool.query<AlertRule>(`select ${ruleColumns} from alert_rule order by service, metric`),
        pool.query<AlertChange>(`select ${changeColumns} from alert_change c order by c.occurred_at desc, c.id desc limit 100`),
        pool.query<AlertChange>(`
          select ${changeColumns} from alert_rule r
          cross join lateral (select * from alert_change where rule_id = r.id order by occurred_at desc, id desc limit 1) c
          where r.open and c.state = 'opened' order by c.occurred_at desc
        `),
      ]);
      return { slackConfigured, rules: rules.rows, history: history.rows, inbox: inbox.rows };
    },
    async create(rule, actor = "local-system") {
      return transact(pool, async (conn) => {
      const { rows } = await conn.query<AlertRule>(`
        insert into alert_rule (service, metric, threshold, window_minutes, minimum_requests, enabled)
        values ($1, $2, $3, $4, $5, $6) on conflict (service, metric) do nothing returning ${ruleColumns}
      `, [rule.service, rule.metric, rule.threshold, rule.windowMinutes, rule.minimumRequests, rule.enabled]);
      if (rows[0]) await audit(conn, actor, "rule.create", `${rule.service}/${rule.metric}`);
      return rows[0];
      });
    },
    async update(id, rule, actor = "local-system") {
      // Servicio y métrica son la identidad de la regla; el historial conserva su configuración original.
      return transact(pool, async (conn) => {
      const { rows } = await conn.query<AlertRule>(`
        update alert_rule set threshold = $4, window_minutes = $5, minimum_requests = $6, enabled = $7
        where id = $1 and service = $2 and metric = $3 returning ${ruleColumns}
      `, [id, rule.service, rule.metric, rule.threshold, rule.windowMinutes, rule.minimumRequests, rule.enabled]);
      if (rows[0]) await audit(conn, actor, "rule.update", `${rule.service}/${rule.metric}`);
      return rows[0];
      });
    },
    async acknowledge(id, actor) {
      return transact(pool, async (conn) => {
        const result = await conn.query(`update alert_change
          set acknowledged_at = now(), acknowledged_by = $2
          where id = $1 and state = 'opened' and acknowledged_at is null returning id`, [id, actor]);
        if (result.rowCount) {
          await audit(conn, actor, "alert.acknowledge", id);
          return true;
        }
        const existing = await conn.query("select 1 from alert_change where id = $1 and state = 'opened'", [id]);
        return Boolean(existing.rowCount);
      });
    },
  };
}

export async function evaluateAlerts(pool: Pool, slackConfigured: boolean, at = new Date()) {
  const conn = await pool.connect();
  try {
    await conn.query("begin");
    const lock = await conn.query<{ acquired: boolean }>("select pg_try_advisory_xact_lock(71211401) as acquired");
    if (!lock.rows[0].acquired) {
      await conn.query("rollback");
      return 0;
    }
    const changes = await conn.query(`
      with rules as materialized (
        select * from alert_rule
        where enabled and (last_evaluated is null or last_evaluated < $1::timestamptz)
        for update
      ), readings as (
        select r.*, s.requests, s.value
        from rules r cross join lateral (
          select count(*)::int as requests,
            case when r.metric = 'error_rate' then 100.0 * count(*) filter (where e.status_code >= 500) / nullif(count(*), 0)
                 else percentile_cont(.95) within group (order by e.duration_ms) end as value
          from telemetry_event e
          where e.service = r.service and e.occurred_at >= $1::timestamptz - make_interval(mins => r.window_minutes)
            and e.occurred_at < $1::timestamptz
        ) s
      ), decision as materialized (
        select *, case when requests >= minimum_requests and value is not null then value > threshold else open end as next_open
        from readings
      ), saved as (
        update alert_rule r set open = d.next_open, last_evaluated = $1::timestamptz
        from decision d where r.id = d.id returning r.id
      )
      insert into alert_change
        (rule_id, service, metric, threshold, window_minutes, value, requests, occurred_at, state, delivery)
      select d.id, d.service, d.metric, d.threshold, d.window_minutes, d.value, d.requests, $1,
        case when d.next_open then 'opened' else 'recovered' end,
        case when $2::boolean then 'pending' else 'not_configured' end
      from decision d join saved s using (id) where d.next_open <> d.open
    `, [at, slackConfigured]);
    await conn.query("commit");
    return changes.rowCount ?? 0;
  } catch (error) {
    await conn.query("rollback");
    throw error;
  } finally {
    conn.release();
  }
}
