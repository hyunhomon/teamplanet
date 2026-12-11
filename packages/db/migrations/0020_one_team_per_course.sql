CREATE UNIQUE INDEX `team_members_course_student_unique` ON `team_members` (`course_id`,`student_id`);--> statement-breakpoint
-- A withdrawal erases the student's messages in every team the consent has been in (consent_history), not only the
-- team it sits in now: a move carries the consent row to the new team, but earlier teams keep collected messages.
DROP TRIGGER consent_data_update;--> statement-breakpoint
CREATE TRIGGER consent_data_update AFTER UPDATE ON consents BEGIN
 UPDATE team_data_versions SET epoch = epoch + 1, reason = 'consent_changed', updated_at = NEW.recorded_at WHERE team_id = NEW.team_id;
 UPDATE message_refs SET content_hash = NULL, user_id = NULL, thread_ts = NULL, deleted_at = COALESCE(deleted_at, NEW.recorded_at), updated_at = NEW.recorded_at
 WHERE team_id IN (SELECT NEW.team_id UNION SELECT team_id FROM consent_history WHERE student_id = NEW.student_id)
 AND user_id IN (SELECT slack_user_id FROM student_slack_mappings WHERE student_id = NEW.student_id)
 AND NEW.status <> 'granted';
 END;
