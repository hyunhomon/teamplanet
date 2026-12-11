-- Rebuilding team_members drops it for a moment; triggers that read it must not exist during the rename.
DROP TRIGGER mapping_data_update;--> statement-breakpoint
DROP TRIGGER mapping_data_delete;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_team_members` (
	`team_id` text NOT NULL,
	`student_id` text NOT NULL,
	`course_id` text NOT NULL,
	`workspace_id` text NOT NULL,
	PRIMARY KEY(`team_id`, `student_id`),
	FOREIGN KEY (`team_id`,`course_id`,`workspace_id`) REFERENCES `teams`(`id`,`course_id`,`workspace_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`student_id`,`course_id`) REFERENCES `students`(`id`,`course_id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_team_members`("team_id", "student_id", "course_id", "workspace_id") SELECT "team_id", "student_id", "course_id", "workspace_id" FROM `team_members`;--> statement-breakpoint
DROP TABLE `team_members`;--> statement-breakpoint
ALTER TABLE `__new_team_members` RENAME TO `team_members`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE TRIGGER team_members_data_insert AFTER INSERT ON team_members BEGIN UPDATE team_data_versions SET epoch = epoch + 1, reason = 'scope_changed', updated_at = CAST(unixepoch('subsec') * 1000 AS INTEGER) WHERE team_id = NEW.team_id; END;
--> statement-breakpoint
CREATE TRIGGER team_members_data_update AFTER UPDATE ON team_members BEGIN UPDATE team_data_versions SET epoch = epoch + 1, reason = 'scope_changed', updated_at = CAST(unixepoch('subsec') * 1000 AS INTEGER) WHERE team_id = NEW.team_id; END;
--> statement-breakpoint
CREATE TRIGGER team_members_data_delete AFTER DELETE ON team_members BEGIN UPDATE team_data_versions SET epoch = epoch + 1, reason = 'scope_changed', updated_at = CAST(unixepoch('subsec') * 1000 AS INTEGER) WHERE team_id = OLD.team_id; END;

--> statement-breakpoint
CREATE TRIGGER mapping_data_update AFTER UPDATE ON student_slack_mappings BEGIN
 UPDATE team_data_versions SET epoch = epoch + 1, reason = 'mapping_changed', updated_at = CAST(unixepoch('subsec') * 1000 AS INTEGER)
 WHERE team_id IN (SELECT team_id FROM team_members WHERE student_id IN (OLD.student_id,NEW.student_id)); END;
--> statement-breakpoint
CREATE TRIGGER mapping_data_delete AFTER DELETE ON student_slack_mappings BEGIN
 UPDATE team_data_versions SET epoch = epoch + 1, reason = 'mapping_changed', updated_at = CAST(unixepoch('subsec') * 1000 AS INTEGER)
 WHERE team_id IN (SELECT team_id FROM team_members WHERE student_id = OLD.student_id); END;
--> statement-breakpoint
-- A Slack account can now be linked after placement; that changes which messages belong to the team.
CREATE TRIGGER mapping_data_insert AFTER INSERT ON student_slack_mappings BEGIN
 UPDATE team_data_versions SET epoch = epoch + 1, reason = 'mapping_changed', updated_at = CAST(unixepoch('subsec') * 1000 AS INTEGER)
 WHERE team_id IN (SELECT team_id FROM team_members WHERE student_id = NEW.student_id); END;
