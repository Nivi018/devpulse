import { sql } from "drizzle-orm";
import { check, index, integer, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

export const telemetryEvent = pgTable("telemetry_event", {
  id: uuid().primaryKey(),
  occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
  service: text().notNull(),
  method: text().notNull(),
  endpoint: text().notNull(),
  statusCode: integer("status_code").notNull(),
  durationMs: integer("duration_ms").notNull(),
}, (table) => [
  index("telemetry_event_occurred_idx").on(table.occurredAt),
  index("telemetry_event_service_occurred_idx").on(table.service, table.occurredAt),
  check("telemetry_event_http_status", sql`${table.statusCode} between 100 and 599`),
  check("telemetry_event_duration", sql`${table.durationMs} between 0 and 3600000`),
]);
