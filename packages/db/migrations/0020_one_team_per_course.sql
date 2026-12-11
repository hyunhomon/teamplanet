CREATE UNIQUE INDEX `team_members_course_student_unique` ON `team_members` (`course_id`,`student_id`);--> statement-breakpoint
-- A withdrawal erases the student's messages in every team the consent has been in (consent_history), not only the
-- team it sits in now: a move carries the consent row to the new team, but earlier teams keep collected messages.
DROP TRIGGER consent_data_update;--> statement-breakpoint
CREATE TRIGGER consent_data_update AFTER UPDATE ON consents BEGIN
 UPDATE team_data_versions SET epoch = epoch + 1, reason = 'consent_changed', updated_at = NEW.recorded_at WHERE team_id = NEW.team_id;
 UPDATE message_refs SET content_hash = NULL, user_id = NULL, thread_ts = NULL, deleted_at = COALESCE(deleted_at, NEW.recorded_at), updated_at = NEW.recorded_at
 WHERE NEW.status <> 'granted'
 AND (team_id = NEW.team_id OR (NEW.status = 'withdrawn' AND team_id IN (SELECT team_id FROM consent_history WHERE student_id = NEW.student_id)))
 AND EXISTS (SELECT 1 FROM teams t JOIN student_slack_mappings m ON m.course_id = t.course_id AND m.workspace_id = t.workspace_id
   WHERE t.id = message_refs.team_id AND m.student_id = NEW.student_id AND m.slack_user_id = message_refs.user_id);
 UPDATE collection_windows SET ended_at = MAX(NEW.recorded_at, started_at), end_reason = 'consent_changed'
 WHERE NEW.status = 'withdrawn' AND team_id = NEW.team_id AND ended_at IS NULL;
 UPDATE teams SET collection_status = 'paused'
 WHERE NEW.status = 'withdrawn' AND id = NEW.team_id AND collection_status = 'active';
 END;
--> statement-breakpoint
-- A withdrawal can be the first row for the current team. Apply the same historical cleanup on insert.
CREATE TRIGGER consent_withdrawal_insert AFTER INSERT ON consents WHEN NEW.status = 'withdrawn' BEGIN
 UPDATE message_refs SET content_hash = NULL, user_id = NULL, thread_ts = NULL, deleted_at = COALESCE(deleted_at, NEW.recorded_at), updated_at = NEW.recorded_at
 WHERE (team_id = NEW.team_id OR team_id IN (SELECT team_id FROM consent_history WHERE student_id = NEW.student_id))
 AND EXISTS (SELECT 1 FROM teams t JOIN student_slack_mappings m ON m.course_id = t.course_id AND m.workspace_id = t.workspace_id
   WHERE t.id = message_refs.team_id AND m.student_id = NEW.student_id AND m.slack_user_id = message_refs.user_id);
 UPDATE collection_windows SET ended_at = MAX(NEW.recorded_at, started_at), end_reason = 'consent_changed'
 WHERE team_id = NEW.team_id AND ended_at IS NULL;
 UPDATE teams SET collection_status = 'paused' WHERE id = NEW.team_id AND collection_status = 'active';
 END;
