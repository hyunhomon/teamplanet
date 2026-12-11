CREATE TABLE `avoid_requests` (
	`access_hash` text NOT NULL,
	`course_id` text NOT NULL,
	`student_id` text NOT NULL,
	PRIMARY KEY(`access_hash`, `student_id`),
	FOREIGN KEY (`access_hash`) REFERENCES `personality_profiles`(`access_hash`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`student_id`,`course_id`) REFERENCES `students`(`id`,`course_id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `personality_profiles` (
	`access_hash` text PRIMARY KEY NOT NULL,
	`course_id` text NOT NULL,
	`extraversion` integer NOT NULL,
	`agreeableness` integer NOT NULL,
	`conscientiousness` integer NOT NULL,
	`neuroticism` integer NOT NULL,
	`openness` integer NOT NULL,
	`submitted_at` integer NOT NULL,
	FOREIGN KEY (`course_id`) REFERENCES `courses`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "personality_profiles_range" CHECK("personality_profiles"."extraversion" BETWEEN 4 AND 20 AND "personality_profiles"."agreeableness" BETWEEN 4 AND 20
    AND "personality_profiles"."conscientiousness" BETWEEN 4 AND 20 AND "personality_profiles"."neuroticism" BETWEEN 4 AND 20 AND "personality_profiles"."openness" BETWEEN 4 AND 20)
);
--> statement-breakpoint
CREATE INDEX `personality_profiles_course` ON `personality_profiles` (`course_id`);