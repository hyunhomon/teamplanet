CREATE TABLE `course_schedules` (
	`course_id` text PRIMARY KEY NOT NULL,
	`days` integer NOT NULL,
	`start_minute` integer NOT NULL,
	`end_minute` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`course_id`) REFERENCES `courses`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "course_schedule_days" CHECK("course_schedules"."days" BETWEEN 1 AND 127),
	CONSTRAINT "course_schedule_window" CHECK("course_schedules"."start_minute" >= 540 AND "course_schedules"."end_minute" <= 1320 AND "course_schedules"."start_minute" < "course_schedules"."end_minute"
    AND "course_schedules"."start_minute" % 30 = 0 AND "course_schedules"."end_minute" % 30 = 0)
);
