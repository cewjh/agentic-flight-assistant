CREATE TABLE `conversations` (
	`id` text PRIMARY KEY NOT NULL,
	`session_id` text NOT NULL,
	`message_count` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`last_seen_at` integer NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `sessions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `conversations_session_idx` ON `conversations` (`session_id`);--> statement-breakpoint
CREATE INDEX `conversations_last_seen_idx` ON `conversations` (`last_seen_at`);--> statement-breakpoint
ALTER TABLE `sessions` ADD `active_conversation_id` text;--> statement-breakpoint
ALTER TABLE `tool_events` ADD `conversation_id` text;--> statement-breakpoint
CREATE INDEX `tool_events_conversation_idx` ON `tool_events` (`conversation_id`);