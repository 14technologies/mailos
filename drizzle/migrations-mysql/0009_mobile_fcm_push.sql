ALTER TABLE `push_devices` ADD `session_id` varchar(191) NULL;--> statement-breakpoint
ALTER TABLE `push_devices` ADD CONSTRAINT `push_devices_session_id_sessions_id_fk` FOREIGN KEY (`session_id`) REFERENCES `sessions`(`id`) ON DELETE cascade;--> statement-breakpoint
CREATE INDEX `push_devices_session_idx` ON `push_devices` (`session_id`);
