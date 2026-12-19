CREATE TABLE IF NOT EXISTS `config_additions` (
	`kind` text NOT NULL,
	`id` text NOT NULL,
	`definition` text NOT NULL,
	PRIMARY KEY(`kind`, `id`)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`workflow_id` text NOT NULL,
	`workflow_json` text NOT NULL,
	`source` text NOT NULL,
	`input_json` text NOT NULL,
	`dedup_key` text,
	`status` text NOT NULL,
	`thread_id` text,
	`pending_prompt` text NOT NULL,
	`step_count` integer DEFAULT 0 NOT NULL,
	`active_ms` integer DEFAULT 0 NOT NULL,
	`started_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`summary` text,
	`question` text,
	`error` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `jobs_dedup_key_unique` ON `jobs` (`dedup_key`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `jobs_status` ON `jobs` (`status`,`created_at`);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `schedules` (
	`id` text PRIMARY KEY NOT NULL,
	`definition` text NOT NULL,
	`next_due` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `steps` (
	`job_id` text NOT NULL,
	`number` integer NOT NULL,
	`prompt` text NOT NULL,
	`decision_json` text,
	`error` text,
	`started_at` integer NOT NULL,
	`finished_at` integer,
	PRIMARY KEY(`job_id`, `number`),
	FOREIGN KEY (`job_id`) REFERENCES `jobs`(`id`) ON UPDATE no action ON DELETE no action
);
