CREATE TABLE `course_join_codes` (
	`course_id` text PRIMARY KEY NOT NULL,
	`code_hash` text NOT NULL,
	`issued_at` integer NOT NULL,
	`closed_at` integer,
	FOREIGN KEY (`course_id`) REFERENCES `courses`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `course_join_codes_code_hash_unique` ON `course_join_codes` (`code_hash`);--> statement-breakpoint
CREATE TABLE `student_registrations` (
	`id` text PRIMARY KEY NOT NULL,
	`course_id` text NOT NULL,
	`student_number` text NOT NULL,
	`name` text NOT NULL,
	`department` text NOT NULL,
	`grade` integer NOT NULL,
	`slack_email` text NOT NULL,
	`submitted_at` integer NOT NULL,
	FOREIGN KEY (`course_id`) REFERENCES `courses`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `student_registrations_course` ON `student_registrations` (`course_id`);--> statement-breakpoint
ALTER TABLE `students` ADD `student_number` text;--> statement-breakpoint
ALTER TABLE `students` ADD `department` text;--> statement-breakpoint
ALTER TABLE `students` ADD `grade` integer;--> statement-breakpoint
ALTER TABLE `students` ADD `slack_email` text;--> statement-breakpoint
CREATE UNIQUE INDEX `students_course_number_unique` ON `students` (`course_id`,`student_number`);