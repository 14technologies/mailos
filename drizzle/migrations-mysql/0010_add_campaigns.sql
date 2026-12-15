CREATE TABLE `campaigns` (
	`id` varchar(191) NOT NULL,
	`user_id` varchar(191) NOT NULL,
	`mailbox_id` varchar(191) NOT NULL,
	`from_address` longtext NOT NULL,
	`name` longtext NOT NULL,
	`status` varchar(64) NOT NULL DEFAULT 'draft',
	`subject_template` longtext NOT NULL,
	`body_template` longtext NOT NULL,
	`settings` longtext NOT NULL DEFAULT ('{}'),
	`total` bigint NOT NULL DEFAULT 0,
	`sent` bigint NOT NULL DEFAULT 0,
	`failed` bigint NOT NULL DEFAULT 0,
	`skipped` bigint NOT NULL DEFAULT 0,
	`consecutive_failures` bigint NOT NULL DEFAULT 0,
	`next_send_at` bigint,
	`pause_reason` longtext,
	`created_at` bigint NOT NULL,
	`updated_at` bigint NOT NULL,
	`started_at` bigint,
	`finished_at` bigint,
	CONSTRAINT `campaigns_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `campaign_recipients` (
	`id` varchar(191) NOT NULL,
	`campaign_id` varchar(191) NOT NULL,
	`position` bigint NOT NULL,
	`email` longtext NOT NULL,
	`name` longtext,
	`fields` longtext NOT NULL DEFAULT ('{}'),
	`status` varchar(64) NOT NULL DEFAULT 'pending',
	`message_id` longtext,
	`error` longtext,
	`unsubscribe_token` varchar(191) NOT NULL,
	`scheduled_for` bigint,
	`sent_at` bigint,
	CONSTRAINT `campaign_recipients_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `campaign_suppressions` (
	`id` varchar(191) NOT NULL,
	`user_id` varchar(191) NOT NULL,
	`email` varchar(320) NOT NULL,
	`reason` varchar(64) NOT NULL DEFAULT 'unsubscribed',
	`created_at` bigint NOT NULL,
	CONSTRAINT `campaign_suppressions_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `campaigns` ADD CONSTRAINT `campaigns_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `campaigns` ADD CONSTRAINT `campaigns_mailbox_id_mailboxes_id_fk` FOREIGN KEY (`mailbox_id`) REFERENCES `mailboxes`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `campaign_recipients` ADD CONSTRAINT `campaign_recipients_campaign_id_campaigns_id_fk` FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `campaign_suppressions` ADD CONSTRAINT `campaign_suppressions_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `campaigns_user_idx` ON `campaigns` (`user_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `campaigns_due_idx` ON `campaigns` (`status`,`next_send_at`);--> statement-breakpoint
CREATE INDEX `campaign_recipients_campaign_idx` ON `campaign_recipients` (`campaign_id`,`status`,`position`);--> statement-breakpoint
CREATE UNIQUE INDEX `campaign_recipients_token_idx` ON `campaign_recipients` (`unsubscribe_token`);--> statement-breakpoint
CREATE UNIQUE INDEX `campaign_suppressions_user_email_idx` ON `campaign_suppressions` (`user_id`,`email`);
