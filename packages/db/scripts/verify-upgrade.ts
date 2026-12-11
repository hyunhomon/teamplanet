import { deepStrictEqual, rejects } from "node:assert";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import * as f from "../../contracts/src/fixtures";

// Isolated local D1 only. No production config, remote flags or credentials needed.
const root = resolve(import.meta.dir, "../../..");
const cache = join(root, "node_modules/.cache");
mkdirSync(cache, { recursive: true });
const runDir = mkdtempSync(join(cache, "contracts-d1-upgrade-"));
const legacyDir = join(runDir, "legacy-migrations");
mkdirSync(legacyDir);
const migrationsDir = resolve(import.meta.dir, "../migrations");
const configPath = join(runDir, "wrangler.json");
const persistPath = join(runDir, "state");
const configure = (migrations: string) => writeFileSync(configPath, JSON.stringify({
  name: "teamplanet-contracts-local-test", compatibility_date: "2026-10-24",
  d1_databases: [{ binding: "DB", database_name: "contracts-local-only", database_id: "00000000-0000-4000-8000-000000000000", migrations_dir: migrations }],
}));

async function wrangler(args: string[]) {
  const child = Bun.spawn(["node", join(root, "node_modules/wrangler/bin/wrangler.js"), ...args,
    "--config", configPath, "--local", "--persist-to", persistPath], {
    cwd: runDir, stdin: "ignore", stdout: "pipe", stderr: "pipe",
    env: { ...process.env, WRANGLER_SEND_METRICS: "false", WRANGLER_LOG_PATH: join(runDir, "wrangler.log") },
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited,
  ]);
  if (code !== 0) throw new Error(`Local Wrangler failed (${code}): ${stdout}\n${stderr}`);
  return stdout;
}
const apply = () => wrangler(["d1", "migrations", "apply", "DB"]);
async function query(sql: string) {
  const results = JSON.parse(await wrangler(["d1", "execute", "DB", "--command", sql, "--json"])) as { results: Record<string, unknown>[] }[];
  return results.map(result => result.results);
}
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;

console.log(`Local D1 verification directory: ${runDir}`);
configure(legacyDir);
copyFileSync(join(migrationsDir, "0000_amused_angel.sql"), join(legacyDir, "0000_amused_angel.sql"));
await apply();
await wrangler(["d1", "execute", "DB", "--file", resolve(import.meta.dir, "../fixtures/legacy-upgrade.sql"), "--json"]);
copyFileSync(join(migrationsDir, "0001_consent_audit.sql"), join(legacyDir, "0001_consent_audit.sql"));
await apply();
await query("UPDATE consents SET status = 'withdrawn', recorded_at = 2000;");
const preserved = ["assessments", "analysis_runs", "evidence_events", "messages", "consents", "consent_history", "workspaces"];
const snapshotSql = preserved.map(table => `SELECT * FROM ${table};`).join("\n");
const before = await query(snapshotSql);
const migrations = readdirSync(migrationsDir).filter(file => /^\d{4}_.*\.sql$/.test(file)).sort();
for (const file of migrations.filter(file => file >= "0002" && file < "0018")) {
  copyFileSync(join(migrationsDir, file), join(legacyDir, file));
}
await apply();
// The pilot limited workspaces until migration 0018 introduced account-specific Slack connections.
await rejects(
  query(`INSERT INTO workspaces VALUES (${quote(f.workspace.id)}, ${quote(f.workspace.slackTeamId)}, 5000);`),
  /UNIQUE constraint failed/,
);
for (const file of migrations.filter(file => file.startsWith("0018_"))) {
  copyFileSync(join(migrationsDir, file), join(legacyDir, file));
}
await apply();
deepStrictEqual(await query(snapshotSql), before);
deepStrictEqual(await query("SELECT course_id FROM teams;"), [[{ course_id: null }]]);
deepStrictEqual(await query("SELECT t.id FROM teams t JOIN courses c ON c.id = t.course_id;"), [[]]);
await query("UPDATE consents SET status = 'granted', version = 'v2', recorded_at = 3000;");
await query("INSERT INTO consents VALUES ('legacy-team', 'another-synthetic-student', 'declined', 'v2', 4000);");
deepStrictEqual(await query("SELECT id, status FROM consent_history ORDER BY recorded_at, id;"), [[
  { id: 1, status: "granted" }, { id: 2, status: "withdrawn" }, { id: 3, status: "granted" }, { id: 4, status: "declined" },
]]);

const sql: string[] = [];
for (const p of f.professors) sql.push(`INSERT INTO professors VALUES (${quote(p.id)}, ${quote(p.email)}, 5000);`);
for (const c of f.courses) sql.push(`INSERT INTO courses (id, professor_id, name, created_at) VALUES (${quote(c.id)}, ${quote(c.professorId)}, ${quote(c.name)}, 5000);`);
for (const t of f.teams) sql.push(`INSERT INTO teams (id, workspace_id, channel_id, name, collection_status, course_id) VALUES (${quote(t.id)}, 'legacy-workspace', ${quote(t.channelId)}, ${quote(t.name)}, 'inactive', ${quote(t.courseId)});`);
for (const s of f.students) sql.push(`INSERT INTO students (id, course_id, display_name, created_at) VALUES (${quote(s.id)}, ${quote(s.courseId)}, ${quote(s.displayName)}, 5000);`);
for (const m of f.members) {
  sql.push(`INSERT INTO slack_users VALUES ('legacy-workspace', ${quote(m.slackUserId)});`);
  sql.push(`INSERT INTO student_slack_mappings VALUES (${quote(m.studentId)}, ${quote(m.courseId)}, 'legacy-workspace', ${quote(m.slackUserId)});`);
  sql.push(`INSERT INTO team_members VALUES (${quote(m.teamId)}, ${quote(m.studentId)}, ${quote(m.courseId)}, 'legacy-workspace');`);
}
const ownershipSeed = join(runDir, "ownership-seed.sql");
writeFileSync(ownershipSeed, sql.join("\n"));
await wrangler(["d1", "execute", "DB", "--file", ownershipSeed, "--json"]);
const member = f.members[0]!;
await query(`INSERT INTO consents (team_id, student_id, status, version, recorded_at)
  VALUES (${quote(member.teamId)}, ${quote(member.studentId)}, 'granted', 'synthetic-v1', 5001);`);
const [[grant]] = await query(`SELECT id FROM consent_history WHERE student_id = ${quote(member.studentId)};`);
await query(`INSERT INTO consent_evidence VALUES (${Number(grant?.id)}, ${quote(f.professors[0]!.id)}, 'synthetic-form');
  INSERT INTO consent_confirmations (token_hash, team_id, student_id, version, issued_by_professor_id, created_at, expires_at, confirmed_at, consent_history_id)
  VALUES ('synthetic-legacy-qr', ${quote(member.teamId)}, ${quote(member.studentId)}, 'synthetic-v1', ${quote(f.professors[0]!.id)}, 5002, 9000, 5003, ${Number(grant?.id)});`);
const oldMemberships = await query("SELECT * FROM team_members ORDER BY team_id, student_id;");
const auditSql = "SELECT id, team_id, student_id, status, version, recorded_at FROM consent_history ORDER BY id;";
const oldHistory = await query(auditSql);
configure(migrationsDir);
await apply();
deepStrictEqual(await query("SELECT * FROM team_members ORDER BY team_id, student_id;"), oldMemberships);
deepStrictEqual(await query(auditSql), oldHistory);
deepStrictEqual(await query(`SELECT cs.course_id, cs.history_id, k.confirmed_at, e.evidence_ref FROM consents cs
  JOIN consent_confirmations k ON k.course_id = cs.course_id AND k.student_id = cs.student_id AND k.consent_history_id = cs.history_id
  JOIN consent_evidence e ON e.history_id = cs.history_id WHERE k.token_hash = 'synthetic-legacy-qr';`),
[[{ course_id: member.courseId, history_id: grant!.id, confirmed_at: 5003, evidence_ref: "synthetic-form" }]]);
deepStrictEqual(await query("SELECT count(*) AS count FROM legacy_team_consents;"), [[{ count: 2 }]]);
await query(`INSERT INTO teams (id, workspace_id, channel_id, name, course_id)
  VALUES ('upgrade-second-team', 'legacy-workspace', 'CSYNTHUPGRADE', '다른 팀', ${quote(member.courseId)});`);
await rejects(query(`INSERT INTO team_members (team_id, student_id, course_id, workspace_id)
  VALUES ('upgrade-second-team', ${quote(member.studentId)}, ${quote(member.courseId)}, 'legacy-workspace');`), /UNIQUE constraint failed/);
for (const [index, p] of f.professors.entries()) {
  deepStrictEqual(await query(`SELECT t.id AS team_id, tm.student_id FROM teams t JOIN courses c ON c.id = t.course_id JOIN team_members tm ON tm.team_id = t.id WHERE c.professor_id = ${quote(p.id)};`), [[
    { team_id: f.teams[index]!.id, student_id: f.students[index]!.id },
  ]]);
}
deepStrictEqual(await query("PRAGMA foreign_key_check;"), [[]]);
const rubricCourseId = quote(f.courses[0]!.id);
await query(`INSERT INTO course_rubric_settings (course_id, rubric_version, selected_competencies_json, updated_at)
  VALUES (${rubricCourseId}, 'communication-v1', '["clarity"]', 1);`);
await apply(); // Idempotent migration tracking must not duplicate audit triggers/history.
deepStrictEqual(await query(`SELECT rubric_version, selected_competencies_json FROM course_rubric_settings WHERE course_id = ${rubricCourseId};`), [[
  { rubric_version: "communication-v1", selected_competencies_json: '["clarity"]' },
]]);
deepStrictEqual(await query("SELECT count(*) AS count FROM consent_history;"), [[{ count: 5 }]]);
console.log("PASS: local D1 legacy upgrade, evaluation and consent history preservation, one team per course, two-professor ownership, FK check and repeated migration.");
