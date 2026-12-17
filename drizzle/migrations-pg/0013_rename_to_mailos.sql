UPDATE app_settings SET app_name = 'MailOS' WHERE app_name = 'Mailflare';
--> statement-breakpoint
ALTER TABLE app_settings ALTER COLUMN app_name SET DEFAULT 'MailOS';
--> statement-breakpoint
ALTER FUNCTION mailflare_bump_revision(target text) RENAME TO mailos_bump_revision;
--> statement-breakpoint
ALTER FUNCTION mailflare_messages_trashed_at() RENAME TO mailos_messages_trashed_at;
--> statement-breakpoint
ALTER FUNCTION mailflare_messages_changed() RENAME TO mailos_messages_changed;
--> statement-breakpoint
ALTER FUNCTION mailflare_folders_changed() RENAME TO mailos_folders_changed;
--> statement-breakpoint
ALTER FUNCTION mailflare_mailboxes_changed() RENAME TO mailos_mailboxes_changed;
--> statement-breakpoint
ALTER FUNCTION mailflare_aliases_changed() RENAME TO mailos_aliases_changed;
--> statement-breakpoint
ALTER FUNCTION mailflare_passkey_count_insert() RENAME TO mailos_passkey_count_insert;
--> statement-breakpoint
ALTER FUNCTION mailflare_passkey_count_delete() RENAME TO mailos_passkey_count_delete;
--> statement-breakpoint
ALTER FUNCTION mailflare_last_password_update() RENAME TO mailos_last_password_update;
--> statement-breakpoint
ALTER FUNCTION mailflare_require_second_factor_update() RENAME TO mailos_require_second_factor_update;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION mailos_messages_changed() RETURNS trigger AS $$
BEGIN
	IF TG_OP = 'INSERT' THEN
		IF NEW.mailbox_id IS NOT NULL THEN
			PERFORM mailos_bump_revision(NEW.mailbox_id);
			INSERT INTO jmap_changes (mailbox_id, object_type, object_id, thread_id, change)
			VALUES (NEW.mailbox_id, 'email', NEW.id, coalesce(NEW.thread_id, NEW.id), 'created');
		END IF;
	ELSIF TG_OP = 'UPDATE' THEN
		IF NEW.mailbox_id IS NOT NULL THEN
			PERFORM mailos_bump_revision(NEW.mailbox_id);
		END IF;
		IF OLD.mailbox_id IS NOT NULL AND OLD.mailbox_id IS DISTINCT FROM NEW.mailbox_id THEN
			PERFORM mailos_bump_revision(OLD.mailbox_id);
		END IF;
		IF OLD.mailbox_id IS NOT DISTINCT FROM NEW.mailbox_id THEN
			IF NEW.mailbox_id IS NOT NULL THEN
				INSERT INTO jmap_changes (mailbox_id, object_type, object_id, thread_id, change)
				VALUES (NEW.mailbox_id, 'email', NEW.id, coalesce(NEW.thread_id, NEW.id), 'updated');
			END IF;
		ELSE
			IF OLD.mailbox_id IS NOT NULL THEN
				INSERT INTO jmap_changes (mailbox_id, object_type, object_id, thread_id, change)
				VALUES (OLD.mailbox_id, 'email', OLD.id, coalesce(OLD.thread_id, OLD.id), 'destroyed');
			END IF;
			IF NEW.mailbox_id IS NOT NULL THEN
				INSERT INTO jmap_changes (mailbox_id, object_type, object_id, thread_id, change)
				VALUES (NEW.mailbox_id, 'email', NEW.id, coalesce(NEW.thread_id, NEW.id), 'created');
			END IF;
		END IF;
	ELSE
		IF OLD.mailbox_id IS NOT NULL THEN
			PERFORM mailos_bump_revision(OLD.mailbox_id);
			INSERT INTO jmap_changes (mailbox_id, object_type, object_id, thread_id, change)
			VALUES (OLD.mailbox_id, 'email', OLD.id, coalesce(OLD.thread_id, OLD.id), 'destroyed');
		END IF;
	END IF;
	RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION mailos_folders_changed() RETURNS trigger AS $$
BEGIN
	IF TG_OP = 'INSERT' THEN
		PERFORM mailos_bump_revision(NEW.mailbox_id);
		INSERT INTO jmap_changes (mailbox_id, object_type, object_id, change) VALUES (NEW.mailbox_id, 'mailbox', NEW.id, 'created');
	ELSIF TG_OP = 'UPDATE' THEN
		PERFORM mailos_bump_revision(NEW.mailbox_id);
		IF OLD.mailbox_id IS DISTINCT FROM NEW.mailbox_id THEN
			PERFORM mailos_bump_revision(OLD.mailbox_id);
			INSERT INTO jmap_changes (mailbox_id, object_type, object_id, change) VALUES (OLD.mailbox_id, 'mailbox', OLD.id, 'destroyed');
		END IF;
		INSERT INTO jmap_changes (mailbox_id, object_type, object_id, change)
		VALUES (NEW.mailbox_id, 'mailbox', NEW.id, CASE WHEN OLD.mailbox_id IS NOT DISTINCT FROM NEW.mailbox_id THEN 'updated' ELSE 'created' END);
	ELSE
		PERFORM mailos_bump_revision(OLD.mailbox_id);
		INSERT INTO jmap_changes (mailbox_id, object_type, object_id, change) VALUES (OLD.mailbox_id, 'mailbox', OLD.id, 'destroyed');
	END IF;
	RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION mailos_mailboxes_changed() RETURNS trigger AS $$
BEGIN
	PERFORM mailos_bump_revision(NEW.id);
	INSERT INTO jmap_changes (mailbox_id, object_type, object_id, change) VALUES (NEW.id, 'mailbox', NEW.id, 'updated');
	RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION mailos_aliases_changed() RETURNS trigger AS $$
BEGIN
	IF TG_OP IN ('INSERT', 'UPDATE') THEN
		PERFORM mailos_bump_revision(NEW.mailbox_id);
	END IF;
	IF TG_OP = 'DELETE' OR (TG_OP = 'UPDATE' AND OLD.mailbox_id IS DISTINCT FROM NEW.mailbox_id) THEN
		PERFORM mailos_bump_revision(OLD.mailbox_id);
	END IF;
	RETURN NULL;
END;
$$ LANGUAGE plpgsql;
