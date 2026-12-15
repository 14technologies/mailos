ALTER TABLE `app_settings` ADD `sending_overflow` text;--> statement-breakpoint
CREATE TABLE `sending_provider_usage` (
	`id` text PRIMARY KEY NOT NULL,
	`provider` text NOT NULL,
	`day` text NOT NULL,
	`sent` integer DEFAULT 0 NOT NULL,
	`exhausted_at` integer,
	`updated_at` integer NOT NULL
);
