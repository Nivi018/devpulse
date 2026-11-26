CREATE TABLE "alert_change" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"rule_id" uuid NOT NULL,
	"service" text NOT NULL,
	"metric" text NOT NULL,
	"threshold" double precision NOT NULL,
	"window_minutes" integer NOT NULL,
	"value" double precision NOT NULL,
	"requests" integer NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"state" text NOT NULL,
	"delivery" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"available_at" timestamp with time zone DEFAULT now() NOT NULL,
	"claimed_until" timestamp with time zone,
	CONSTRAINT "alert_change_state" CHECK ("alert_change"."state" in ('opened', 'recovered')),
	CONSTRAINT "alert_change_delivery" CHECK ("alert_change"."delivery" in ('pending', 'sent', 'failed', 'not_configured'))
);
--> statement-breakpoint
CREATE TABLE "alert_rule" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"service" text NOT NULL,
	"metric" text NOT NULL,
	"threshold" double precision NOT NULL,
	"window_minutes" integer NOT NULL,
	"minimum_requests" integer NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"open" boolean DEFAULT false NOT NULL,
	"last_evaluated" timestamp with time zone,
	CONSTRAINT "alert_rule_service_metric_key" UNIQUE("service","metric"),
	CONSTRAINT "alert_rule_metric_threshold" CHECK (("alert_rule"."metric" = 'error_rate' and "alert_rule"."threshold" between 0 and 100) or ("alert_rule"."metric" = 'p95' and "alert_rule"."threshold" between 0 and 3600000)),
	CONSTRAINT "alert_rule_window" CHECK ("alert_rule"."window_minutes" in (5, 15, 30, 60)),
	CONSTRAINT "alert_rule_minimum" CHECK ("alert_rule"."minimum_requests" between 1 and 1000000)
);
--> statement-breakpoint
ALTER TABLE "alert_change" ADD CONSTRAINT "alert_change_rule_id_alert_rule_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."alert_rule"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "alert_change_history_idx" ON "alert_change" USING btree ("occurred_at");--> statement-breakpoint
CREATE INDEX "alert_change_pending_idx" ON "alert_change" USING btree ("available_at") WHERE "alert_change"."delivery" = 'pending';