CREATE TABLE "telemetry_event" (
	"id" uuid PRIMARY KEY NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	"service" text NOT NULL,
	"method" text NOT NULL,
	"endpoint" text NOT NULL,
	"status_code" integer NOT NULL,
	"duration_ms" integer NOT NULL,
	CONSTRAINT "telemetry_event_http_status" CHECK ("telemetry_event"."status_code" between 100 and 599),
	CONSTRAINT "telemetry_event_duration" CHECK ("telemetry_event"."duration_ms" between 0 and 3600000)
);
--> statement-breakpoint
CREATE INDEX "telemetry_event_occurred_idx" ON "telemetry_event" USING btree ("occurred_at");--> statement-breakpoint
CREATE INDEX "telemetry_event_service_occurred_idx" ON "telemetry_event" USING btree ("service","occurred_at");