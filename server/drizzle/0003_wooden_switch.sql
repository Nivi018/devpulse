CREATE TABLE "audit_entry" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor" text NOT NULL,
	"action" text NOT NULL,
	"target" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ingest_credential" (
	"service" text PRIMARY KEY NOT NULL,
	"digest" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "local_access" (
	"user_id" text PRIMARY KEY NOT NULL,
	"role" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	CONSTRAINT "local_access_role" CHECK ("local_access"."role" in ('admin', 'viewer'))
);
--> statement-breakpoint
ALTER TABLE "alert_change" ADD COLUMN "acknowledged_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "alert_change" ADD COLUMN "acknowledged_by" text;--> statement-breakpoint
ALTER TABLE "local_access" ADD CONSTRAINT "local_access_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_entry_at_idx" ON "audit_entry" USING btree ("at");--> statement-breakpoint
CREATE INDEX "alert_change_rule_time_idx" ON "alert_change" USING btree ("rule_id","occurred_at");