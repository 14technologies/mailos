ALTER TABLE "app_settings" ADD COLUMN "sending_overflow" text;--> statement-breakpoint
CREATE TABLE "sending_provider_usage" (
	"id" text PRIMARY KEY NOT NULL,
	"provider" text NOT NULL,
	"day" text NOT NULL,
	"sent" bigint DEFAULT 0 NOT NULL,
	"exhausted_at" bigint,
	"updated_at" bigint NOT NULL
);
