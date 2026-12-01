DROP INDEX `workspaces_single_pilot`;--> statement-breakpoint
ALTER TABLE `auth_challenges` ADD `permits_signup` integer DEFAULT false NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `slack_installations_professor_unique` ON `slack_installations` (`installed_by_professor_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `teams_channel_unique` ON `teams` (`channel_id`);