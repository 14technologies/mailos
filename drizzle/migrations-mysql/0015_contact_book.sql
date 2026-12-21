ALTER TABLE `contacts` ADD `phone` longtext;--> statement-breakpoint
ALTER TABLE `contacts` ADD `company` longtext;--> statement-breakpoint
ALTER TABLE `contacts` ADD `notes` longtext;--> statement-breakpoint
ALTER TABLE `contacts` ADD `origin` longtext;--> statement-breakpoint
ALTER TABLE `contacts` ADD `external_id` longtext;--> statement-breakpoint
ALTER TABLE `contacts` ADD `updated_at` bigint;--> statement-breakpoint
CREATE TABLE `contact_tags` (
	`id` varchar(191) NOT NULL,
	`user_id` varchar(191) NOT NULL,
	`name` longtext NOT NULL,
	`name_key` varchar(191) NOT NULL,
	`style` varchar(64) NOT NULL DEFAULT 'default',
	`created_at` bigint NOT NULL,
	CONSTRAINT `contact_tags_id` PRIMARY KEY(`id`),
	CONSTRAINT `contact_tags_user_name_idx` UNIQUE(`user_id`,`name_key`)
);
--> statement-breakpoint
CREATE TABLE `contact_tag_links` (
	`contact_id` varchar(191) NOT NULL,
	`tag_id` varchar(191) NOT NULL,
	`created_at` bigint NOT NULL,
	CONSTRAINT `contact_tag_links_contact_tag_idx` UNIQUE(`contact_id`,`tag_id`)
);
--> statement-breakpoint
CREATE TABLE `contact_lists` (
	`id` varchar(191) NOT NULL,
	`user_id` varchar(191) NOT NULL,
	`name` longtext NOT NULL,
	`name_key` varchar(191) NOT NULL,
	`created_at` bigint NOT NULL,
	`updated_at` bigint NOT NULL,
	CONSTRAINT `contact_lists_id` PRIMARY KEY(`id`),
	CONSTRAINT `contact_lists_user_name_idx` UNIQUE(`user_id`,`name_key`)
);
--> statement-breakpoint
CREATE TABLE `contact_list_members` (
	`list_id` varchar(191) NOT NULL,
	`contact_id` varchar(191) NOT NULL,
	`created_at` bigint NOT NULL,
	CONSTRAINT `contact_list_members_list_contact_idx` UNIQUE(`list_id`,`contact_id`)
);
--> statement-breakpoint
ALTER TABLE `contact_tags` ADD CONSTRAINT `contact_tags_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `contact_tag_links` ADD CONSTRAINT `contact_tag_links_contact_id_contacts_id_fk` FOREIGN KEY (`contact_id`) REFERENCES `contacts`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `contact_tag_links` ADD CONSTRAINT `contact_tag_links_tag_id_contact_tags_id_fk` FOREIGN KEY (`tag_id`) REFERENCES `contact_tags`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `contact_lists` ADD CONSTRAINT `contact_lists_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `contact_list_members` ADD CONSTRAINT `contact_list_members_list_id_contact_lists_id_fk` FOREIGN KEY (`list_id`) REFERENCES `contact_lists`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `contact_list_members` ADD CONSTRAINT `contact_list_members_contact_id_contacts_id_fk` FOREIGN KEY (`contact_id`) REFERENCES `contacts`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `contact_tag_links_tag_idx` ON `contact_tag_links` (`tag_id`);--> statement-breakpoint
CREATE INDEX `contact_list_members_contact_idx` ON `contact_list_members` (`contact_id`);
