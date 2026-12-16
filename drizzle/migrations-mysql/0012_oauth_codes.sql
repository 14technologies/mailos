CREATE TABLE `oauth_codes` (
	`id` varchar(191) NOT NULL,
	`code_hash` varchar(191) NOT NULL,
	`client_id` longtext NOT NULL,
	`client_name` longtext NOT NULL,
	`redirect_uri` longtext NOT NULL,
	`code_challenge` longtext NOT NULL,
	`user_id` varchar(191) NOT NULL,
	`scopes` longtext NOT NULL,
	`mailbox_ids` longtext NOT NULL,
	`expires_at` bigint NOT NULL,
	`used_at` bigint,
	`created_at` bigint NOT NULL,
	CONSTRAINT `oauth_codes_id` PRIMARY KEY(`id`),
	CONSTRAINT `oauth_codes_code_hash_unique` UNIQUE(`code_hash`)
);--> statement-breakpoint
ALTER TABLE `oauth_codes` ADD CONSTRAINT `oauth_codes_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;