CREATE TABLE `action_receipts` (
	`pending_action_id` text PRIMARY KEY NOT NULL,
	`booking_id` text NOT NULL,
	`booking_version` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`pending_action_id`) REFERENCES `pending_actions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `action_receipts_booking_version_unique` ON `action_receipts` (`booking_id`,`booking_version`);--> statement-breakpoint
CREATE TABLE `admin_login_attempts` (
	`ip_hash` text NOT NULL,
	`attempted_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `admin_login_attempts_ip_idx` ON `admin_login_attempts` (`ip_hash`,`attempted_at`);--> statement-breakpoint
CREATE TABLE `app_settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `bookings` (
	`id` text PRIMARY KEY NOT NULL,
	`code` text NOT NULL,
	`session_id` text NOT NULL,
	`flight_id` text NOT NULL,
	`passenger_name` text NOT NULL,
	`fare_type` text NOT NULL,
	`price_paid` integer NOT NULL,
	`status` text NOT NULL,
	`holds_seat` integer NOT NULL,
	`version` integer NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `sessions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`flight_id`) REFERENCES `flights`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "bookings_fare_check" CHECK("bookings"."fare_type" in ('basic', 'flex')),
	CONSTRAINT "bookings_status_check" CHECK("bookings"."status" in ('active', 'cancelled'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `bookings_code_unique` ON `bookings` (`code`);--> statement-breakpoint
CREATE INDEX `bookings_session_idx` ON `bookings` (`session_id`);--> statement-breakpoint
CREATE TABLE `flight_schedules` (
	`flight_number` text PRIMARY KEY NOT NULL,
	`origin` text NOT NULL,
	`destination` text NOT NULL,
	`departure_time` text NOT NULL,
	`duration_min` integer NOT NULL,
	`weekdays` text NOT NULL,
	`base_price` integer NOT NULL,
	`capacity` integer NOT NULL,
	`demo_delay_min` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE INDEX `flight_schedules_route_idx` ON `flight_schedules` (`origin`,`destination`);--> statement-breakpoint
CREATE TABLE `flights` (
	`id` text PRIMARY KEY NOT NULL,
	`flight_number` text NOT NULL,
	`departs_at` integer NOT NULL,
	`arrives_at` integer NOT NULL,
	`status` text NOT NULL,
	`delay_min` integer NOT NULL,
	`price_basic` integer NOT NULL,
	`price_flex` integer NOT NULL,
	`seats_left` integer NOT NULL,
	FOREIGN KEY (`flight_number`) REFERENCES `flight_schedules`(`flight_number`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "flights_status_check" CHECK("flights"."status" in ('scheduled', 'cancelled')),
	CONSTRAINT "flights_seats_check" CHECK("flights"."seats_left" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `flights_number_departure_unique` ON `flights` (`flight_number`,`departs_at`);--> statement-breakpoint
CREATE TABLE `pending_actions` (
	`id` text PRIMARY KEY NOT NULL,
	`tool_call_id` text NOT NULL,
	`session_id` text NOT NULL,
	`kind` text NOT NULL,
	`args_json` text NOT NULL,
	`booking_id` text,
	`booking_version` integer,
	`flight_id` text,
	`amount` integer NOT NULL,
	`status` text NOT NULL,
	`expires_at` integer NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `sessions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`booking_id`) REFERENCES `bookings`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`flight_id`) REFERENCES `flights`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "pending_actions_kind_check" CHECK("pending_actions"."kind" in ('book', 'cancel', 'change')),
	CONSTRAINT "pending_actions_status_check" CHECK("pending_actions"."status" in ('pending', 'committed', 'rejected'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `pending_actions_tool_call_id_unique` ON `pending_actions` (`tool_call_id`);--> statement-breakpoint
CREATE INDEX `pending_actions_session_idx` ON `pending_actions` (`session_id`);--> statement-breakpoint
CREATE INDEX `pending_actions_booking_idx` ON `pending_actions` (`booking_id`);--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`token_hash` text NOT NULL,
	`turnstile_ok` integer DEFAULT false NOT NULL,
	`message_count` integer DEFAULT 0 NOT NULL,
	`count_date` text,
	`created_at` integer NOT NULL,
	`last_seen_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sessions_token_hash_unique` ON `sessions` (`token_hash`);--> statement-breakpoint
CREATE TABLE `tool_events` (
	`session_id` text NOT NULL,
	`tool` text NOT NULL,
	`ok` integer NOT NULL,
	`code` text,
	`duration_ms` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `sessions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `tool_events_session_idx` ON `tool_events` (`session_id`);--> statement-breakpoint
CREATE INDEX `tool_events_created_idx` ON `tool_events` (`created_at`);