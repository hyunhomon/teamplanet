import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { readMigrationFiles } from "drizzle-orm/migrator";

test("grant-history upgrade preserves legacy confirmation and consent rows without guessing a binding", () => {
  const db = new Database(":memory:"); db.run("PRAGMA foreign_keys = ON");
  try {
    const migrations = readMigrationFiles({ migrationsFolder: `${import.meta.dir}/../packages/db/migrations` });
    const boundary = migrations.findIndex(m => m.sql.some(sql => sql.includes("ADD `consent_history_id`")));
    expect(boundary).toBeGreaterThan(0);
    const apply = (sql: string[]) => db.transaction(() => { for (const statement of sql) db.run(statement.trim()); })();
    for (const migration of migrations.slice(0, boundary)) apply(migration.sql);
    db.run("INSERT INTO professors VALUES ('legacy-prof', 'legacy@example.invalid', 0)");
    db.run("INSERT INTO consents VALUES ('legacy-team', 'legacy-student', 'granted', 'synthetic-policy', 0)");
    db.run(`INSERT INTO consent_confirmations (token_hash, team_id, student_id, version, issued_by_professor_id, created_at, expires_at, confirmed_at)
      VALUES ('synthetic-hash', 'legacy-team', 'legacy-student', 'synthetic-policy', 'legacy-prof', 1, 100, 2)`);
    const before = db.query("SELECT * FROM consent_history").all();
    const courseUpgrade = migrations.findIndex(m => m.sql.some(sql => sql.includes("CREATE TABLE legacy_team_consents")));
    for (const migration of migrations.slice(boundary, courseUpgrade)) apply(migration.sql);
    expect(db.query("SELECT token_hash, confirmed_at, consent_history_id FROM consent_confirmations").get())
      .toEqual({ token_hash: "synthetic-hash", confirmed_at: 2, consent_history_id: null });
    expect(db.query("SELECT * FROM consent_history").all()).toEqual(before);
    db.run("UPDATE consents SET status = 'withdrawn', recorded_at = 3");
    expect(db.query("SELECT status FROM consent_history ORDER BY id").all()).toEqual([{ status: "granted" }, { status: "withdrawn" }]);
    expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);
  } finally { db.close(); }
});

test("course upgrade preserves conflicting legacy grant history and QR while keeping the course withdrawn", () => {
  const db = new Database(":memory:");
  db.run("PRAGMA foreign_keys = ON");
  try {
    const migrations = readMigrationFiles({ migrationsFolder: `${import.meta.dir}/../packages/db/migrations` });
    const courseUpgrade = migrations.findIndex(m => m.sql.some(sql => sql.includes("CREATE TABLE legacy_team_consents")));
    expect(courseUpgrade).toBeGreaterThan(0);
    const apply = (sql: string[]) => db.transaction(() => { for (const statement of sql) db.run(statement.trim()); })();
    for (const migration of migrations.slice(0, courseUpgrade)) apply(migration.sql);
    db.run("INSERT INTO professors VALUES ('p', 'synthetic@example.invalid', 0)");
    db.run("INSERT INTO courses (id, professor_id, name, created_at) VALUES ('c', 'p', 'synthetic course', 0)");
    db.run("INSERT INTO workspaces VALUES ('w', 'TSYNTH', 0)");
    db.run("INSERT INTO teams (id, course_id, workspace_id, channel_id, name) VALUES ('a', 'c', 'w', 'CA', 'synthetic A'), ('b', 'c', 'w', 'CB', 'synthetic B')");
    db.run("INSERT INTO students (id, course_id, display_name, created_at) VALUES ('s', 'c', 'synthetic student', 0)");
    db.run("INSERT INTO slack_users VALUES ('w', 'USYNTH')");
    db.run("INSERT INTO student_slack_mappings VALUES ('s', 'c', 'w', 'USYNTH')");
    db.run("INSERT INTO consents VALUES ('b', 's', 'withdrawn', 'synthetic-policy', 1), ('a', 's', 'granted', 'synthetic-policy', 2)");
    db.run(`INSERT INTO consent_confirmations (token_hash, team_id, student_id, version, issued_by_professor_id, created_at, expires_at, confirmed_at, consent_history_id)
      VALUES ('synthetic-hash', 'a', 's', 'synthetic-policy', 'p', 3, 100, 4, (SELECT id FROM consent_history WHERE status = 'granted'))`);
    db.run(`INSERT INTO message_refs (team_id, channel_id, slack_ts, user_id, revision, content_hash, source, first_seen_at, updated_at)
      VALUES ('a', 'CA', '5.000000', 'USYNTH', '5.000000', 'synthetic-hash', 'history', 5, 5)`);
    const originalHistory = db.query("SELECT * FROM consent_history ORDER BY id").all();
    const originalLinks = db.query("SELECT * FROM consent_confirmations").all();

    for (const migration of migrations.slice(courseUpgrade)) apply(migration.sql);
    expect(db.query("SELECT * FROM consents").get()).toEqual({ course_id: "c", student_id: "s", status: "withdrawn", version: "synthetic-policy", recorded_at: 1, history_id: 1 });
    expect(db.query("SELECT id, team_id, student_id, status, version, recorded_at, course_id FROM consent_history ORDER BY id").all())
      .toEqual(originalHistory.map(row => ({ ...row as object, course_id: "c" })));
    expect(db.query("SELECT k.* FROM consent_confirmations k").all()).toEqual(originalLinks.map(row => ({ ...row as object, course_id: "c" })));
    expect(db.query("SELECT user_id, content_hash, deleted_at FROM message_refs").get()).toEqual({ user_id: null, content_hash: null, deleted_at: 5 });
    expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);
  } finally { db.close(); }
});
