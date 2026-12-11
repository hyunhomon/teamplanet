-- Copy first so rebuilding the schema cannot fire consent withdrawal or history triggers.
DROP TRIGGER consents_audit_insert;
--> statement-breakpoint
DROP TRIGGER consents_audit_update;
--> statement-breakpoint
DROP TRIGGER consent_data_insert;
--> statement-breakpoint
DROP TRIGGER consent_data_update;
--> statement-breakpoint
DROP TRIGGER consent_data_delete;
--> statement-breakpoint
DROP TRIGGER consent_withdrawal_insert;
--> statement-breakpoint
DROP TRIGGER confirmation_data_update;
--> statement-breakpoint
DROP TRIGGER confirmation_data_delete;
--> statement-breakpoint
CREATE TABLE __course_consent_sequence AS SELECT seq FROM sqlite_sequence WHERE name = 'consent_history';
--> statement-breakpoint
CREATE TABLE __course_consent_evidence AS SELECT * FROM consent_evidence;
--> statement-breakpoint
CREATE TABLE __course_consent_links AS SELECT k.*, s.course_id
 FROM consent_confirmations k LEFT JOIN teams t ON t.id = k.team_id
 LEFT JOIN students s ON s.id = k.student_id AND s.course_id = t.course_id;
--> statement-breakpoint
DROP TABLE consent_evidence;
--> statement-breakpoint
DROP TABLE consent_confirmations;
--> statement-breakpoint
CREATE TABLE __new_consent_history (
 id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, team_id TEXT, student_id TEXT NOT NULL,
 status TEXT NOT NULL, version TEXT NOT NULL, recorded_at INTEGER NOT NULL, course_id TEXT
);
--> statement-breakpoint
INSERT INTO __new_consent_history (id, team_id, student_id, status, version, recorded_at, course_id)
 SELECT h.id, h.team_id, h.student_id, h.status, h.version, h.recorded_at, s.course_id
 FROM consent_history h LEFT JOIN teams t ON t.id = h.team_id
 LEFT JOIN students s ON s.id = h.student_id AND s.course_id = t.course_id;
--> statement-breakpoint
DROP TABLE consent_history;
--> statement-breakpoint
ALTER TABLE __new_consent_history RENAME TO consent_history;
--> statement-breakpoint
UPDATE sqlite_sequence SET seq = MAX(seq, COALESCE((SELECT seq FROM __course_consent_sequence), 0)) WHERE name = 'consent_history';
--> statement-breakpoint
INSERT INTO sqlite_sequence (name, seq)
 SELECT 'consent_history', seq FROM __course_consent_sequence WHERE NOT EXISTS (SELECT 1 FROM sqlite_sequence WHERE name = 'consent_history');
--> statement-breakpoint
DROP TABLE __course_consent_sequence;
--> statement-breakpoint
CREATE INDEX consent_history_course_student ON consent_history (course_id, student_id);
--> statement-breakpoint
CREATE TABLE consent_evidence (
 history_id INTEGER PRIMARY KEY NOT NULL REFERENCES consent_history(id),
 actor_professor_id TEXT NOT NULL REFERENCES professors(id), evidence_ref TEXT
);
--> statement-breakpoint
INSERT INTO consent_evidence SELECT * FROM __course_consent_evidence;
--> statement-breakpoint
DROP TABLE __course_consent_evidence;
--> statement-breakpoint
CREATE TABLE consent_confirmations (
 token_hash TEXT PRIMARY KEY, team_id TEXT, student_id TEXT NOT NULL, version TEXT NOT NULL,
 issued_by_professor_id TEXT NOT NULL REFERENCES professors(id), created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
 confirmed_at INTEGER, consent_history_id INTEGER REFERENCES consent_history(id), course_id TEXT
);
--> statement-breakpoint
INSERT INTO consent_confirmations (token_hash, team_id, student_id, version, issued_by_professor_id, created_at, expires_at, confirmed_at, consent_history_id, course_id)
 SELECT token_hash, team_id, student_id, version, issued_by_professor_id, created_at, expires_at, confirmed_at, consent_history_id, course_id
 FROM __course_consent_links;
--> statement-breakpoint
DROP TABLE __course_consent_links;
--> statement-breakpoint
CREATE INDEX consent_confirmations_student ON consent_confirmations (course_id, student_id);
--> statement-breakpoint
CREATE TABLE legacy_team_consents (
 team_id TEXT NOT NULL, student_id TEXT NOT NULL, status TEXT NOT NULL, version TEXT NOT NULL,
 recorded_at INTEGER NOT NULL, PRIMARY KEY (team_id, student_id)
);
--> statement-breakpoint
INSERT INTO legacy_team_consents
 SELECT x.* FROM consents x LEFT JOIN teams t ON t.id = x.team_id
 LEFT JOIN students s ON s.id = x.student_id AND s.course_id = t.course_id
 WHERE s.id IS NULL;
--> statement-breakpoint
CREATE TABLE __new_consents (
 course_id TEXT NOT NULL, student_id TEXT NOT NULL, status TEXT NOT NULL, version TEXT NOT NULL,
 recorded_at INTEGER NOT NULL, history_id INTEGER, PRIMARY KEY (course_id, student_id),
 FOREIGN KEY (student_id, course_id) REFERENCES students(id, course_id)
);
--> statement-breakpoint
-- If legacy teams disagree, any current non-grant wins. Every original history row and link remains intact.
WITH candidates AS (
 SELECT t.course_id, x.student_id, x.status, x.version, x.recorded_at,
   (SELECT MAX(h.id) FROM consent_history h WHERE h.course_id = t.course_id AND h.team_id = x.team_id
      AND h.student_id = x.student_id AND h.status = x.status AND h.version = x.version AND h.recorded_at = x.recorded_at) AS history_id
 FROM consents x JOIN teams t ON t.id = x.team_id JOIN students s ON s.id = x.student_id AND s.course_id = t.course_id
), ranked AS (
 SELECT *, ROW_NUMBER() OVER (PARTITION BY course_id, student_id ORDER BY (status = 'granted'), recorded_at DESC, history_id DESC) AS n
 FROM candidates
)
INSERT INTO __new_consents (course_id, student_id, status, version, recorded_at, history_id)
 SELECT course_id, student_id, status, version, recorded_at, history_id FROM ranked WHERE n = 1;
--> statement-breakpoint
-- A conflicting legacy grant may have collected references before the course-level denial took effect.
UPDATE message_refs SET content_hash = NULL, user_id = NULL, thread_ts = NULL,
 deleted_at = COALESCE(deleted_at, updated_at)
 WHERE EXISTS (SELECT 1 FROM teams t
   JOIN student_slack_mappings m ON m.course_id = t.course_id AND m.workspace_id = t.workspace_id
   JOIN __new_consents n ON n.course_id = t.course_id AND n.student_id = m.student_id
   WHERE t.id = message_refs.team_id AND m.slack_user_id = message_refs.user_id AND n.status <> 'granted'
     AND EXISTS (SELECT 1 FROM consents x JOIN teams old_team ON old_team.id = x.team_id
       WHERE old_team.course_id = n.course_id AND x.student_id = n.student_id AND x.status = 'granted'));
--> statement-breakpoint
DROP TABLE consents;
--> statement-breakpoint
ALTER TABLE __new_consents RENAME TO consents;
--> statement-breakpoint
CREATE TRIGGER consents_audit_insert AFTER INSERT ON consents BEGIN
 INSERT INTO consent_history (team_id, student_id, status, version, recorded_at, course_id)
 VALUES ((SELECT team_id FROM team_members WHERE course_id = NEW.course_id AND student_id = NEW.student_id),
   NEW.student_id, NEW.status, NEW.version, NEW.recorded_at, NEW.course_id);
 UPDATE consents SET history_id = last_insert_rowid() WHERE course_id = NEW.course_id AND student_id = NEW.student_id;
END;
--> statement-breakpoint
CREATE TRIGGER consents_audit_update AFTER UPDATE OF status, version, recorded_at ON consents BEGIN
 INSERT INTO consent_history (team_id, student_id, status, version, recorded_at, course_id)
 VALUES ((SELECT team_id FROM team_members WHERE course_id = NEW.course_id AND student_id = NEW.student_id),
   NEW.student_id, NEW.status, NEW.version, NEW.recorded_at, NEW.course_id);
 UPDATE consents SET history_id = last_insert_rowid() WHERE course_id = NEW.course_id AND student_id = NEW.student_id;
END;
--> statement-breakpoint
-- Scope cleanup by course and the workspace's mapped account, including former teams with retained references.
CREATE TRIGGER consent_data_changed AFTER INSERT ON consent_history WHEN NEW.course_id IS NOT NULL BEGIN
 UPDATE team_data_versions SET epoch = epoch + 1, reason = 'consent_changed', updated_at = NEW.recorded_at WHERE team_id = NEW.team_id;
 UPDATE message_refs SET content_hash = NULL, user_id = NULL, thread_ts = NULL, deleted_at = COALESCE(deleted_at, NEW.recorded_at), updated_at = NEW.recorded_at
 WHERE NEW.status <> 'granted' AND EXISTS (SELECT 1 FROM teams t JOIN student_slack_mappings m
   ON m.course_id = t.course_id AND m.workspace_id = t.workspace_id
   WHERE t.id = message_refs.team_id AND t.course_id = NEW.course_id AND m.student_id = NEW.student_id AND m.slack_user_id = message_refs.user_id);
 UPDATE collection_windows SET ended_at = MAX(NEW.recorded_at, started_at), end_reason = 'consent_changed'
 WHERE NEW.status IN ('withdrawn', 'declined') AND team_id = NEW.team_id AND ended_at IS NULL;
 UPDATE teams SET collection_status = 'paused'
 WHERE NEW.status IN ('withdrawn', 'declined') AND id = NEW.team_id AND collection_status = 'active';
END;
--> statement-breakpoint
CREATE TRIGGER consent_data_delete AFTER DELETE ON consents BEGIN
 UPDATE team_data_versions SET epoch = epoch + 1, reason = 'consent_changed', updated_at = CAST(unixepoch('subsec') * 1000 AS INTEGER)
 WHERE purged_at IS NULL AND team_id IN (SELECT team_id FROM team_members WHERE course_id = OLD.course_id AND student_id = OLD.student_id);
 UPDATE message_refs SET content_hash = NULL, user_id = NULL, thread_ts = NULL,
   deleted_at = COALESCE(deleted_at, CAST(unixepoch('subsec') * 1000 AS INTEGER)), updated_at = CAST(unixepoch('subsec') * 1000 AS INTEGER)
 WHERE EXISTS (SELECT 1 FROM teams t JOIN student_slack_mappings m ON m.course_id = t.course_id AND m.workspace_id = t.workspace_id
   WHERE t.id = message_refs.team_id AND t.course_id = OLD.course_id AND m.student_id = OLD.student_id AND m.slack_user_id = message_refs.user_id);
END;
--> statement-breakpoint
CREATE TRIGGER confirmation_data_update AFTER UPDATE OF confirmed_at, consent_history_id ON consent_confirmations
 WHEN NEW.confirmed_at IS NOT OLD.confirmed_at OR NEW.consent_history_id IS NOT OLD.consent_history_id BEGIN
 UPDATE team_data_versions SET epoch = epoch + 1, reason = 'consent_changed', updated_at = COALESCE(NEW.confirmed_at, NEW.created_at)
 WHERE purged_at IS NULL AND team_id IN (SELECT team_id FROM team_members WHERE course_id = NEW.course_id AND student_id = NEW.student_id);
END;
--> statement-breakpoint
CREATE TRIGGER confirmation_data_delete AFTER DELETE ON consent_confirmations BEGIN
 UPDATE team_data_versions SET epoch = epoch + 1, reason = 'consent_changed', updated_at = CAST(unixepoch('subsec') * 1000 AS INTEGER)
 WHERE purged_at IS NULL AND team_id IN (SELECT team_id FROM team_members WHERE course_id = OLD.course_id AND student_id = OLD.student_id);
END;
