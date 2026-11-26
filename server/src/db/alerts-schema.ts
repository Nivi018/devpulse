import { sql } from "drizzle-orm";
import { boolean, check, doublePrecision, index, integer, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";

const date = (name: string) => timestamp(name, { withTimezone: true });
export const alertRule = pgTable("alert_rule", {
  id: uuid().defaultRandom().primaryKey(),
  service: text().notNull(),
  metric: text().notNull(),
  threshold: doublePrecision().notNull(),
  windowMinutes: integer("window_minutes").notNull(),
  minimumRequests: integer("minimum_requests").notNull(),
  enabled: boolean().notNull().default(true),
  open: boolean().notNull().default(false),
  lastEvaluated: date("last_evaluated"),
}, (table) => [
  unique("alert_rule_service_metric_key").on(table.service, table.metric),
  check("alert_rule_metric_threshold", sql`(${table.metric} = 'error_rate' and ${table.threshold} between 0 and 100) or (${table.metric} = 'p95' and ${table.threshold} between 0 and 3600000)`),
  check("alert_rule_window", sql`${table.windowMinutes} in (5, 15, 30, 60)`),
  check("alert_rule_minimum", sql`${table.minimumRequests} between 1 and 1000000`),
]);

export const alertChange = pgTable("alert_change", {
  id: uuid().defaultRandom().primaryKey(),
  ruleId: uuid("rule_id").notNull().references(() => alertRule.id, { onDelete: "restrict" }),
  service: text().notNull(),
  metric: text().notNull(),
  threshold: doublePrecision().notNull(),
  windowMinutes: integer("window_minutes").notNull(),
  value: doublePrecision().notNull(),
  requests: integer().notNull(),
  occurredAt: date("occurred_at").notNull(),
  state: text().notNull(),
  delivery: text().notNull(),
  attempts: integer().notNull().default(0),
  availableAt: date("available_at").notNull().defaultNow(),
  claimedUntil: date("claimed_until"),
  acknowledgedAt: date("acknowledged_at"),
  acknowledgedBy: text("acknowledged_by"),
}, (table) => [
  index("alert_change_history_idx").on(table.occurredAt),
  index("alert_change_pending_idx").on(table.availableAt).where(sql`${table.delivery} = 'pending'`),
  index("alert_change_rule_time_idx").on(table.ruleId, table.occurredAt),
  check("alert_change_state", sql`${table.state} in ('opened', 'recovered')`),
  check("alert_change_delivery", sql`${table.delivery} in ('pending', 'sent', 'failed', 'not_configured')`),
]);
