-- Fresh isolated staging D1 only. NEVER execute in production.
CREATE TABLE IF NOT EXISTS d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL);

-- 0000_flowery_smasher.sql
CREATE TABLE `api_keys` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`prefix` text NOT NULL,
	`key_hash` text NOT NULL,
	`scopes` text NOT NULL,
	`created_at` integer NOT NULL,
	`last_used_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE TABLE `domains` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`hostname` text NOT NULL,
	`zone_id` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`routing_status` text,
	`sending_subdomain_tag` text,
	`sending_enabled` integer DEFAULT false NOT NULL,
	`routing_enabled` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE UNIQUE INDEX `domains_hostname_idx` ON `domains` (`hostname`);
CREATE INDEX `domains_user_idx` ON `domains` (`user_id`);
CREATE TABLE `mailboxes` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`domain_id` text NOT NULL,
	`local_part` text NOT NULL,
	`display_name` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`domain_id`) REFERENCES `domains`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE UNIQUE INDEX `mailboxes_address_idx` ON `mailboxes` (`domain_id`,`local_part`);
CREATE TABLE `message_bodies` (
	`id` text PRIMARY KEY NOT NULL,
	`message_id` text NOT NULL,
	`text_body` text,
	`html_body` text,
	`raw_r2_key` text,
	FOREIGN KEY (`message_id`) REFERENCES `messages`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE UNIQUE INDEX `message_bodies_message_id_unique` ON `message_bodies` (`message_id`);
CREATE TABLE `messages` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`mailbox_id` text,
	`direction` text NOT NULL,
	`provider_message_id` text,
	`from_addr` text NOT NULL,
	`to_addr` text NOT NULL,
	`subject` text,
	`snippet` text,
	`status` text DEFAULT 'received' NOT NULL,
	`thread_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`mailbox_id`) REFERENCES `mailboxes`(`id`) ON UPDATE no action ON DELETE set null
);
CREATE INDEX `messages_user_created_idx` ON `messages` (`user_id`,`created_at`);
CREATE INDEX `messages_mailbox_idx` ON `messages` (`mailbox_id`);
CREATE TABLE `outbound_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`message_id` text,
	`status` text DEFAULT 'queued' NOT NULL,
	`payload` text NOT NULL,
	`error` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`message_id`) REFERENCES `messages`(`id`) ON UPDATE no action ON DELETE set null
);
CREATE TABLE `routing_rules` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`domain_id` text NOT NULL,
	`pattern` text NOT NULL,
	`mailbox_id` text,
	`action` text DEFAULT 'store' NOT NULL,
	`forward_to` text,
	`priority` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`domain_id`) REFERENCES `domains`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`mailbox_id`) REFERENCES `mailboxes`(`id`) ON UPDATE no action ON DELETE set null
);
CREATE TABLE `sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`token_hash` text NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE UNIQUE INDEX `sessions_token_hash_unique` ON `sessions` (`token_hash`);
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`password_hash` text NOT NULL,
	`name` text NOT NULL,
	`created_at` integer NOT NULL
);
CREATE UNIQUE INDEX `users_email_unique` ON `users` (`email`);
CREATE TABLE `webhook_deliveries` (
	`id` text PRIMARY KEY NOT NULL,
	`webhook_id` text NOT NULL,
	`event_type` text NOT NULL,
	`payload` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`webhook_id`) REFERENCES `webhooks`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE TABLE `webhooks` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`url` text NOT NULL,
	`secret` text NOT NULL,
	`events` text NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
INSERT INTO d1_migrations(name) VALUES('0000_flowery_smasher.sql');

-- 0001_add_reset_email.sql
ALTER TABLE `users` ADD `reset_email` text;
INSERT INTO d1_migrations(name) VALUES('0001_add_reset_email.sql');

-- 0002_add_message_read.sql
ALTER TABLE `messages` ADD `read` integer DEFAULT false NOT NULL;
INSERT INTO d1_migrations(name) VALUES('0002_add_message_read.sql');

-- 0003_add_contacts.sql
CREATE TABLE `contacts` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`email` text NOT NULL,
	`display_name` text,
	`source` text DEFAULT 'inbound' NOT NULL,
	`last_seen_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE UNIQUE INDEX `contacts_user_email_idx` ON `contacts` (`user_id`,`email`);
CREATE INDEX `contacts_user_idx` ON `contacts` (`user_id`);
INSERT INTO d1_migrations(name) VALUES('0003_add_contacts.sql');

-- 0004_add_accounts.sql
ALTER TABLE `users` ADD `role` text DEFAULT 'user' NOT NULL;
ALTER TABLE `users` ADD `created_by_user_id` text REFERENCES `users`(`id`) ON DELETE set null;
UPDATE `users`
SET `role` = 'admin'
WHERE `id` = (
	SELECT `id`
	FROM `users`
	ORDER BY `created_at` ASC
	LIMIT 1
);
CREATE INDEX `users_created_by_idx` ON `users` (`created_by_user_id`);
INSERT INTO d1_migrations(name) VALUES('0004_add_accounts.sql');

-- 0005_add_folders.sql
CREATE TABLE `folders` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`mailbox_id` text NOT NULL,
	`name` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`mailbox_id`) REFERENCES `mailboxes`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE UNIQUE INDEX `folders_mailbox_name_idx` ON `folders` (`mailbox_id`,`name`);
CREATE INDEX `folders_user_idx` ON `folders` (`user_id`);
CREATE INDEX `folders_mailbox_idx` ON `folders` (`mailbox_id`);
ALTER TABLE `messages` ADD `folder_id` text REFERENCES `folders`(`id`) ON DELETE set null;
CREATE INDEX `messages_folder_idx` ON `messages` (`folder_id`);
ALTER TABLE `routing_rules` ADD `folder_id` text REFERENCES `folders`(`id`) ON DELETE set null;
INSERT INTO d1_migrations(name) VALUES('0005_add_folders.sql');

-- 0006_add_rule_conditions.sql
ALTER TABLE `routing_rules` ADD `match_field` text DEFAULT 'email' NOT NULL;
ALTER TABLE `routing_rules` ADD `match_operator` text DEFAULT 'contains' NOT NULL;
ALTER TABLE `routing_rules` ADD `match_value` text DEFAULT '' NOT NULL;
UPDATE `routing_rules`
SET `match_value` = `pattern`
WHERE `match_value` = '';
INSERT INTO d1_migrations(name) VALUES('0006_add_rule_conditions.sql');

-- 0007_add_shared_mailboxes.sql
ALTER TABLE `users` ADD `disabled` integer DEFAULT false NOT NULL;
ALTER TABLE `mailboxes` ADD `type` text DEFAULT 'personal' NOT NULL;
ALTER TABLE `mailboxes` ADD `disabled` integer DEFAULT false NOT NULL;
CREATE TABLE `mailbox_access` (
	`id` text PRIMARY KEY NOT NULL,
	`mailbox_id` text NOT NULL,
	`user_id` text NOT NULL,
	`permission` text DEFAULT 'read_only' NOT NULL,
	`created_by_user_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`mailbox_id`) REFERENCES `mailboxes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
CREATE UNIQUE INDEX `mailbox_access_mailbox_user_idx` ON `mailbox_access` (`mailbox_id`,`user_id`);
CREATE INDEX `mailbox_access_user_idx` ON `mailbox_access` (`user_id`);
CREATE INDEX `mailbox_access_mailbox_idx` ON `mailbox_access` (`mailbox_id`);
CREATE TABLE `audit_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`actor_user_id` text,
	`target_user_id` text,
	`mailbox_id` text,
	`message_id` text,
	`action` text NOT NULL,
	`metadata` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`actor_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`target_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`mailbox_id`) REFERENCES `mailboxes`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`message_id`) REFERENCES `messages`(`id`) ON UPDATE no action ON DELETE set null
);
CREATE INDEX `audit_logs_actor_idx` ON `audit_logs` (`actor_user_id`);
CREATE INDEX `audit_logs_mailbox_idx` ON `audit_logs` (`mailbox_id`);
CREATE INDEX `audit_logs_created_idx` ON `audit_logs` (`created_at`);
INSERT INTO d1_migrations(name) VALUES('0007_add_shared_mailboxes.sql');

-- 0008_add_message_attachments.sql
CREATE TABLE `message_attachments` (
	`id` text PRIMARY KEY NOT NULL,
	`message_id` text NOT NULL,
	`filename` text NOT NULL,
	`content_type` text NOT NULL,
	`size` integer NOT NULL,
	`disposition` text DEFAULT 'attachment' NOT NULL,
	`content_id` text,
	`r2_key` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`message_id`) REFERENCES `messages`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE UNIQUE INDEX `message_attachments_r2_key_unique` ON `message_attachments` (`r2_key`);
CREATE INDEX `message_attachments_message_idx` ON `message_attachments` (`message_id`);
INSERT INTO d1_migrations(name) VALUES('0008_add_message_attachments.sql');

-- 0009_add_backups.sql
CREATE TABLE `backup_settings` (
	`id` text PRIMARY KEY NOT NULL,
	`enabled` integer DEFAULT false NOT NULL,
	`schedule_type` text DEFAULT 'daily' NOT NULL,
	`schedule_value` integer,
	`retention_enabled` integer DEFAULT false NOT NULL,
	`retention_days` integer DEFAULT 30 NOT NULL,
	`updated_at` integer NOT NULL
);
INSERT INTO `backup_settings` (`id`, `enabled`, `schedule_type`, `retention_enabled`, `retention_days`, `updated_at`)
VALUES ('default', false, 'daily', false, 30, unixepoch());
CREATE TABLE `backups` (
	`id` text PRIMARY KEY NOT NULL,
	`status` text DEFAULT 'queued' NOT NULL,
	`trigger` text NOT NULL,
	`r2_key` text,
	`filename` text,
	`size` integer,
	`error` text,
	`created_by_user_id` text,
	`created_at` integer NOT NULL,
	`started_at` integer,
	`completed_at` integer,
	FOREIGN KEY (`created_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
CREATE INDEX `backups_created_idx` ON `backups` (`created_at`);
CREATE INDEX `backups_status_idx` ON `backups` (`status`);
INSERT INTO d1_migrations(name) VALUES('0009_add_backups.sql');

-- 0010_hard_squirrel_girl.sql
ALTER TABLE `users` ADD `avatar_key` text;
INSERT INTO d1_migrations(name) VALUES('0010_hard_squirrel_girl.sql');

-- 0011_add_folder_colors.sql
ALTER TABLE `folders` ADD `color` text DEFAULT '#2563eb' NOT NULL;
ALTER TABLE `contacts` ADD `blocked` integer DEFAULT false NOT NULL;
ALTER TABLE `mailboxes` ADD `avatar_key` text;
INSERT INTO d1_migrations(name) VALUES('0011_add_folder_colors.sql');

-- 0012_add_app_settings.sql
CREATE TABLE `app_settings` (
	`id` text PRIMARY KEY NOT NULL,
	`app_name` text DEFAULT 'Mailflare' NOT NULL,
	`icon_key` text,
	`updated_at` integer NOT NULL
);
INSERT INTO `app_settings` (`id`, `app_name`, `updated_at`)
VALUES ('default', 'Mailflare', unixepoch());
INSERT INTO d1_migrations(name) VALUES('0012_add_app_settings.sql');

-- 0013_add_license_settings.sql
CREATE TABLE `license_settings` (
	`id` text PRIMARY KEY NOT NULL,
	`instance_id` text NOT NULL,
	`instance_url` text,
	`license_key_hash` text,
	`plan` text DEFAULT 'community' NOT NULL,
	`state` text DEFAULT 'inactive' NOT NULL,
	`features` text DEFAULT '[]' NOT NULL,
	`activated_at` integer,
	`validated_at` integer,
	`updated_at` integer NOT NULL
);
CREATE UNIQUE INDEX `license_settings_instance_id_unique` ON `license_settings` (`instance_id`);
INSERT INTO d1_migrations(name) VALUES('0013_add_license_settings.sql');

-- 0014_add_account_permissions.sql
ALTER TABLE `users` ADD `can_manage_mailboxes` integer DEFAULT false NOT NULL;
INSERT INTO d1_migrations(name) VALUES('0014_add_account_permissions.sql');

-- 0015_add_forwarding_email.sql
ALTER TABLE `users` ADD `forwarding_email` text;
INSERT INTO d1_migrations(name) VALUES('0015_add_forwarding_email.sql');

-- 0016_add_message_snooze.sql
ALTER TABLE `messages` ADD `snoozed_until` integer;
INSERT INTO d1_migrations(name) VALUES('0016_add_message_snooze.sql');

-- 0017_add_message_star.sql
ALTER TABLE `messages` ADD `starred` integer DEFAULT false NOT NULL;
INSERT INTO d1_migrations(name) VALUES('0017_add_message_star.sql');

-- 0018_add_mailbox_domain_aliases.sql
ALTER TABLE `mailboxes` ADD `use_all_domains` integer DEFAULT true NOT NULL;
INSERT INTO d1_migrations(name) VALUES('0018_add_mailbox_domain_aliases.sql');

-- 0019_merge_message_bodies.sql
ALTER TABLE `messages` ADD `text_body` text;
ALTER TABLE `messages` ADD `html_body` text;
ALTER TABLE `messages` ADD `raw_r2_key` text;
UPDATE `messages`
SET
  `text_body` = (SELECT `text_body` FROM `message_bodies` WHERE `message_bodies`.`message_id` = `messages`.`id`),
  `html_body` = (SELECT `html_body` FROM `message_bodies` WHERE `message_bodies`.`message_id` = `messages`.`id`),
  `raw_r2_key` = (SELECT `raw_r2_key` FROM `message_bodies` WHERE `message_bodies`.`message_id` = `messages`.`id`);
DROP TABLE `message_bodies`;
INSERT INTO d1_migrations(name) VALUES('0019_merge_message_bodies.sql');

-- 0020_add_calendar_templates_schedule.sql
ALTER TABLE `outbound_jobs` ADD `scheduled_at` integer;
CREATE TABLE `email_templates` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL REFERENCES `users`(`id`) ON DELETE cascade,
	`name` text NOT NULL,
	`subject` text DEFAULT '' NOT NULL,
	`text_body` text DEFAULT '' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
CREATE INDEX `email_templates_user_idx` ON `email_templates` (`user_id`);
CREATE TABLE `calendar_events` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL REFERENCES `users`(`id`) ON DELETE cascade,
	`mailbox_id` text REFERENCES `mailboxes`(`id`) ON DELETE set null,
	`title` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`location` text DEFAULT '' NOT NULL,
	`attendees` text DEFAULT '[]' NOT NULL,
	`starts_at` integer NOT NULL,
	`ends_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
CREATE INDEX `calendar_events_user_starts_idx` ON `calendar_events` (`user_id`, `starts_at`);
INSERT INTO d1_migrations(name) VALUES('0020_add_calendar_templates_schedule.sql');

-- 0021_add_api_keys_prefix_index.sql
CREATE INDEX IF NOT EXISTS idx_api_keys_prefix ON api_keys(prefix);
INSERT INTO d1_migrations(name) VALUES('0021_add_api_keys_prefix_index.sql');

-- 0021_add_mailbox_signature.sql
ALTER TABLE `mailboxes` ADD `signature` text;
INSERT INTO d1_migrations(name) VALUES('0021_add_mailbox_signature.sql');

-- 0022_add_mailbox_auto_reply.sql
ALTER TABLE `mailboxes` ADD `auto_reply_enabled` integer DEFAULT false NOT NULL;
ALTER TABLE `mailboxes` ADD `auto_reply_subject` text DEFAULT 'Out of office' NOT NULL;
ALTER TABLE `mailboxes` ADD `auto_reply_body` text DEFAULT '' NOT NULL;
CREATE TABLE `auto_reply_deliveries` (
	`id` text PRIMARY KEY NOT NULL,
	`mailbox_id` text NOT NULL REFERENCES `mailboxes`(`id`) ON DELETE cascade,
	`recipient` text NOT NULL,
	`sent_at` integer NOT NULL
);
CREATE UNIQUE INDEX `auto_reply_deliveries_mailbox_recipient_idx` ON `auto_reply_deliveries` (`mailbox_id`, `recipient`);
CREATE INDEX `auto_reply_deliveries_sent_idx` ON `auto_reply_deliveries` (`sent_at`);
INSERT INTO d1_migrations(name) VALUES('0022_add_mailbox_auto_reply.sql');

-- 0023_add_mailbox_aliases.sql
CREATE TABLE `mailbox_aliases` (
	`id` text PRIMARY KEY NOT NULL,
	`mailbox_id` text NOT NULL REFERENCES `mailboxes`(`id`) ON DELETE cascade,
	`domain_id` text NOT NULL REFERENCES `domains`(`id`) ON DELETE cascade,
	`local_part` text NOT NULL,
	`created_at` integer NOT NULL
);
CREATE UNIQUE INDEX `mailbox_aliases_address_idx` ON `mailbox_aliases` (`domain_id`, `local_part`);
CREATE INDEX `mailbox_aliases_mailbox_idx` ON `mailbox_aliases` (`mailbox_id`);
INSERT INTO d1_migrations(name) VALUES('0023_add_mailbox_aliases.sql');

-- 0024_add_advanced_routing_and_webhook_retries.sql
ALTER TABLE `routing_rules` ADD `scope` text DEFAULT 'mailbox' NOT NULL;
ALTER TABLE `routing_rules` ADD `name` text;
ALTER TABLE `routing_rules` ADD `enabled` integer DEFAULT true NOT NULL;
ALTER TABLE `routing_rules` ADD `keep_copy` integer DEFAULT false NOT NULL;
ALTER TABLE `routing_rules` ADD `reject_reason` text;
ALTER TABLE `routing_rules` ADD `last_matched_at` integer;
ALTER TABLE `routing_rules` ADD `match_count` integer DEFAULT 0 NOT NULL;
CREATE INDEX `routing_rules_domain_scope_idx` ON `routing_rules` (`domain_id`,`scope`,`enabled`);
CREATE INDEX `routing_rules_mailbox_idx` ON `routing_rules` (`mailbox_id`);
CREATE INDEX `routing_rules_priority_idx` ON `routing_rules` (`priority`);
ALTER TABLE `webhooks` ADD `description` text;
ALTER TABLE `webhooks` ADD `max_attempts` integer DEFAULT 5 NOT NULL;
ALTER TABLE `webhook_deliveries` ADD `response_status` integer;
ALTER TABLE `webhook_deliveries` ADD `error` text;
ALTER TABLE `webhook_deliveries` ADD `duration_ms` integer;
ALTER TABLE `webhook_deliveries` ADD `last_attempt_at` integer;
ALTER TABLE `webhook_deliveries` ADD `next_retry_at` integer;
CREATE INDEX `webhook_deliveries_webhook_idx` ON `webhook_deliveries` (`webhook_id`,`created_at`);
CREATE INDEX `webhook_deliveries_status_idx` ON `webhook_deliveries` (`status`);
INSERT INTO d1_migrations(name) VALUES('0024_add_advanced_routing_and_webhook_retries.sql');

-- 0025_add_threading_and_cc_bcc.sql
ALTER TABLE `messages` ADD `cc_addr` text;
ALTER TABLE `messages` ADD `bcc_addr` text;
ALTER TABLE `messages` ADD `in_reply_to` text;
ALTER TABLE `messages` ADD `references_header` text;
CREATE INDEX `messages_thread_idx` ON `messages` (`mailbox_id`,`thread_id`);
CREATE INDEX `messages_provider_message_idx` ON `messages` (`mailbox_id`,`provider_message_id`);
INSERT INTO d1_migrations(name) VALUES('0025_add_threading_and_cc_bcc.sql');

-- 0026_add_contact_avatars.sql
ALTER TABLE `contacts` ADD `avatar_key` text;
INSERT INTO d1_migrations(name) VALUES('0026_add_contact_avatars.sql');

-- 0027_add_domain_sending_intent.sql
ALTER TABLE `domains` ADD `sending_requested` integer DEFAULT false NOT NULL;
UPDATE `domains`
SET `sending_requested` = true
WHERE `sending_enabled` = true OR `sending_subdomain_tag` IS NOT NULL;
INSERT INTO d1_migrations(name) VALUES('0027_add_domain_sending_intent.sql');

-- 0028_add_keyboard_shortcuts_setting.sql
ALTER TABLE `users` ADD `keyboard_shortcuts_enabled` integer DEFAULT true NOT NULL;
INSERT INTO d1_migrations(name) VALUES('0028_add_keyboard_shortcuts_setting.sql');

-- 0029_add_spam_protection.sql
ALTER TABLE `users` ADD `spam_protection_enabled` integer DEFAULT true NOT NULL;
ALTER TABLE `messages` ADD `spam_score` integer;
ALTER TABLE `messages` ADD `spam_verdict` text;
ALTER TABLE `messages` ADD `spam_signals` text;
ALTER TABLE `messages` ADD `spam_analyzed_at` integer;
ALTER TABLE `messages` ADD `spam_analysis_error` text;
CREATE INDEX `messages_raw_r2_key_idx` ON `messages` (`raw_r2_key`);
CREATE TABLE `spam_token_stats` (
	`mailbox_id` text NOT NULL REFERENCES `mailboxes`(`id`) ON DELETE cascade,
	`token` text NOT NULL,
	`spam_count` integer DEFAULT 0 NOT NULL,
	`ham_count` integer DEFAULT 0 NOT NULL,
	`updated_at` integer NOT NULL
);
CREATE UNIQUE INDEX `spam_token_stats_mailbox_token_idx` ON `spam_token_stats` (`mailbox_id`, `token`);
CREATE INDEX `spam_token_stats_mailbox_idx` ON `spam_token_stats` (`mailbox_id`);
CREATE TABLE `spam_reputation` (
	`mailbox_id` text NOT NULL REFERENCES `mailboxes`(`id`) ON DELETE cascade,
	`type` text NOT NULL,
	`key` text NOT NULL,
	`messages_seen` integer DEFAULT 0 NOT NULL,
	`spam_count` integer DEFAULT 0 NOT NULL,
	`ham_count` integer DEFAULT 0 NOT NULL,
	`first_seen_at` integer NOT NULL,
	`last_seen_at` integer NOT NULL
);
CREATE UNIQUE INDEX `spam_reputation_mailbox_type_key_idx` ON `spam_reputation` (`mailbox_id`, `type`, `key`);
CREATE INDEX `spam_reputation_mailbox_idx` ON `spam_reputation` (`mailbox_id`);
CREATE TABLE `spam_feedback` (
	`message_id` text PRIMARY KEY NOT NULL REFERENCES `messages`(`id`) ON DELETE cascade,
	`mailbox_id` text NOT NULL REFERENCES `mailboxes`(`id`) ON DELETE cascade,
	`actor_user_id` text REFERENCES `users`(`id`) ON DELETE set null,
	`classification` text NOT NULL,
	`training_tokens` text NOT NULL,
	`reputation_keys` text NOT NULL,
	`tokenizer_version` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
CREATE INDEX `spam_feedback_mailbox_idx` ON `spam_feedback` (`mailbox_id`);
INSERT INTO d1_migrations(name) VALUES('0029_add_spam_protection.sql');

-- 0030_add_message_search_index.sql
CREATE VIRTUAL TABLE `messages_fts` USING fts5(
	`subject`,
	`from_addr`,
	`to_addr`,
	`cc_addr`,
	`text_body`,
	`html_body`,
	content='messages',
	content_rowid='rowid',
	tokenize='unicode61 remove_diacritics 2'
);
CREATE TRIGGER `messages_fts_ai` AFTER INSERT ON `messages` BEGIN
	INSERT INTO `messages_fts`(`rowid`, `subject`, `from_addr`, `to_addr`, `cc_addr`, `text_body`, `html_body`)
	VALUES (new.`rowid`, new.`subject`, new.`from_addr`, new.`to_addr`, new.`cc_addr`, new.`text_body`, new.`html_body`);
END;
CREATE TRIGGER `messages_fts_ad` AFTER DELETE ON `messages` BEGIN
	INSERT INTO `messages_fts`(`messages_fts`, `rowid`, `subject`, `from_addr`, `to_addr`, `cc_addr`, `text_body`, `html_body`)
	VALUES ('delete', old.`rowid`, old.`subject`, old.`from_addr`, old.`to_addr`, old.`cc_addr`, old.`text_body`, old.`html_body`);
END;
CREATE TRIGGER `messages_fts_au` AFTER UPDATE OF `subject`, `from_addr`, `to_addr`, `cc_addr`, `text_body`, `html_body` ON `messages` BEGIN
	INSERT INTO `messages_fts`(`messages_fts`, `rowid`, `subject`, `from_addr`, `to_addr`, `cc_addr`, `text_body`, `html_body`)
	VALUES ('delete', old.`rowid`, old.`subject`, old.`from_addr`, old.`to_addr`, old.`cc_addr`, old.`text_body`, old.`html_body`);
	INSERT INTO `messages_fts`(`rowid`, `subject`, `from_addr`, `to_addr`, `cc_addr`, `text_body`, `html_body`)
	VALUES (new.`rowid`, new.`subject`, new.`from_addr`, new.`to_addr`, new.`cc_addr`, new.`text_body`, new.`html_body`);
END;
INSERT INTO `messages_fts`(`messages_fts`) VALUES ('rebuild');
INSERT INTO d1_migrations(name) VALUES('0030_add_message_search_index.sql');

-- 0031_add_password_reset_and_mfa.sql
ALTER TABLE `users` ADD `totp_secret` text;
ALTER TABLE `users` ADD `totp_enabled` integer DEFAULT false NOT NULL;
ALTER TABLE `users` ADD `totp_confirmed_at` integer;
CREATE TABLE `password_reset_tokens` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL REFERENCES `users`(`id`) ON DELETE cascade,
	`token_hash` text NOT NULL UNIQUE,
	`expires_at` integer NOT NULL,
	`used_at` integer,
	`created_at` integer NOT NULL
);
CREATE INDEX `password_reset_tokens_user_idx` ON `password_reset_tokens` (`user_id`);
CREATE TABLE `mfa_recovery_codes` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL REFERENCES `users`(`id`) ON DELETE cascade,
	`code_hash` text NOT NULL UNIQUE,
	`used_at` integer,
	`created_at` integer NOT NULL
);
CREATE INDEX `mfa_recovery_codes_user_idx` ON `mfa_recovery_codes` (`user_id`);
CREATE TABLE `login_challenges` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL REFERENCES `users`(`id`) ON DELETE cascade,
	`token_hash` text NOT NULL UNIQUE,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL
);
INSERT INTO d1_migrations(name) VALUES('0031_add_password_reset_and_mfa.sql');

-- 0032_add_agentic_mail.sql
CREATE TABLE `mailbox_agent_settings` (`mailbox_id` text PRIMARY KEY NOT NULL REFERENCES `mailboxes`(`id`) ON DELETE cascade, `enabled` integer NOT NULL DEFAULT 1, `auto_draft_enabled` integer NOT NULL DEFAULT 0, `reviewer_user_id` text REFERENCES `users`(`id`) ON DELETE set null, `instructions` text NOT NULL DEFAULT '', `daily_limit` integer NOT NULL DEFAULT 25, `updated_at` integer NOT NULL);
CREATE TABLE `agent_conversations` (`id` text PRIMARY KEY NOT NULL, `user_id` text NOT NULL REFERENCES `users`(`id`) ON DELETE cascade, `mailbox_id` text NOT NULL REFERENCES `mailboxes`(`id`) ON DELETE cascade, `title` text NOT NULL DEFAULT 'New conversation', `created_at` integer NOT NULL, `updated_at` integer NOT NULL);
CREATE INDEX `agent_conversations_owner_idx` ON `agent_conversations` (`user_id`, `mailbox_id`, `updated_at`);
CREATE TABLE `agent_chat_messages` (`id` text PRIMARY KEY NOT NULL, `conversation_id` text NOT NULL REFERENCES `agent_conversations`(`id`) ON DELETE cascade, `role` text NOT NULL, `content` text NOT NULL, `tool_name` text, `created_at` integer NOT NULL);
CREATE INDEX `agent_chat_messages_conversation_idx` ON `agent_chat_messages` (`conversation_id`, `created_at`);
CREATE TABLE `agent_jobs` (`id` text PRIMARY KEY NOT NULL, `mailbox_id` text NOT NULL REFERENCES `mailboxes`(`id`) ON DELETE cascade, `source_message_id` text NOT NULL REFERENCES `messages`(`id`) ON DELETE cascade, `reviewer_user_id` text NOT NULL REFERENCES `users`(`id`) ON DELETE cascade, `status` text NOT NULL DEFAULT 'pending', `attempts` integer NOT NULL DEFAULT 0, `next_attempt_at` integer NOT NULL, `lease_until` integer, `draft_id` text REFERENCES `messages`(`id`) ON DELETE set null, `reason` text, `created_at` integer NOT NULL);
CREATE UNIQUE INDEX `agent_jobs_source_idx` ON `agent_jobs` (`mailbox_id`, `source_message_id`);
CREATE INDEX `agent_jobs_due_idx` ON `agent_jobs` (`status`, `next_attempt_at`);
CREATE TABLE `agent_draft_metadata` (`draft_id` text PRIMARY KEY NOT NULL REFERENCES `messages`(`id`) ON DELETE cascade, `mailbox_id` text NOT NULL REFERENCES `mailboxes`(`id`) ON DELETE cascade, `origin` text NOT NULL, `source_message_id` text REFERENCES `messages`(`id`) ON DELETE set null, `revision` integer NOT NULL DEFAULT 1, `human_edited_at` integer, `created_at` integer NOT NULL);
CREATE TABLE `agent_send_approvals` (`id` text PRIMARY KEY NOT NULL, `draft_id` text NOT NULL REFERENCES `messages`(`id`) ON DELETE cascade, `mailbox_id` text NOT NULL REFERENCES `mailboxes`(`id`) ON DELETE cascade, `user_id` text NOT NULL REFERENCES `users`(`id`) ON DELETE cascade, `request_key_id` text REFERENCES `api_keys`(`id`) ON DELETE set null, `revision` integer NOT NULL, `payload_hash` text NOT NULL, `status` text NOT NULL DEFAULT 'pending', `claimed_at` integer, `message_id` text, `expires_at` integer NOT NULL, `created_at` integer NOT NULL);
CREATE INDEX `agent_send_approvals_user_idx` ON `agent_send_approvals` (`user_id`, `status`);
CREATE UNIQUE INDEX `agent_send_approvals_delivery_idx` ON `agent_send_approvals` (`draft_id`) WHERE `status` IN ('claimed', 'sent', 'unknown');
CREATE TABLE `mcp_key_mailboxes` (`key_id` text NOT NULL REFERENCES `api_keys`(`id`) ON DELETE cascade, `mailbox_id` text NOT NULL REFERENCES `mailboxes`(`id`) ON DELETE cascade);
CREATE UNIQUE INDEX `mcp_key_mailbox_idx` ON `mcp_key_mailboxes` (`key_id`, `mailbox_id`);
ALTER TABLE `api_keys` ADD `kind` text NOT NULL DEFAULT 'legacy';
INSERT INTO d1_migrations(name) VALUES('0032_add_agentic_mail.sql');

-- 0033_add_agent_provider_settings.sql
ALTER TABLE `app_settings` ADD `agent_provider` text;
ALTER TABLE `app_settings` ADD `agent_preset` text;
ALTER TABLE `app_settings` ADD `agent_base_url` text;
ALTER TABLE `app_settings` ADD `agent_api_key` text;
ALTER TABLE `app_settings` ADD `agent_model` text;
INSERT INTO d1_migrations(name) VALUES('0033_add_agent_provider_settings.sql');

-- 0034_add_agent_enabled.sql
ALTER TABLE `app_settings` ADD `agent_enabled` integer DEFAULT 1 NOT NULL;
INSERT INTO d1_migrations(name) VALUES('0034_add_agent_enabled.sql');

-- 0035_add_mailbox_agent_model.sql
ALTER TABLE `mailbox_agent_settings` ADD `model_id` text;
INSERT INTO d1_migrations(name) VALUES('0035_add_mailbox_agent_model.sql');

-- 0036_add_agent_ai_usage.sql
ALTER TABLE `app_settings` ADD `agent_model_rates` text;
CREATE TABLE `agent_ai_usage` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer NOT NULL,
	`provider` text NOT NULL,
	`model` text NOT NULL,
	`source` text NOT NULL,
	`input_tokens` integer,
	`output_tokens` integer,
	`cost_usd_micros` integer
);
CREATE INDEX `agent_ai_usage_created_idx` ON `agent_ai_usage` (`created_at`);
INSERT INTO d1_migrations(name) VALUES('0036_add_agent_ai_usage.sql');

-- 0037_generalize_ai_usage.sql
ALTER TABLE `agent_ai_usage` RENAME TO `ai_usage`;
DROP INDEX `agent_ai_usage_created_idx`;
CREATE INDEX `ai_usage_created_idx` ON `ai_usage` (`created_at`);
INSERT INTO d1_migrations(name) VALUES('0037_generalize_ai_usage.sql');

-- 0038_scope_standard_api_keys.sql
ALTER TABLE api_keys ADD COLUMN mailbox_scope_enabled integer NOT NULL DEFAULT 0;
INSERT INTO d1_migrations(name) VALUES('0038_scope_standard_api_keys.sql');

-- 0039_add_backup_table_groups.sql
ALTER TABLE backup_settings ADD COLUMN excluded_table_groups text NOT NULL DEFAULT '[]';
INSERT INTO d1_migrations(name) VALUES('0039_add_backup_table_groups.sql');

-- 0040_add_agent_draft_schedule.sql
ALTER TABLE `agent_draft_metadata` ADD `scheduled_at` integer;
INSERT INTO d1_migrations(name) VALUES('0040_add_agent_draft_schedule.sql');

-- 0041_add_calendar_event_color.sql
ALTER TABLE `calendar_events` ADD `color` text NOT NULL DEFAULT 'blue';
INSERT INTO d1_migrations(name) VALUES('0041_add_calendar_event_color.sql');

-- 0042_add_jmap_mailbox_revisions.sql
CREATE TABLE `jmap_mailbox_revisions` (
	`mailbox_id` text PRIMARY KEY NOT NULL,
	`revision` integer NOT NULL DEFAULT 0
);
CREATE INDEX `mailboxes_user_idx` ON `mailboxes` (`user_id`);
CREATE TRIGGER `jmap_messages_ai` AFTER INSERT ON `messages`
WHEN NEW.mailbox_id IS NOT NULL BEGIN
	INSERT INTO jmap_mailbox_revisions (mailbox_id, revision) VALUES (NEW.mailbox_id, 1)
	ON CONFLICT(mailbox_id) DO UPDATE SET revision = revision + 1;
END;
CREATE TRIGGER `jmap_messages_au` AFTER UPDATE ON `messages`
WHEN NEW.mailbox_id IS NOT NULL BEGIN
	INSERT INTO jmap_mailbox_revisions (mailbox_id, revision) VALUES (NEW.mailbox_id, 1)
	ON CONFLICT(mailbox_id) DO UPDATE SET revision = revision + 1;
END;
CREATE TRIGGER `jmap_messages_au_old` AFTER UPDATE OF mailbox_id ON `messages`
WHEN OLD.mailbox_id IS NOT NULL AND OLD.mailbox_id IS NOT NEW.mailbox_id BEGIN
	INSERT INTO jmap_mailbox_revisions (mailbox_id, revision) VALUES (OLD.mailbox_id, 1)
	ON CONFLICT(mailbox_id) DO UPDATE SET revision = revision + 1;
END;
CREATE TRIGGER `jmap_messages_ad` AFTER DELETE ON `messages`
WHEN OLD.mailbox_id IS NOT NULL BEGIN
	INSERT INTO jmap_mailbox_revisions (mailbox_id, revision) VALUES (OLD.mailbox_id, 1)
	ON CONFLICT(mailbox_id) DO UPDATE SET revision = revision + 1;
END;
CREATE TRIGGER `jmap_folders_ai` AFTER INSERT ON `folders` BEGIN
	INSERT INTO jmap_mailbox_revisions (mailbox_id, revision) VALUES (NEW.mailbox_id, 1)
	ON CONFLICT(mailbox_id) DO UPDATE SET revision = revision + 1;
END;
CREATE TRIGGER `jmap_folders_au` AFTER UPDATE ON `folders` BEGIN
	INSERT INTO jmap_mailbox_revisions (mailbox_id, revision) VALUES (NEW.mailbox_id, 1)
	ON CONFLICT(mailbox_id) DO UPDATE SET revision = revision + 1;
END;
CREATE TRIGGER `jmap_folders_au_old` AFTER UPDATE OF mailbox_id ON `folders`
WHEN OLD.mailbox_id IS NOT NEW.mailbox_id BEGIN
	INSERT INTO jmap_mailbox_revisions (mailbox_id, revision) VALUES (OLD.mailbox_id, 1)
	ON CONFLICT(mailbox_id) DO UPDATE SET revision = revision + 1;
END;
CREATE TRIGGER `jmap_folders_ad` AFTER DELETE ON `folders` BEGIN
	INSERT INTO jmap_mailbox_revisions (mailbox_id, revision) VALUES (OLD.mailbox_id, 1)
	ON CONFLICT(mailbox_id) DO UPDATE SET revision = revision + 1;
END;
CREATE TRIGGER `jmap_mailboxes_au` AFTER UPDATE ON `mailboxes` BEGIN
	INSERT INTO jmap_mailbox_revisions (mailbox_id, revision) VALUES (NEW.id, 1)
	ON CONFLICT(mailbox_id) DO UPDATE SET revision = revision + 1;
END;
CREATE TRIGGER `jmap_mailbox_aliases_ai` AFTER INSERT ON `mailbox_aliases` BEGIN
	INSERT INTO jmap_mailbox_revisions (mailbox_id, revision) VALUES (NEW.mailbox_id, 1)
	ON CONFLICT(mailbox_id) DO UPDATE SET revision = revision + 1;
END;
CREATE TRIGGER `jmap_mailbox_aliases_au` AFTER UPDATE ON `mailbox_aliases` BEGIN
	INSERT INTO jmap_mailbox_revisions (mailbox_id, revision) VALUES (NEW.mailbox_id, 1)
	ON CONFLICT(mailbox_id) DO UPDATE SET revision = revision + 1;
END;
CREATE TRIGGER `jmap_mailbox_aliases_au_old` AFTER UPDATE OF mailbox_id ON `mailbox_aliases`
WHEN OLD.mailbox_id IS NOT NEW.mailbox_id BEGIN
	INSERT INTO jmap_mailbox_revisions (mailbox_id, revision) VALUES (OLD.mailbox_id, 1)
	ON CONFLICT(mailbox_id) DO UPDATE SET revision = revision + 1;
END;
CREATE TRIGGER `jmap_mailbox_aliases_ad` AFTER DELETE ON `mailbox_aliases` BEGIN
	INSERT INTO jmap_mailbox_revisions (mailbox_id, revision) VALUES (OLD.mailbox_id, 1)
	ON CONFLICT(mailbox_id) DO UPDATE SET revision = revision + 1;
END;
INSERT INTO d1_migrations(name) VALUES('0042_add_jmap_mailbox_revisions.sql');

-- 0043_cloud_attachment_links.sql
ALTER TABLE app_settings ADD COLUMN outbound_attachment_max_mb integer NOT NULL DEFAULT 25;
CREATE TABLE shared_attachment_links (
	id text PRIMARY KEY NOT NULL,
	attachment_id text NOT NULL UNIQUE REFERENCES message_attachments(id) ON DELETE CASCADE,
	expires_at integer NOT NULL,
	created_at integer NOT NULL
);
INSERT INTO d1_migrations(name) VALUES('0043_cloud_attachment_links.sql');

-- 0044_add_calendar_repeat.sql
ALTER TABLE `calendar_events` ADD `repeat` text NOT NULL DEFAULT 'none';
ALTER TABLE `calendar_events` ADD `repeat_until` integer;
INSERT INTO d1_migrations(name) VALUES('0044_add_calendar_repeat.sql');

-- 0045_add_calendar_repeat_days.sql
ALTER TABLE `calendar_events` ADD `repeat_days` text NOT NULL DEFAULT '[]';
ALTER TABLE `calendar_events` ADD `repeat_anchor_day` integer;
INSERT INTO d1_migrations(name) VALUES('0045_add_calendar_repeat_days.sql');

-- 0046_add_calendar_excluded_occurrences.sql
ALTER TABLE `calendar_events` ADD `excluded_occurrences` text NOT NULL DEFAULT '[]';
INSERT INTO d1_migrations(name) VALUES('0046_add_calendar_excluded_occurrences.sql');

-- 0047_add_calendar_time_zone.sql
ALTER TABLE `calendar_events` ADD `time_zone` text;
INSERT INTO d1_migrations(name) VALUES('0047_add_calendar_time_zone.sql');

-- 0047_add_message_list_indexes.sql
CREATE INDEX IF NOT EXISTS `messages_inbox_page_idx` ON `messages` (`mailbox_id`, `status`, `folder_id`, `created_at` DESC, `id` DESC);
CREATE INDEX IF NOT EXISTS `messages_thread_key_idx` ON `messages` (`mailbox_id`, `status`, `folder_id`, coalesce(`thread_id`, `id`), `created_at`);
CREATE INDEX IF NOT EXISTS `messages_mailbox_thread_key_idx` ON `messages` (`mailbox_id`, coalesce(`thread_id`, `id`));
INSERT INTO d1_migrations(name) VALUES('0047_add_message_list_indexes.sql');

-- 0048_add_user_time_zone.sql
ALTER TABLE `users` ADD `time_zone` text;
INSERT INTO d1_migrations(name) VALUES('0048_add_user_time_zone.sql');

-- 0049_add_booking_events.sql
CREATE TABLE `booking_events` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL REFERENCES `users`(`id`) ON DELETE cascade,
	`name` text NOT NULL,
	`slug` text NOT NULL DEFAULT '',
	`description` text NOT NULL DEFAULT '',
	`color` text NOT NULL DEFAULT '#2563eb',
	`host_ids` text NOT NULL DEFAULT '[]',
	`duration_minutes` integer NOT NULL,
	`location` text NOT NULL DEFAULT '',
	`weekdays` text NOT NULL DEFAULT '[1,2,3,4,5]',
	`start_time` text NOT NULL DEFAULT '09:00',
	`end_time` text NOT NULL DEFAULT '17:00',
	`time_ranges` text NOT NULL DEFAULT '[{"startTime":"09:00","endTime":"17:00"}]',
	`time_zone` text NOT NULL DEFAULT 'UTC',
	`enabled` integer NOT NULL DEFAULT 1,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
CREATE INDEX `booking_events_user_idx` ON `booking_events` (`user_id`);
CREATE UNIQUE INDEX `booking_events_user_slug_idx` ON `booking_events` (`user_id`, `slug`);
ALTER TABLE `users` ADD COLUMN `booking_username` text;
CREATE UNIQUE INDEX `users_booking_username_idx` ON `users` (`booking_username`);
INSERT INTO d1_migrations(name) VALUES('0049_add_booking_events.sql');

-- 0050_add_primary_admin.sql
ALTER TABLE `users` ADD `is_primary_admin` integer DEFAULT false NOT NULL;
ALTER TABLE `users` ADD `can_manage_domains` integer DEFAULT false NOT NULL;
ALTER TABLE `users` ADD `can_manage_users` integer DEFAULT false NOT NULL;
UPDATE `users` SET `is_primary_admin` = 1
WHERE `id` = (
  SELECT `id` FROM `users` WHERE `role` = 'admin'
  ORDER BY `disabled` ASC, `created_at` ASC LIMIT 1
);
UPDATE `users` SET `is_primary_admin` = 1
WHERE `role` = 'admin'
  AND `id` = (
    SELECT `id` FROM `users` WHERE `role` = 'admin'
    ORDER BY `disabled` ASC, `created_at` ASC LIMIT 1
  )
  AND NOT EXISTS (SELECT 1 FROM `users` WHERE `is_primary_admin` = 1);
INSERT INTO d1_migrations(name) VALUES('0050_add_primary_admin.sql');

-- 0050_add_show_full_recipient_addresses.sql
ALTER TABLE `users` ADD `show_full_recipient_addresses` integer DEFAULT false NOT NULL;
INSERT INTO d1_migrations(name) VALUES('0050_add_show_full_recipient_addresses.sql');

-- 0051_add_outbound_provider.sql
ALTER TABLE `domains` ADD `sending_provider` text DEFAULT 'none' NOT NULL;
UPDATE `domains` SET `sending_provider` = 'cloudflare' WHERE `sending_requested` = 1 OR `sending_enabled` = 1 OR `sending_subdomain_tag` IS NOT NULL;
ALTER TABLE `app_settings` ADD `resend_api_key` text;
INSERT INTO d1_migrations(name) VALUES('0051_add_outbound_provider.sql');

-- 0052_add_receiving_provider.sql
ALTER TABLE `domains` ADD `receiving_provider` text DEFAULT 'cloudflare' NOT NULL;
ALTER TABLE `app_settings` ADD `aws_config` text;
ALTER TABLE `app_settings` ADD `ses_receiving` text;
ALTER TABLE `app_settings` ADD `resend_webhook_id` text;
ALTER TABLE `app_settings` ADD `resend_webhook_secret` text;
INSERT INTO d1_migrations(name) VALUES('0052_add_receiving_provider.sql');

-- 0053_add_trash_retention.sql
ALTER TABLE `users` ADD `trash_retention_days` integer;
ALTER TABLE `messages` ADD `trashed_at` integer;
CREATE INDEX `messages_trashed_at_idx` ON `messages` (`trashed_at`);
UPDATE `messages` SET `trashed_at` = CAST(strftime('%s', 'now') AS integer) WHERE `status` IN ('trash', 'spam');
CREATE TRIGGER `messages_trashed_at_ai` AFTER INSERT ON `messages` WHEN new.`status` IN ('trash', 'spam') BEGIN
	UPDATE `messages` SET `trashed_at` = CAST(strftime('%s', 'now') AS integer) WHERE `rowid` = new.`rowid`;
END;
CREATE TRIGGER `messages_trashed_at_au` AFTER UPDATE OF `status` ON `messages` WHEN (new.`status` IN ('trash', 'spam')) <> (old.`status` IN ('trash', 'spam')) BEGIN
	UPDATE `messages` SET `trashed_at` = CASE WHEN new.`status` IN ('trash', 'spam') THEN CAST(strftime('%s', 'now') AS integer) ELSE NULL END WHERE `rowid` = new.`rowid`;
END;
INSERT INTO d1_migrations(name) VALUES('0053_add_trash_retention.sql');

-- 0054_add_push_subscriptions.sql
CREATE TABLE `push_subscriptions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`session_id` text NOT NULL,
	`endpoint` text NOT NULL,
	`p256dh` text NOT NULL,
	`auth` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`session_id`) REFERENCES `sessions`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE UNIQUE INDEX `push_subscriptions_endpoint_idx` ON `push_subscriptions` (`endpoint`);
CREATE INDEX `push_subscriptions_user_idx` ON `push_subscriptions` (`user_id`);
CREATE INDEX `push_subscriptions_session_idx` ON `push_subscriptions` (`session_id`);
INSERT INTO d1_migrations(name) VALUES('0054_add_push_subscriptions.sql');

-- 0055_add_drive.sql
CREATE TABLE `drive_items` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`parent_id` text,
	`kind` text NOT NULL,
	`name` text NOT NULL,
	`r2_key` text,
	`size` integer DEFAULT 0 NOT NULL,
	`content_type` text DEFAULT 'application/octet-stream' NOT NULL,
	`link_token` text,
	`trashed_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE INDEX `drive_items_owner_parent_idx` ON `drive_items` (`owner_id`,`parent_id`);
CREATE UNIQUE INDEX `drive_items_link_token_idx` ON `drive_items` (`link_token`);
CREATE TABLE `drive_shares` (
	`id` text PRIMARY KEY NOT NULL,
	`item_id` text NOT NULL,
	`user_id` text NOT NULL,
	`role` text DEFAULT 'view' NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`item_id`) REFERENCES `drive_items`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE UNIQUE INDEX `drive_shares_item_user_idx` ON `drive_shares` (`item_id`,`user_id`);
CREATE INDEX `drive_shares_user_idx` ON `drive_shares` (`user_id`);
INSERT INTO d1_migrations(name) VALUES('0055_add_drive.sql');

-- 0056_add_drive_upload_id.sql
ALTER TABLE `drive_items` ADD `upload_id` text;
INSERT INTO d1_migrations(name) VALUES('0056_add_drive_upload_id.sql');

-- 0057_add_drive_resumable_uploads.sql
ALTER TABLE `drive_items` ADD `upload_part_size` integer;
ALTER TABLE `drive_items` ADD `upload_fingerprint` text;
CREATE TABLE `drive_upload_parts` (
	`item_id` text NOT NULL,
	`part_number` integer NOT NULL,
	`etag` text NOT NULL,
	FOREIGN KEY (`item_id`) REFERENCES `drive_items`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE UNIQUE INDEX `drive_upload_parts_idx` ON `drive_upload_parts` (`item_id`,`part_number`);
INSERT INTO d1_migrations(name) VALUES('0057_add_drive_resumable_uploads.sql');

-- 0058_add_drive_storage_limit.sql
ALTER TABLE `app_settings` ADD `drive_storage_limit_bytes` integer;
INSERT INTO d1_migrations(name) VALUES('0058_add_drive_storage_limit.sql');

-- 0059_add_attachment_trash.sql
ALTER TABLE `message_attachments` ADD `trashed_at` integer;
INSERT INTO d1_migrations(name) VALUES('0059_add_attachment_trash.sql');

-- 0060_add_license_seat_limit.sql
ALTER TABLE `license_settings` ADD `seat_limit` integer DEFAULT 1;
INSERT INTO d1_migrations(name) VALUES('0060_add_license_seat_limit.sql');

-- 0061_add_message_reply_to.sql
ALTER TABLE `messages` ADD `reply_to` text;
INSERT INTO d1_migrations(name) VALUES('0061_add_message_reply_to.sql');

-- 0062_add_remote_content_settings.sql
ALTER TABLE `users` ADD `remote_content_mode` text DEFAULT 'allow' NOT NULL;
ALTER TABLE `contacts` ADD `remote_content_allowed` integer DEFAULT false NOT NULL;
INSERT INTO d1_migrations(name) VALUES('0062_add_remote_content_settings.sql');

-- 0063_add_account_deletion.sql
ALTER TABLE `users` ADD `last_sign_in_at` integer;
ALTER TABLE `users` ADD `deleted_at` integer;
INSERT INTO d1_migrations(name) VALUES('0063_add_account_deletion.sql');

-- 0064_add_jmap_changes_and_devices.sql
CREATE TABLE `jmap_changes` (
	`seq` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`mailbox_id` text NOT NULL,
	`object_type` text NOT NULL,
	`object_id` text NOT NULL,
	`thread_id` text,
	`change` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL
);
CREATE INDEX `jmap_changes_mailbox_seq_idx` ON `jmap_changes` (`mailbox_id`,`seq`);
CREATE TABLE `jmap_change_floor` (
	`id` integer PRIMARY KEY NOT NULL,
	`seq` integer DEFAULT 0 NOT NULL
);
INSERT INTO `jmap_change_floor` (`id`, `seq`) VALUES (1, 0);
CREATE TRIGGER `jmap_changes_messages_ai` AFTER INSERT ON `messages`
WHEN NEW.mailbox_id IS NOT NULL BEGIN
	INSERT INTO jmap_changes (mailbox_id, object_type, object_id, thread_id, change)
	VALUES (NEW.mailbox_id, 'email', NEW.id, coalesce(NEW.thread_id, NEW.id), 'created');
END;
CREATE TRIGGER `jmap_changes_messages_au` AFTER UPDATE ON `messages`
WHEN NEW.mailbox_id IS NOT NULL AND OLD.mailbox_id IS NEW.mailbox_id BEGIN
	INSERT INTO jmap_changes (mailbox_id, object_type, object_id, thread_id, change)
	VALUES (NEW.mailbox_id, 'email', NEW.id, coalesce(NEW.thread_id, NEW.id), 'updated');
END;
CREATE TRIGGER `jmap_changes_messages_au_moved` AFTER UPDATE OF mailbox_id ON `messages`
WHEN OLD.mailbox_id IS NOT NEW.mailbox_id BEGIN
	INSERT INTO jmap_changes (mailbox_id, object_type, object_id, thread_id, change)
	SELECT OLD.mailbox_id, 'email', OLD.id, coalesce(OLD.thread_id, OLD.id), 'destroyed' WHERE OLD.mailbox_id IS NOT NULL;
	INSERT INTO jmap_changes (mailbox_id, object_type, object_id, thread_id, change)
	SELECT NEW.mailbox_id, 'email', NEW.id, coalesce(NEW.thread_id, NEW.id), 'created' WHERE NEW.mailbox_id IS NOT NULL;
END;
CREATE TRIGGER `jmap_changes_messages_ad` AFTER DELETE ON `messages`
WHEN OLD.mailbox_id IS NOT NULL BEGIN
	INSERT INTO jmap_changes (mailbox_id, object_type, object_id, thread_id, change)
	VALUES (OLD.mailbox_id, 'email', OLD.id, coalesce(OLD.thread_id, OLD.id), 'destroyed');
END;
CREATE TRIGGER `jmap_changes_folders_ai` AFTER INSERT ON `folders` BEGIN
	INSERT INTO jmap_changes (mailbox_id, object_type, object_id, change) VALUES (NEW.mailbox_id, 'mailbox', NEW.id, 'created');
END;
CREATE TRIGGER `jmap_changes_folders_au` AFTER UPDATE ON `folders` BEGIN
	INSERT INTO jmap_changes (mailbox_id, object_type, object_id, change)
	SELECT OLD.mailbox_id, 'mailbox', OLD.id, 'destroyed' WHERE OLD.mailbox_id IS NOT NEW.mailbox_id;
	INSERT INTO jmap_changes (mailbox_id, object_type, object_id, change)
	VALUES (NEW.mailbox_id, 'mailbox', NEW.id, CASE WHEN OLD.mailbox_id IS NEW.mailbox_id THEN 'updated' ELSE 'created' END);
END;
CREATE TRIGGER `jmap_changes_folders_ad` AFTER DELETE ON `folders` BEGIN
	INSERT INTO jmap_changes (mailbox_id, object_type, object_id, change) VALUES (OLD.mailbox_id, 'mailbox', OLD.id, 'destroyed');
END;
CREATE TRIGGER `jmap_changes_mailboxes_au` AFTER UPDATE ON `mailboxes` BEGIN
	INSERT INTO jmap_changes (mailbox_id, object_type, object_id, change) VALUES (NEW.id, 'mailbox', NEW.id, 'updated');
END;
CREATE TABLE `push_devices` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`api_key_id` text NOT NULL,
	`platform` text NOT NULL,
	`token` text NOT NULL,
	`environment` text DEFAULT 'production' NOT NULL,
	`topic` text NOT NULL,
	`public_key` text,
	`previews` integer DEFAULT true NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`api_key_id`) REFERENCES `api_keys`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE UNIQUE INDEX `push_devices_platform_token_idx` ON `push_devices` (`platform`,`token`);
CREATE INDEX `push_devices_user_idx` ON `push_devices` (`user_id`);
INSERT INTO d1_migrations(name) VALUES('0064_add_jmap_changes_and_devices.sql');

-- 0065_push_devices_per_user.sql
DROP INDEX `push_devices_platform_token_idx`;
CREATE UNIQUE INDEX `push_devices_platform_token_user_idx` ON `push_devices` (`platform`,`token`,`user_id`);
ALTER TABLE `push_devices` ADD `client_ref` text;
INSERT INTO d1_migrations(name) VALUES('0065_push_devices_per_user.sql');

-- 0066_add_domain_dns_skipped.sql
ALTER TABLE `domains` ADD `dns_skipped` integer DEFAULT false NOT NULL;
INSERT INTO d1_migrations(name) VALUES('0066_add_domain_dns_skipped.sql');

-- 0068_add_message_tracking.sql
CREATE TABLE `message_tracking` (
	`token` text PRIMARY KEY NOT NULL,
	`message_id` text NOT NULL,
	`open_count` integer DEFAULT 0 NOT NULL,
	`first_opened_at` integer,
	`last_opened_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`message_id`) REFERENCES `messages`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE UNIQUE INDEX `message_tracking_message_idx` ON `message_tracking` (`message_id`);
CREATE TABLE `message_opens` (
	`id` text PRIMARY KEY NOT NULL,
	`token` text NOT NULL,
	`opened_at` integer NOT NULL,
	`client` text,
	`device` text,
	`country` text,
	`city` text,
	`automated` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`token`) REFERENCES `message_tracking`(`token`) ON UPDATE no action ON DELETE cascade
);
CREATE INDEX `message_opens_token_idx` ON `message_opens` (`token`,`opened_at`);
INSERT INTO d1_migrations(name) VALUES('0068_add_message_tracking.sql');

-- 0069_add_domain_tracking_hosts.sql
CREATE TABLE `domain_tracking_hosts` (
	`domain_id` text PRIMARY KEY NOT NULL,
	`hostname` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`domain_id`) REFERENCES `domains`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE UNIQUE INDEX `domain_tracking_hosts_hostname_idx` ON `domain_tracking_hosts` (`hostname`);
INSERT INTO d1_migrations(name) VALUES('0069_add_domain_tracking_hosts.sql');

-- 0070_add_spam_intelligence_settings.sql
ALTER TABLE `app_settings` ADD `spamhaus_dqs_key` text;
ALTER TABLE `app_settings` ADD `abusech_auth_key` text;
ALTER TABLE `app_settings` ADD `spam_domain_age_check` integer DEFAULT true NOT NULL;
ALTER TABLE `app_settings` ADD `spam_brands` text;
INSERT INTO d1_migrations(name) VALUES('0070_add_spam_intelligence_settings.sql');

-- 0071_add_follow_ups.sql
CREATE TABLE `follow_ups` (
	`id` text PRIMARY KEY NOT NULL,
	`message_id` text NOT NULL,
	`user_id` text NOT NULL,
	`due_at` integer NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`message_id`) REFERENCES `messages`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE UNIQUE INDEX `follow_ups_message_idx` ON `follow_ups` (`message_id`);
CREATE INDEX `follow_ups_status_due_idx` ON `follow_ups` (`status`,`due_at`);
CREATE INDEX `follow_ups_user_status_idx` ON `follow_ups` (`user_id`,`status`);
INSERT INTO d1_migrations(name) VALUES('0071_add_follow_ups.sql');

-- 0072_add_user_compose_preferences.sql
CREATE TABLE `user_compose_preferences` (
	`user_id` text PRIMARY KEY NOT NULL,
	`track_opens_default` integer DEFAULT false NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
INSERT INTO d1_migrations(name) VALUES('0072_add_user_compose_preferences.sql');

-- 0073_add_undo_send_seconds.sql
ALTER TABLE `user_compose_preferences` ADD `undo_send_seconds` integer DEFAULT 15 NOT NULL;
INSERT INTO d1_migrations(name) VALUES('0073_add_undo_send_seconds.sql');

-- 0074_add_counts_conversation_indexes.sql
CREATE INDEX IF NOT EXISTS `messages_counts_cover_idx` ON `messages` (`mailbox_id`, `folder_id`, `direction`, `status`, `read`, `starred`, `snoozed_until`);
CREATE INDEX IF NOT EXISTS `messages_conv_cover_idx` ON `messages` (`mailbox_id`, `status`, coalesce(`thread_id`, `id`), `created_at`, `id`, `snoozed_until`);
INSERT INTO d1_migrations(name) VALUES('0074_add_counts_conversation_indexes.sql');

-- 0075_index_fk_columns.sql
CREATE INDEX IF NOT EXISTS `users_created_by_idx` ON `users` (`created_by_user_id`);
CREATE INDEX IF NOT EXISTS `mailbox_access_created_by_idx` ON `mailbox_access` (`created_by_user_id`);
CREATE INDEX IF NOT EXISTS `api_keys_user_idx` ON `api_keys` (`user_id`);
CREATE INDEX IF NOT EXISTS `spam_feedback_actor_user_idx` ON `spam_feedback` (`actor_user_id`);
CREATE INDEX IF NOT EXISTS `outbound_jobs_user_idx` ON `outbound_jobs` (`user_id`);
CREATE INDEX IF NOT EXISTS `outbound_jobs_message_idx` ON `outbound_jobs` (`message_id`);
CREATE INDEX IF NOT EXISTS `calendar_events_mailbox_idx` ON `calendar_events` (`mailbox_id`);
CREATE INDEX IF NOT EXISTS `routing_rules_user_idx` ON `routing_rules` (`user_id`);
CREATE INDEX IF NOT EXISTS `routing_rules_folder_idx` ON `routing_rules` (`folder_id`);
CREATE INDEX IF NOT EXISTS `webhooks_user_idx` ON `webhooks` (`user_id`);
CREATE INDEX IF NOT EXISTS `sessions_user_idx` ON `sessions` (`user_id`);
CREATE INDEX IF NOT EXISTS `push_devices_api_key_idx` ON `push_devices` (`api_key_id`);
CREATE INDEX IF NOT EXISTS `login_challenges_user_idx` ON `login_challenges` (`user_id`);
CREATE INDEX IF NOT EXISTS `audit_logs_message_id_idx` ON `audit_logs` (`message_id`);
CREATE INDEX IF NOT EXISTS `audit_logs_target_user_idx` ON `audit_logs` (`target_user_id`);
CREATE INDEX IF NOT EXISTS `backups_created_by_idx` ON `backups` (`created_by_user_id`);
CREATE INDEX IF NOT EXISTS `mailbox_agent_settings_reviewer_idx` ON `mailbox_agent_settings` (`reviewer_user_id`);
CREATE INDEX IF NOT EXISTS `agent_conversations_mailbox_idx` ON `agent_conversations` (`mailbox_id`);
CREATE INDEX IF NOT EXISTS `agent_jobs_source_message_idx` ON `agent_jobs` (`source_message_id`);
CREATE INDEX IF NOT EXISTS `agent_jobs_draft_idx` ON `agent_jobs` (`draft_id`);
CREATE INDEX IF NOT EXISTS `agent_jobs_reviewer_idx` ON `agent_jobs` (`reviewer_user_id`);
CREATE INDEX IF NOT EXISTS `agent_draft_meta_source_msg_idx` ON `agent_draft_metadata` (`source_message_id`);
CREATE INDEX IF NOT EXISTS `agent_draft_metadata_mailbox_idx` ON `agent_draft_metadata` (`mailbox_id`);
CREATE INDEX IF NOT EXISTS `agent_send_approvals_request_key_idx` ON `agent_send_approvals` (`request_key_id`);
CREATE INDEX IF NOT EXISTS `agent_send_approvals_mailbox_idx` ON `agent_send_approvals` (`mailbox_id`);
CREATE INDEX IF NOT EXISTS `agent_send_approvals_draft_idx` ON `agent_send_approvals` (`draft_id`);
CREATE INDEX IF NOT EXISTS `mcp_key_mailboxes_mailbox_idx` ON `mcp_key_mailboxes` (`mailbox_id`);
INSERT INTO d1_migrations(name) VALUES('0075_index_fk_columns.sql');

-- 0076_add_navigation_cover_index.sql
CREATE INDEX IF NOT EXISTS `messages_nav_cover_idx` ON `messages` (`mailbox_id`, `status`, `folder_id`, `created_at` DESC, `id` DESC, `direction`, `read`, `thread_id`, `snoozed_until`);
INSERT INTO d1_migrations(name) VALUES('0076_add_navigation_cover_index.sql');

-- 0077_add_import_jobs.sql
CREATE TABLE `import_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`mailbox_id` text NOT NULL,
	`kind` text NOT NULL,
	`label` text NOT NULL,
	`status` text DEFAULT 'queued' NOT NULL,
	`total` integer DEFAULT 0 NOT NULL,
	`processed` integer DEFAULT 0 NOT NULL,
	`imported` integer DEFAULT 0 NOT NULL,
	`skipped` integer DEFAULT 0 NOT NULL,
	`spec` text NOT NULL,
	`cursor` text DEFAULT '{}' NOT NULL,
	`errors` text DEFAULT '[]' NOT NULL,
	`error_count` integer DEFAULT 0 NOT NULL,
	`error` text,
	`created_at` integer NOT NULL,
	`started_at` integer,
	`updated_at` integer NOT NULL,
	`finished_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`mailbox_id`) REFERENCES `mailboxes`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE INDEX `import_jobs_user_idx` ON `import_jobs` (`user_id`,`created_at`);
CREATE INDEX `import_jobs_status_idx` ON `import_jobs` (`status`,`updated_at`);
INSERT INTO d1_migrations(name) VALUES('0077_add_import_jobs.sql');

-- 0078_add_calendar_reminders.sql
ALTER TABLE `calendar_events` ADD `reminder_minutes` integer;
ALTER TABLE `calendar_events` ADD `last_reminded_start` integer;
INSERT INTO d1_migrations(name) VALUES('0078_add_calendar_reminders.sql');

-- 0079_remote_content_ask.sql
UPDATE `users` SET `remote_content_mode` = 'ask' WHERE `remote_content_mode` = 'allow';
INSERT INTO d1_migrations(name) VALUES('0079_remote_content_ask.sql');

-- 0080_passkeys_and_step_up_grants.sql
ALTER TABLE `users` ADD `require_second_factor` integer DEFAULT false NOT NULL;
ALTER TABLE `users` ADD `passkey_count` integer DEFAULT 0 NOT NULL;
ALTER TABLE `users` ADD `security_version` integer DEFAULT 0 NOT NULL;
UPDATE `users` SET `require_second_factor` = `totp_enabled`;
CREATE TABLE `passkey_credentials` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`credential_id` text NOT NULL,
	`credential_hash` text NOT NULL,
	`public_key` text NOT NULL,
	`counter` integer DEFAULT 0 NOT NULL,
	`transports` text,
	`device_type` text NOT NULL,
	`backed_up` integer DEFAULT false NOT NULL,
	`aaguid` text,
	`name` text NOT NULL,
	`last_used_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE UNIQUE INDEX `passkey_credentials_credential_hash_unique` ON `passkey_credentials` (`credential_hash`);
CREATE INDEX `passkey_credentials_user_idx` ON `passkey_credentials` (`user_id`);
CREATE TABLE `webauthn_challenges` (
	`id` text PRIMARY KEY NOT NULL,
	`ceremony_hash` text NOT NULL,
	`challenge` text NOT NULL,
	`purpose` text NOT NULL,
	`user_id` text,
	`binding_hash` text NOT NULL,
	`expires_at` integer NOT NULL,
	`used_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE UNIQUE INDEX `webauthn_challenges_ceremony_hash_unique` ON `webauthn_challenges` (`ceremony_hash`);
CREATE INDEX `webauthn_challenges_user_idx` ON `webauthn_challenges` (`user_id`);
CREATE INDEX `webauthn_challenges_expires_idx` ON `webauthn_challenges` (`expires_at`);
CREATE TABLE `passkey_enrollment_grants` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`token_hash` text NOT NULL,
	`kind` text NOT NULL,
	`created_by_user_id` text,
	`expires_at` integer NOT NULL,
	`used_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
CREATE UNIQUE INDEX `passkey_enrollment_grants_token_hash_unique` ON `passkey_enrollment_grants` (`token_hash`);
CREATE INDEX `passkey_enrollment_grants_user_idx` ON `passkey_enrollment_grants` (`user_id`);
CREATE TABLE `auth_step_ups` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`session_hash` text NOT NULL,
	`token_hash` text NOT NULL,
	`purpose` text NOT NULL,
	`target_user_id` text,
	`security_version` integer DEFAULT 0 NOT NULL,
	`actor_security_version` integer DEFAULT 0 NOT NULL,
	`expires_at` integer NOT NULL,
	`used_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE UNIQUE INDEX `auth_step_ups_token_hash_unique` ON `auth_step_ups` (`token_hash`);
CREATE INDEX `auth_step_ups_user_idx` ON `auth_step_ups` (`user_id`);
CREATE TRIGGER `passkey_credentials_count_insert` AFTER INSERT ON `passkey_credentials`
BEGIN
	UPDATE `users` SET `passkey_count` = `passkey_count` + 1 WHERE `id` = NEW.`user_id`;
END;
CREATE TRIGGER `passkey_credentials_count_delete` AFTER DELETE ON `passkey_credentials`
BEGIN
	UPDATE `users` SET `passkey_count` = `passkey_count` - 1 WHERE `id` = OLD.`user_id`;
	UPDATE `users` SET `require_second_factor` = 0
	WHERE `id` = OLD.`user_id`
		AND `passkey_count` = 0
		AND `totp_enabled` = 0
		AND `deleted_at` IS NULL;
	SELECT RAISE(ABORT, 'last-auth-method')
	WHERE (SELECT `passkey_count` FROM `users` WHERE `id` = OLD.`user_id`) = 0
		AND (SELECT `deleted_at` FROM `users` WHERE `id` = OLD.`user_id`) IS NULL
		AND (SELECT `password_hash` FROM `users` WHERE `id` = OLD.`user_id`) = '!passkey-only';
END;
CREATE TRIGGER `users_last_password_update` BEFORE UPDATE OF `password_hash` ON `users`
WHEN NEW.`password_hash` = '!passkey-only' AND NEW.`passkey_count` = 0
BEGIN
	SELECT RAISE(ABORT, 'last-auth-method');
END;
CREATE TRIGGER `users_require_second_factor_update` BEFORE UPDATE OF `require_second_factor` ON `users`
WHEN NEW.`require_second_factor` = 1 AND NEW.`passkey_count` = 0 AND NEW.`totp_enabled` = 0 AND NEW.`deleted_at` IS NULL
BEGIN
	SELECT RAISE(ABORT, 'second-factor-unavailable');
END;
INSERT INTO d1_migrations(name) VALUES('0080_passkeys_and_step_up_grants.sql');

-- 0081_add_feature_access.sql
ALTER TABLE `users` ADD `calendar_enabled` integer DEFAULT true NOT NULL;
ALTER TABLE `users` ADD `drive_enabled` integer DEFAULT true NOT NULL;
INSERT INTO d1_migrations(name) VALUES('0081_add_feature_access.sql');

-- 0082_add_api_key_sha256.sql
ALTER TABLE `api_keys` ADD `key_sha256` text;
CREATE UNIQUE INDEX `api_keys_key_sha256_idx` ON `api_keys` (`key_sha256`);
INSERT INTO d1_migrations(name) VALUES('0082_add_api_key_sha256.sql');

-- 0083_add_message_has_unsubscribe.sql
ALTER TABLE `messages` ADD `has_unsubscribe` integer DEFAULT false NOT NULL;
INSERT INTO d1_migrations(name) VALUES('0083_add_message_has_unsubscribe.sql');

-- 0084_add_email_branding.sql
ALTER TABLE `app_settings` ADD `email_branding` text;
INSERT INTO d1_migrations(name) VALUES('0084_add_email_branding.sql');

-- 0085_mobile_fcm_push.sql
ALTER TABLE `push_devices` ADD `session_id` text REFERENCES `sessions`(`id`) ON DELETE cascade;
CREATE INDEX `push_devices_session_idx` ON `push_devices` (`session_id`);
INSERT INTO d1_migrations(name) VALUES('0085_mobile_fcm_push.sql');

-- 0086_add_campaigns.sql
CREATE TABLE `campaigns` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`mailbox_id` text NOT NULL,
	`from_address` text NOT NULL,
	`name` text NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`subject_template` text NOT NULL,
	`body_template` text NOT NULL,
	`settings` text DEFAULT '{}' NOT NULL,
	`total` integer DEFAULT 0 NOT NULL,
	`sent` integer DEFAULT 0 NOT NULL,
	`failed` integer DEFAULT 0 NOT NULL,
	`skipped` integer DEFAULT 0 NOT NULL,
	`consecutive_failures` integer DEFAULT 0 NOT NULL,
	`next_send_at` integer,
	`pause_reason` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`started_at` integer,
	`finished_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`mailbox_id`) REFERENCES `mailboxes`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE INDEX `campaigns_user_idx` ON `campaigns` (`user_id`,`created_at`);
CREATE INDEX `campaigns_due_idx` ON `campaigns` (`status`,`next_send_at`);
CREATE TABLE `campaign_recipients` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text NOT NULL,
	`position` integer NOT NULL,
	`email` text NOT NULL,
	`name` text,
	`fields` text DEFAULT '{}' NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`message_id` text,
	`error` text,
	`unsubscribe_token` text NOT NULL,
	`scheduled_for` integer,
	`sent_at` integer,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE INDEX `campaign_recipients_campaign_idx` ON `campaign_recipients` (`campaign_id`,`status`,`position`);
CREATE UNIQUE INDEX `campaign_recipients_token_idx` ON `campaign_recipients` (`unsubscribe_token`);
CREATE TABLE `campaign_suppressions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`email` text NOT NULL,
	`reason` text DEFAULT 'unsubscribed' NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE UNIQUE INDEX `campaign_suppressions_user_email_idx` ON `campaign_suppressions` (`user_id`,`email`);
INSERT INTO d1_migrations(name) VALUES('0086_add_campaigns.sql');

-- 0087_sending_overflow.sql
ALTER TABLE `app_settings` ADD `sending_overflow` text;
CREATE TABLE `sending_provider_usage` (
	`id` text PRIMARY KEY NOT NULL,
	`provider` text NOT NULL,
	`day` text NOT NULL,
	`sent` integer DEFAULT 0 NOT NULL,
	`exhausted_at` integer,
	`updated_at` integer NOT NULL
);
INSERT INTO d1_migrations(name) VALUES('0087_sending_overflow.sql');

-- 0088_oauth_codes.sql
CREATE TABLE `oauth_codes` (
	`id` text PRIMARY KEY NOT NULL,
	`code_hash` text NOT NULL,
	`client_id` text NOT NULL,
	`client_name` text NOT NULL,
	`redirect_uri` text NOT NULL,
	`code_challenge` text NOT NULL,
	`user_id` text NOT NULL,
	`scopes` text NOT NULL,
	`mailbox_ids` text NOT NULL,
	`expires_at` integer NOT NULL,
	`used_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE UNIQUE INDEX `oauth_codes_code_hash_unique` ON `oauth_codes` (`code_hash`);
INSERT INTO d1_migrations(name) VALUES('0088_oauth_codes.sql');

-- 0089_rename_to_mailos.sql
UPDATE app_settings SET app_name = 'MailOS' WHERE app_name = 'Mailflare';
INSERT INTO d1_migrations(name) VALUES('0089_rename_to_mailos.sql');

-- 0090_license_proof.sql
ALTER TABLE `license_settings` ADD `license_proof` text;
INSERT INTO d1_migrations(name) VALUES('0090_license_proof.sql');

-- 0091_contact_book.sql
ALTER TABLE `contacts` ADD `phone` text;
ALTER TABLE `contacts` ADD `company` text;
ALTER TABLE `contacts` ADD `notes` text;
ALTER TABLE `contacts` ADD `origin` text;
ALTER TABLE `contacts` ADD `external_id` text;
ALTER TABLE `contacts` ADD `updated_at` integer;
CREATE TABLE `contact_tags` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`name_key` text NOT NULL,
	`style` text DEFAULT 'default' NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE UNIQUE INDEX `contact_tags_user_name_idx` ON `contact_tags` (`user_id`,`name_key`);
CREATE TABLE `contact_tag_links` (
	`contact_id` text NOT NULL,
	`tag_id` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`contact_id`) REFERENCES `contacts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`tag_id`) REFERENCES `contact_tags`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE UNIQUE INDEX `contact_tag_links_contact_tag_idx` ON `contact_tag_links` (`contact_id`,`tag_id`);
CREATE INDEX `contact_tag_links_tag_idx` ON `contact_tag_links` (`tag_id`);
CREATE TABLE `contact_lists` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`name_key` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE UNIQUE INDEX `contact_lists_user_name_idx` ON `contact_lists` (`user_id`,`name_key`);
CREATE TABLE `contact_list_members` (
	`list_id` text NOT NULL,
	`contact_id` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`list_id`) REFERENCES `contact_lists`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`contact_id`) REFERENCES `contacts`(`id`) ON UPDATE no action ON DELETE cascade
);
CREATE UNIQUE INDEX `contact_list_members_list_contact_idx` ON `contact_list_members` (`list_id`,`contact_id`);
CREATE INDEX `contact_list_members_contact_idx` ON `contact_list_members` (`contact_id`);
INSERT INTO d1_migrations(name) VALUES('0091_contact_book.sql');

-- 0092_license_key.sql
ALTER TABLE `license_settings` ADD `license_key_encrypted` text;
INSERT INTO d1_migrations(name) VALUES('0092_license_key.sql');
