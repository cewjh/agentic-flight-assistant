CREATE TABLE `kb_documents` (
	`key` text PRIMARY KEY NOT NULL,
	`ai_search_id` text,
	`title` text NOT NULL,
	`summary` text NOT NULL,
	`content_hash` text NOT NULL,
	`source` text NOT NULL,
	`status` text NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "kb_documents_source_check" CHECK("kb_documents"."source" in ('repo', 'upload')),
	CONSTRAINT "kb_documents_status_check" CHECK("kb_documents"."status" in ('ready', 'indexing', 'failed'))
);
--> statement-breakpoint
CREATE INDEX `kb_documents_status_idx` ON `kb_documents` (`status`,`source`,`key`);