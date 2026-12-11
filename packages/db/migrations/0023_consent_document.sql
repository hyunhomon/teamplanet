CREATE TABLE `consent_document_deletions` (
	`object_key` text PRIMARY KEY NOT NULL,
	`requested_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `consent_documents` (
	`id` text PRIMARY KEY NOT NULL,
	`course_id` text NOT NULL,
	`object_key` text NOT NULL,
	`file_name` text NOT NULL,
	`size` integer NOT NULL,
	`uploaded_by` text NOT NULL,
	`uploaded_at` integer NOT NULL,
	FOREIGN KEY (`course_id`) REFERENCES `courses`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`uploaded_by`) REFERENCES `professors`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `consent_documents_object_key_unique` ON `consent_documents` (`object_key`);--> statement-breakpoint
CREATE INDEX `consent_documents_course` ON `consent_documents` (`course_id`);--> statement-breakpoint
ALTER TABLE `student_registrations` ADD `access_hash` text;--> statement-breakpoint
ALTER TABLE `students` ADD `access_hash` text;--> statement-breakpoint
CREATE UNIQUE INDEX `students_access_hash_unique` ON `students` (`access_hash`);--> statement-breakpoint
-- #94: one paper form for every course, named "test". Courses that already use another approved version keep it.
INSERT INTO `consent_policies` (`version`, `notice_confirmed_at`, `approved_by`) VALUES ('test', 0, 'teamplanet') ON CONFLICT DO NOTHING;
