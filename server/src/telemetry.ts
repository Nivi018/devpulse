import type { Report, Window } from "@devpulse/domain/telemetry";
import type { Pool } from "pg";
import { z } from "zod";

export const serviceName = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,62}$/);
const method = z.enum(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);
const endpoint = z.string().max(200).regex(/^\/[A-Za-z0-9_./:{}-]*$/);
export const reportQuery = z.object({
  window: z.enum(["5m", "15m", "30m", "60m", "24h", "7d", "30d"]).default("24h"),
  service: serviceName.optional(),
  method: method.optional(),
  endpoint: endpoint.optional(),
  at: z.iso.datetime({ offset: true }).refine((value) => Date.parse(value) <= Date.now()).optional(),
}).refine(({ service, method, endpoint }) => {
  return (!method && !endpoint) || Boolean(service && method && endpoint);
});
export const eventSchema = z.strictObject({
  eventId: z.uuid(),
  occurredAt: z.iso.datetime({ offset: true }).refine((value) => {
    const time = Date.parse(value);
    const now = Date.now();
    return time >= now - 30 * 86_400_000 && time <= now + 5 * 60_000;
  }, "La fecha debe estar dentro de los últimos 30 días"),
  service: serviceName,
  method,
  endpoint,
  statusCode: z.number().int().min(100).max(599),
  durationMs: z.number().int().min(0).max(3_600_000),
});
export type Event = z.infer<typeof eventSchema>;
type ReportRoute = { method: string; endpoint: string };
const minimumRequests = 20;
export type Telemetry = {
  record: (event: Event) => Promise<boolean>;
  report: (window: Window, service?: string, route?: ReportRoute, at?: string) => Promise<Report>;
};

export function createTelemetry(pool: Pool): Telemetry {
  return {
    async record(event) {
      const result = await pool.query(`
        insert into telemetry_event
          (id, occurred_at, service, method, endpoint, status_code, duration_ms)
        values ($1, $2, $3, $4, $5, $6, $7) on conflict (id) do nothing
      `, [event.eventId, event.occurredAt, event.service, event.method,
        event.endpoint, event.statusCode, event.durationMs]);
      return result.rowCount === 1;
    },
    async report(window, service, route, at) {
      const minutes = { "5m": 5, "15m": 15, "30m": 30, "60m": 60, "24h": 1440, "7d": 10080, "30d": 43200 }[window];
      const step = minutes <= 15 ? "1 minute" : minutes <= 60 ? "5 minutes" : window === "24h" ? "1 hour" : "24 hours";
      const result = await pool.query<{ report: Report }>(`
        with bounds as (
          select finish, finish - make_interval(mins => $1) as start,
                 finish - make_interval(mins => $1 * 2) as previous_start,
                 $2::interval as step, timestamptz '2000-01-01 00:00:00+00' as origin
          from (select coalesce($4::timestamptz, now()) as finish) anchor
        ), scoped as materialized (
          select e.*, e.occurred_at >= b.start as is_current
          from telemetry_event e cross join bounds b
          where e.occurred_at >= b.previous_start and e.occurred_at < b.finish
          ${service ? "and e.service = $5" : ""}
          ${service && route ? "and e.method = $6 and e.endpoint = $7" : ""}
        ), counts as (
          select period.is_current, count(s.id) as requests, count(*) filter (where s.status_code >= 500) as errors,
                 coalesce(round(100.0 * count(*) filter (where s.status_code >= 500) / nullif(count(s.id), 0), 2), 0) as rate,
                 round(percentile_cont(.95) within group (order by s.duration_ms)) as p95
          from (values (true), (false)) period(is_current) left join scoped s using (is_current)
          group by period.is_current
        ), filtered as materialized (
          select * from scoped where is_current
        ), bins as (
          select date_bin(b.step, f.occurred_at, b.origin) as time,
                 count(*) as requests,
                 round(100.0 * count(*) filter (where f.status_code >= 500) / count(*), 2) as rate,
                 round(percentile_cont(.95) within group (order by f.duration_ms)) as p95
          from filtered f cross join bounds b group by 1
        ), series as (
          select generate_series(date_bin(step, start, origin), date_bin(step, finish, origin), step) as time
          from bounds
        ), endpoint_stats as materialized (
          select service, method, endpoint, is_current, count(*) as requests,
                 round(percentile_cont(.95) within group (order by duration_ms)) as p95,
                 round(100.0 * count(*) filter (where status_code >= 500) / count(*), 2) as rate
          from scoped group by service, method, endpoint, is_current
        ), endpoints as (
          select * from endpoint_stats where is_current
          order by p95 desc, requests desc, service, method, endpoint limit 10
        ), comparable as materialized (
          select c.service, c.method, c.endpoint, c.requests as current_requests, p.requests as previous_requests,
                 c.rate as current_rate, p.rate as previous_rate, c.rate - p.rate as rate_delta,
                 c.p95 as current_p95, p.p95 as previous_p95, c.p95 - p.p95 as p95_delta
          from endpoint_stats c join endpoint_stats p using (service, method, endpoint)
          where c.is_current and not p.is_current and c.requests >= $3 and p.requests >= $3
        ), ranked as (
          select c.*, d.metric, d.before, d.after, d.delta,
                 row_number() over (partition by d.metric
                   order by d.delta desc, c.current_requests desc, c.service, c.method, c.endpoint) as rank
          from comparable c cross join lateral (values
            ('errors', c.previous_rate, c.current_rate, c.rate_delta),
            ('latency', c.previous_p95, c.current_p95, c.p95_delta)
          ) d(metric, before, after, delta)
          where d.delta > 0
        ), regressions as (
          select metric, json_agg(json_build_object(
            'service', service, 'method', method, 'endpoint', endpoint,
            'currentRequests', current_requests, 'previousRequests', previous_requests,
            'before', before, 'after', after, 'delta', delta
          ) order by rank) as items
          from ranked where rank <= 5 group by metric
        ), recent as (
          select * from filtered where status_code >= 500 order by occurred_at desc, id limit 10
        )
        select json_build_object(
          'services', (select coalesce(json_agg(service order by service), '[]'::json)
            from (select distinct e.service from telemetry_event e, bounds b
                  where e.occurred_at >= b.previous_start and e.occurred_at < b.finish) services),
          'summary', json_build_object('requests', c.requests, 'errors', c.errors, 'errorRate', c.rate, 'p95Ms', c.p95),
          'comparison', json_build_object(
            'previous', json_build_object('requests', p.requests, 'errors', p.errors, 'errorRate', p.rate, 'p95Ms', p.p95),
            'previousStart', b.previous_start, 'currentStart', b.start, 'currentEnd', b.finish,
            'minimumRequests', $3::integer, 'comparableEndpoints', (select count(*) from comparable),
            'regressions', json_build_object(
              'errors', coalesce((select items from regressions where metric = 'errors'), '[]'::json),
              'latency', coalesce((select items from regressions where metric = 'latency'), '[]'::json)
            )
          ),
          'trend', (select json_agg(json_build_object('time', s.time,
            'requests', coalesce(b.requests, 0), 'errorRate', coalesce(b.rate, 0), 'p95Ms', b.p95) order by s.time)
            from series s left join bins b using (time)),
          'endpoints', (select coalesce(json_agg(json_build_object(
            'service', service, 'method', method, 'endpoint', endpoint,
            'requests', requests, 'p95Ms', p95) order by p95 desc, requests desc, service, method, endpoint),
            '[]'::json) from endpoints),
          'recentErrors', (select coalesce(json_agg(json_build_object(
            'id', id, 'time', occurred_at, 'service', service, 'method', method, 'endpoint', endpoint,
            'statusCode', status_code, 'durationMs', duration_ms) order by occurred_at desc, id),
            '[]'::json) from recent)
         ) as report from counts c cross join counts p cross join bounds b
           where c.is_current and not p.is_current
       `, [minutes, step, minimumRequests, at ?? null, ...(service ? [service, ...(route ? [route.method, route.endpoint] : [])] : [])]);
      return result.rows[0].report;
    },
  };
}
