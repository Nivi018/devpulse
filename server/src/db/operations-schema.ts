import { sql } from "drizzle-orm";
import { boolean, check, index, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { user } from "./schema.js";

export const localAccess = pgTable("local_access", {
  userId: text("user_id").primaryKey().references(() => user.id, { onDelete: "cascade" }),
  role: text().notNull(),
  enabled: boolean().notNull().default(true),
}, (table) => [check("local_access_role", sql`${table.role} in ('admin', 'viewer')`)]);

export const ingestCredential = pgTable("ingest_credential", {
  service: text().primaryKey(),
  digest: text(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const auditEntry = pgTable("audit_entry", {
  id: uuid().primaryKey().defaultRandom(),
  actor: text().notNull(),
  action: text().notNull(),
  target: text().notNull(),
  at: timestamp({ withTimezone: true }).notNull().defaultNow(),
}, (table) => [index("audit_entry_at_idx").on(table.at)]);
