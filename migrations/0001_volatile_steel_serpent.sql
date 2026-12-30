CREATE INDEX `sessions_count_date_idx` ON `sessions` (`count_date`,`message_count`);--> statement-breakpoint
CREATE INDEX `sessions_last_seen_idx` ON `sessions` (`last_seen_at`);--> statement-breakpoint
ALTER TABLE `sessions` DROP COLUMN `turnstile_ok`;