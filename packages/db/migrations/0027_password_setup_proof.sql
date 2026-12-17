ALTER TABLE `auth_challenges` ADD `password_setup_hash` text;
--> statement-breakpoint
ALTER TABLE `auth_challenges` ADD `password_setup_purpose` text;
--> statement-breakpoint
CREATE UNIQUE INDEX `auth_challenges_password_setup` ON `auth_challenges` (`password_setup_hash`);
