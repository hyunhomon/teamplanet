CREATE TABLE `password_login_attempts` (
	`email_hash` text PRIMARY KEY NOT NULL,
	`attempts` integer NOT NULL,
	`expires_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `password_login_attempts_expiry` ON `password_login_attempts` (`expires_at`);
--> statement-breakpoint
CREATE TABLE `professor_passwords` (
	`professor_id` text PRIMARY KEY NOT NULL,
	`password_hash` text NOT NULL,
	FOREIGN KEY (`professor_id`) REFERENCES `professors`(`id`) ON UPDATE no action ON DELETE cascade
);
