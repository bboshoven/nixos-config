CREATE TABLE `images` (
	`job_id` text NOT NULL,
	`step_number` integer NOT NULL,
	`position` integer NOT NULL,
	`name` text NOT NULL,
	`data_url` text NOT NULL,
	PRIMARY KEY(`job_id`, `step_number`, `position`),
	FOREIGN KEY (`job_id`) REFERENCES `jobs`(`id`) ON UPDATE no action ON DELETE no action
);
