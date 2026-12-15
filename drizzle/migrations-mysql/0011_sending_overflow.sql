ALTER TABLE `app_settings` ADD `sending_overflow` longtext;--> statement-breakpoint
CREATE TABLE `sending_provider_usage` (
	`id` varchar(191) NOT NULL,
	`provider` longtext NOT NULL,
	`day` longtext NOT NULL,
	`sent` bigint NOT NULL DEFAULT 0,
	`exhausted_at` bigint,
	`updated_at` bigint NOT NULL,
	CONSTRAINT `sending_provider_usage_id` PRIMARY KEY(`id`)
);
