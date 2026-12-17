UPDATE app_settings SET app_name = 'MailOS' WHERE app_name = 'Mailflare';--> statement-breakpoint
ALTER TABLE app_settings ALTER COLUMN app_name SET DEFAULT ('MailOS');
