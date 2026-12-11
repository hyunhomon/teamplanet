import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import {
  apiErrorSchema, inviteTeamResponseSchema, studentSchema, teamMemberListResponseSchema, teamMemberSchema, teamMembershipSchema, teamSchema,
} from "@teamplanet/contracts";
import * as fixtures from "@teamplanet/contracts/fixtures";
import { sqliteD1 } from "../../../tests/helpers/d1";
import { authPolicy, sha256 } from "./auth";
import { createApp, type Bindings } from "./index";
import { sealToken } from "./slack";
import { collectionGate, validConsentSql } from "@teamplanet/collection";
import { channelName } from "./teams";

// Synthetic Slack IDs only. The fake Slack answers per method; tests swap handlers to model failures.
const ORIGIN = "https://teamplanet.cloby.co";
const [profA, profB] = fixtures.professors;
const [courseA, courseB] = fixtures.courses;
const WORKSPACE = fixtures.workspace;
const BOT = "USYNTHBOT1";
const CHANNEL = "CSYNTHCH01";
const USER = "USYNTHSTU1";

type Params = Record<string, string>;
let clock: number;
let database: ReturnType<typeof sqliteD1>;
let codes: string[];
let env: Bindings;
let calls: { method: string; params: Params }[];
let slack: Record<string, (params: Params) => Response>;
let app: ReturnType<typeof createApp>;

const json = (body: unknown, init: ResponseInit = {}) => new Response(JSON.stringify(body), init);
const publicChannel = (extra: Record<string, unknown> = {}) => json({
  ok: true, channel: { id: CHANNEL, is_channel: true, is_private: false, is_archived: false, is_im: false, is_mpim: false, is_shared: false, is_ext_shared: false, is_member: true, ...extra },
});

beforeEach(async () => {
  clock = Date.parse("2026-10-28T00:00:00.000Z");
  database = sqliteD1();
  const sql = database.sqlite;
  for (const p of fixtures.professors) sql.run("INSERT INTO professors VALUES (?, ?, ?)", [p.id, p.email, Date.parse(p.createdAt)]);
  for (const c of fixtures.courses) sql.run("INSERT INTO courses (id, professor_id, name, created_at) VALUES (?, ?, ?, 0)", [c.id, c.professorId, c.name]);
  const key = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))));
  sql.run("INSERT INTO workspaces (id, slack_team_id, created_at) VALUES (?, ?, 0)", [WORKSPACE.id, WORKSPACE.slackTeamId]);
  sql.run(`INSERT INTO slack_installations (workspace_id, team_name, app_id, bot_user_id, scopes, token_ciphertext,
    installed_by_slack_user_id, installed_by_professor_id, installed_at) VALUES (?, '합성 파일럿', 'ASYNTH0001', ?, '', ?, 'USYNTHPROF', ?, 0)`,
    [WORKSPACE.id, BOT, await sealToken(key, WORKSPACE.id, "xoxb-synthetic"), profA!.id]);
  codes = [];
  calls = [];
  slack = {
    "conversations.info": () => publicChannel(),
    "conversations.join": () => json({ ok: true }),
    "conversations.create": params => json({ ok: true, channel: { id: "CSYNTHNEW1", name: params.name } }),
    "users.info": params => json({ ok: true, user: { id: params.user, team_id: WORKSPACE.slackTeamId, deleted: false, is_bot: false } }),
    "conversations.members": () => json({ ok: true, members: [BOT, USER], response_metadata: { next_cursor: "" } }),
    "conversations.invite": () => json({ ok: true }),
  };
  app = createApp(
    { now: () => clock, sleep: async () => {}, policy: authPolicy, mailer: () => async mail => { codes.push(mail.code); } },
    async (url, init) => {
      const method = url.replace("https://slack.com/api/", "");
      const params = Object.fromEntries(new URLSearchParams(String(init.body)));
      calls.push({ method, params });
      const handler = slack[method];
      if (!handler) throw new Error(`unexpected Slack call ${method}`);
      return handler(params);
    },
  );
  env = { DB: database.db, SLACK_TOKEN_KEY: key } as Bindings;
});
afterEach(() => database.sqlite.close());

function call(path: string, cookie: string, init: { method?: string; body?: unknown } = {}) {
  return app.request(`${ORIGIN}/v1${path}`, {
    method: init.method ?? "GET",
    headers: { "Content-Type": "application/json", Origin: ORIGIN, Cookie: cookie },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  }, env);
}
async function login(email: string) {
  const headers = { "Content-Type": "application/json", Origin: ORIGIN };
  const request = await app.request(`${ORIGIN}/v1/auth/otp/request`, { method: "POST", headers, body: JSON.stringify({ email }) }, env);
  const { challengeId } = await request.json() as { challengeId: string };
  const verify = await app.request(`${ORIGIN}/v1/auth/otp/verify`, { method: "POST", headers, body: JSON.stringify({ challengeId, code: codes.at(-1) }) }, env);
  clock += authPolicy.resendCooldownMs;
  return verify.headers.get("Set-Cookie")!.split(";")[0]!;
}
const errorOf = async (response: Response) => ({ status: response.status, code: apiErrorSchema.parse(await response.json()).error.code });
const count = (table: string) => (database.sqlite.query(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
const methods = () => calls.map(c => c.method);
const designate = (cookie: string, extra: Record<string, unknown> = {}) =>
  call("/teams", cookie, { method: "POST", body: { courseId: courseA!.id, workspaceId: WORKSPACE.id, channelId: CHANNEL, name: "1조", ...extra } });

async function teamWithStudent(cookie: string) {
  const team = teamSchema.parse(await (await designate(cookie)).json());
  const student = studentSchema.parse(await (await call(`/courses/${courseA!.id}/students`, cookie, { method: "POST", body: { displayName: "합성 학생" } })).json());
  return { team, student };
}
const setMember = (cookie: string, teamId: string, studentId: string, slackUserId = USER) =>
  call(`/teams/${teamId}/members/${studentId}`, cookie, { method: "PUT", body: { workspaceId: WORKSPACE.id, slackUserId } });

test("channel names follow the teamplanet-{course}-{team} template within Slack rules", () => {
  expect(channelName("Database 2026 / 봄", "Team A!")).toBe("teamplanet-database-2026-봄-team-a");
  expect(channelName("  ", "!!!")).toBe("teamplanet-course-team");
  const long = channelName("가".repeat(100), "b");
  expect(long.length).toBeLessThanOrEqual(80);
  expect(long.endsWith("-")).toBe(false);
});

test("designating an existing public channel joins the bot once; retries and duplicates never add a second record", async () => {
  const cookie = await login(profA!.email);
  slack["conversations.info"] = () => publicChannel({ is_member: false });
  const created = await designate(cookie);
  expect(created.status).toBe(201);
  expect(teamSchema.parse(await created.json())).toMatchObject({ channelId: CHANNEL, collectionStatus: "inactive", workspaceId: WORKSPACE.id });
  expect(methods()).toEqual(["conversations.info", "conversations.join"]);

  // Retry and the same channel under another name: 409 before any Slack call.
  expect(await errorOf(await designate(cookie))).toEqual({ status: 409, code: "CONFLICT" });
  expect(await errorOf(await designate(cookie, { name: "2조" }))).toEqual({ status: 409, code: "CONFLICT" });
  expect(methods()).toHaveLength(2);
  expect(count("teams")).toBe(1);

  const list = await (await call("/teams", cookie)).json() as { teams: unknown[] };
  expect(list.teams).toHaveLength(1);
  const cookieB = await login(profB!.email);
  expect(await (await call("/teams", cookieB)).json()).toEqual({ teams: [] });
  expect((await designate(cookieB, { channelId: "CSYNTHCH02", name: "남의 수업" })).status).toBe(404);
});

test("DM, private, archived, shared and missing channels are refused", async () => {
  const cookie = await login(profA!.email);
  expect((await designate(cookie, { channelId: "DSYNTHDM01" })).status).toBe(400);
  for (const extra of [{ is_private: true }, { is_archived: true }, { is_ext_shared: true }, { is_shared: true }, { is_channel: false, is_mpim: true }]) {
    slack["conversations.info"] = () => publicChannel(extra);
    const refused = await designate(cookie);
    expect(apiErrorSchema.parse(await refused.json()).error.issues?.[0]?.path).toEqual(["channelId"]);
  }
  slack["conversations.info"] = () => json({ ok: false, error: "channel_not_found" });
  expect((await designate(cookie)).status).toBe(400);
  expect(await errorOf(await designate(cookie, { workspaceId: "workspace_00000000-0000-4000-8000-0000000000ff" }))).toEqual({ status: 400, code: "VALIDATION_ERROR" });
  expect(count("teams")).toBe(0);
  expect(methods()).not.toContain("conversations.join");
});

test("creating a channel uses the template; name clashes and Slack limits are reported, not hidden", async () => {
  const cookie = await login(profA!.email);
  const noChannel = { channelId: undefined, name: "Team 1" };
  const created = await designate(cookie, noChannel);
  expect(created.status).toBe(201);
  expect(calls[0]).toEqual({ method: "conversations.create", params: { name: channelName(courseA!.name, "Team 1"), is_private: "false" } });
  expect(teamSchema.parse(await created.json()).channelId).toBe("CSYNTHNEW1");

  slack["conversations.create"] = () => json({ ok: false, error: "name_taken" });
  expect(await errorOf(await designate(cookie, { ...noChannel, name: "Team 2" }))).toEqual({ status: 409, code: "CONFLICT" });

  slack["conversations.create"] = () => json({ ok: false, error: "ratelimited" }, { status: 429, headers: { "Retry-After": "7" } });
  const limited = await designate(cookie, { ...noChannel, name: "Team 3" });
  expect(limited.status).toBe(429);
  expect(limited.headers.get("Retry-After")).toBe("7");

  const errors = spyOn(console, "error").mockImplementation(() => {});
  try {
    slack["conversations.create"] = () => { throw new Error("network down"); };
    expect(await errorOf(await designate(cookie, { ...noChannel, name: "Team 4" }))).toEqual({ status: 503, code: "SLACK_UNAVAILABLE" });
    database.sqlite.run("UPDATE slack_installations SET token_ciphertext = NULL, revoked_at = 1");
    expect(await errorOf(await designate(cookie, { ...noChannel, name: "Team 5" }))).toEqual({ status: 503, code: "SLACK_UNAVAILABLE" });
  } finally {
    errors.mockRestore();
  }
  expect(count("teams")).toBe(1);
});

test("students are per owned course and mapping is idempotent, one Slack account per student and course", async () => {
  const cookie = await login(profA!.email);
  const { team, student } = await teamWithStudent(cookie);
  const cookieB = await login(profB!.email);
  expect((await call(`/courses/${courseA!.id}/students`, cookieB)).status).toBe(404);
  expect((await call(`/courses/${courseA!.id}/students`, cookieB, { method: "POST", body: { displayName: "x" } })).status).toBe(404);

  const first = await setMember(cookie, team.id, student.id);
  expect(teamMemberSchema.parse(await first.json())).toEqual({ teamId: team.id, studentId: student.id, courseId: courseA!.id, workspaceId: WORKSPACE.id, slackUserId: USER });
  const lookups = methods().filter(m => m === "users.info").length;
  expect((await setMember(cookie, team.id, student.id)).status).toBe(200);
  expect(methods().filter(m => m === "users.info").length).toBe(lookups); // retry needs no new Slack lookup
  expect([count("student_slack_mappings"), count("team_members")]).toEqual([1, 1]);

  expect(await errorOf(await setMember(cookie, team.id, student.id, "USYNTHSTU2"))).toEqual({ status: 409, code: "CONFLICT" });
  const other = studentSchema.parse(await (await call(`/courses/${courseA!.id}/students`, cookie, { method: "POST", body: { displayName: "다른 학생" } })).json());
  expect(await errorOf(await setMember(cookie, team.id, other.id, USER))).toEqual({ status: 409, code: "CONFLICT" });

  // Accounts that are not active humans of this workspace are refused.
  for (const user of [{ deleted: true }, { is_bot: true }, { team_id: "TSYNTHOTHER" }]) {
    slack["users.info"] = params => json({ ok: true, user: { id: params.user, team_id: WORKSPACE.slackTeamId, deleted: false, is_bot: false, ...user } });
    expect((await setMember(cookie, team.id, other.id, "USYNTHSTU3")).status).toBe(400);
  }
  slack["users.info"] = () => json({ ok: false, error: "user_not_found" });
  expect((await setMember(cookie, team.id, other.id, "USYNTHSTU3")).status).toBe(400);

  expect((await setMember(cookieB, team.id, student.id)).status).toBe(404);
  const members = await (await call(`/teams/${team.id}/members`, cookie)).json() as { members: unknown[] };
  expect(members.members).toHaveLength(1);
  expect((await call(`/teams/${team.id}/members`, cookieB)).status).toBe(404);
});

test("membership is complete only with the bot, every mapped student and no unknown account in the channel", async () => {
  const cookie = await login(profA!.email);
  const { team, student } = await teamWithStudent(cookie);
  const status = async () => teamMembershipSchema.parse(await (await call(`/teams/${team.id}/membership`, cookie)).json());

  expect((await status()).complete).toBe(false); // no mapped students yet
  await setMember(cookie, team.id, student.id);
  calls = [];
  expect(await status()).toEqual({
    teamId: team.id, checkedAt: new Date(clock).toISOString(), botInChannel: true,
    members: [{ studentId: student.id, slackUserId: USER, inChannel: true }], unmappedChannelMembers: [], complete: true,
  });
  expect(methods()).toEqual(["conversations.info", "conversations.members"]); // never history or files

  // A newcomer arrives on the second page.
  slack["conversations.members"] = params => params.cursor
    ? json({ ok: true, members: ["USYNTHNEW1"], response_metadata: { next_cursor: "" } })
    : json({ ok: true, members: [BOT, USER], response_metadata: { next_cursor: "page-2" } });
  expect(await status()).toMatchObject({ unmappedChannelMembers: ["USYNTHNEW1"], complete: false });

  slack["conversations.members"] = () => json({ ok: true, members: [BOT] });
  expect(await status()).toMatchObject({ members: [{ studentId: student.id, slackUserId: USER, inChannel: false }], complete: false });

  slack["conversations.members"] = () => json({ ok: true, members: [BOT, USER] });
  slack["conversations.info"] = () => publicChannel({ is_member: false });
  expect(await status()).toMatchObject({ botInChannel: false, complete: false });

  slack["conversations.info"] = () => json({ ok: false, error: "ratelimited" }, { status: 429 });
  expect((await call(`/teams/${team.id}/membership`, cookie)).status).toBe(429);
  const cookieB = await login(profB!.email);
  expect((await call(`/teams/${team.id}/membership`, cookieB)).status).toBe(404);
});

test("invites never report success they did not get and retries do not invite twice", async () => {
  const cookie = await login(profA!.email);
  const { team, student } = await teamWithStudent(cookie);
  const invite = async (studentId = student.id) => {
    const response = await call(`/teams/${team.id}/invite`, cookie, { method: "POST", body: { studentId } });
    return response.status === 200 ? inviteTeamResponseSchema.parse(await response.json()).status : response.status;
  };

  calls = [];
  expect(await invite()).toBe("manual_invite_required"); // no Slack account yet: the professor invites to the workspace by hand
  expect(calls).toEqual([]);

  await setMember(cookie, team.id, student.id);
  expect(await invite()).toBe("invited");
  expect(calls.at(-1)).toEqual({ method: "conversations.invite", params: { channel: CHANNEL, users: USER } });
  slack["conversations.invite"] = () => json({ ok: false, error: "already_in_channel" });
  expect(await invite()).toBe("already_member");
  slack["conversations.invite"] = () => json({ ok: false, error: "cant_invite" });
  expect(await invite()).toBe("manual_invite_required");
  slack["conversations.invite"] = () => json({ ok: false, error: "not_in_channel" });
  expect(await invite()).toBe(409);
  slack["conversations.invite"] = () => json({ ok: false, error: "ratelimited" }, { status: 429, headers: { "Retry-After": "3" } });
  expect(await invite()).toBe(429);

  // Mapped in the course but not on this team.
  const other = studentSchema.parse(await (await call(`/courses/${courseA!.id}/students`, cookie, { method: "POST", body: { displayName: "다른 학생" } })).json());
  database.sqlite.run("INSERT INTO slack_users VALUES (?, 'USYNTHSTU9')", [WORKSPACE.id]);
  database.sqlite.run("INSERT INTO student_slack_mappings VALUES (?, ?, ?, 'USYNTHSTU9')", [other.id, courseA!.id, WORKSPACE.id]);
  expect(await invite(other.id)).toBe(409);
  expect(await invite(fixtures.students[1]!.id)).toBe(404);

  const audited = database.sqlite.query("SELECT action, target_type, result FROM audit_events WHERE action IN ('team.create', 'student.create', 'team.member_set', 'team.invite') ORDER BY id").all();
  expect(audited.slice(0, 4)).toEqual([
    { action: "team.create", target_type: "team", result: "succeeded" },
    { action: "student.create", target_type: "student", result: "succeeded" },
    { action: "team.invite", target_type: "student", result: "succeeded" },
    { action: "team.member_set", target_type: "student", result: "succeeded" },
  ]);
});

test("a student is placed without a Slack account, linked later on its own, and the team is not complete until then", async () => {
  const cookie = await login(profA!.email);
  const other = await login(profB!.email);
  const { team, student } = await teamWithStudent(cookie);
  const placed = await call(`/teams/${team.id}/members/${student.id}`, cookie, { method: "PUT", body: { workspaceId: WORKSPACE.id } });
  expect(placed.status).toBe(200);
  expect(await placed.json()).toMatchObject({ studentId: student.id, slackUserId: null });
  expect(methods()).not.toContain("users.info");
  expect(teamMemberListResponseSchema.parse(await (await call(`/teams/${team.id}/members`, cookie)).json()).members)
    .toEqual([expect.objectContaining({ studentId: student.id, slackUserId: null })]);
  // The channel holds only the bot and the not-yet-linked student's account, which nobody can be matched to.
  const membership = async () => teamMembershipSchema.parse(await (await call(`/teams/${team.id}/membership`, cookie)).json());
  expect(await membership()).toMatchObject({ members: [], unmappedChannelMembers: [USER], complete: false });
  const q = database.sqlite;
  q.run("INSERT INTO consent_policies VALUES ('synthetic-v1', 0, 'synthetic-operator')");
  q.run("UPDATE courses SET consent_version = 'synthetic-v1', ends_at = ? WHERE id = ?", [clock + 86400000, team.courseId]);
  q.run("INSERT INTO consents (course_id, student_id, status, version, recorded_at) VALUES (?, ?, 'granted', 'synthetic-v1', 1)", [team.courseId, student.id]);
  q.run(`INSERT INTO consent_confirmations (token_hash, team_id, student_id, version, issued_by_professor_id, created_at, expires_at, confirmed_at, consent_history_id, course_id)
    VALUES ('hash', ?, ?, 'synthetic-v1', ?, 1, 9e15, 2, (SELECT MAX(id) FROM consent_history), ?)`, [team.id, student.id, profA!.id, team.courseId]);
  // A confirmed student without a Slack mapping may have moved into a team that was already collecting.
  q.run("UPDATE teams SET collection_status = 'active' WHERE id = ?", [team.id]);
  q.run("INSERT INTO collection_windows (team_id, started_at) VALUES (?, ?)", [team.id, clock]);
  const gate = () => collectionGate(database.db, { teamId: team.id, at: clock, now: clock });
  expect(await gate()).toEqual({ allowed: false, reason: "unknown_participant" });

  const link = (who: string, body: unknown) => call(`/students/${student.id}/slack`, who, { method: "PUT", body });
  expect(await errorOf(await link(other, { workspaceId: WORKSPACE.id, slackUserId: USER }))).toEqual({ status: 404, code: "NOT_FOUND" });
  const linked = await link(cookie, { workspaceId: WORKSPACE.id, slackUserId: USER });
  expect(linked.status).toBe(200);
  expect(await linked.json()).toEqual({ studentId: student.id, workspaceId: WORKSPACE.id, slackUserId: USER });
  expect((await link(cookie, { workspaceId: WORKSPACE.id, slackUserId: USER })).status).toBe(200); // idempotent
  expect(await errorOf(await link(cookie, { workspaceId: WORKSPACE.id, slackUserId: "USYNTHOTHER" }))).toEqual({ status: 409, code: "CONFLICT" });
  expect(await membership()).toMatchObject({ members: [{ studentId: student.id, slackUserId: USER, inChannel: true }], complete: true });
  expect(await gate()).toEqual({ allowed: true });
  expect(database.sqlite.query("SELECT result FROM audit_events WHERE action = 'student.slack_link' ORDER BY id").all())
    .toEqual([{ result: "denied" }, { result: "succeeded" }, { result: "succeeded" }]);
});

test("an owned student can be unassigned and earlier inquiry records remain", async () => {
  const cookie = await login(profA!.email);
  const other = await login(profB!.email);
  const { team, student } = await teamWithStudent(cookie);
  const remove = (who: string) => call(`/teams/${team.id}/members/${student.id}`, who, { method: "DELETE" });
  expect((await setMember(cookie, team.id, student.id)).status).toBe(200);
  expect(await errorOf(await remove(other))).toEqual({ status: 404, code: "NOT_FOUND" });
  const removed = await remove(cookie);
  expect(removed.status).toBe(200);
  expect(await removed.json()).toEqual({ teamId: team.id, studentId: student.id, removed: true });
  expect(count("team_members")).toBe(0);
  expect((await remove(cookie)).status).toBe(200); // already out: nothing to do

  // An existing inquiry ticket stays with the original team after removal.
  expect((await setMember(cookie, team.id, student.id)).status).toBe(200);
  database.sqlite.run("INSERT INTO inquiry_tickets (hash, identity_hash, course_id, team_id, student_id, days, valid_until) VALUES ('h', 'i', ?, ?, ?, 7, 0)",
    [team.courseId, team.id, student.id]);
  expect((await remove(cookie)).status).toBe(200);
  expect(count("team_members")).toBe(0);
  expect(count("inquiry_tickets")).toBe(1);
  expect(await errorOf(await call(`/teams/${team.id}`, cookie, { method: "DELETE" }))).toEqual({ status: 409, code: "CONFLICT" });
  expect(database.sqlite.query("SELECT result FROM audit_events WHERE action = 'team.member_remove' ORDER BY id").all())
    .toEqual([{ result: "denied" }, { result: "succeeded" }, { result: "succeeded" }, { result: "succeeded" }]);
});

test("course consent, original history and the same QR survive a move, unassignment and reassignment", async () => {
  const cookie = await login(profA!.email);
  const { team, student } = await teamWithStudent(cookie);
  const other = teamSchema.parse(await (await designate(cookie, { channelId: "CSYNTHCH02", name: "2조" })).json());
  expect((await setMember(cookie, team.id, student.id)).status).toBe(200);
  const q = database.sqlite;
  q.run("INSERT INTO consent_policies VALUES ('synthetic-v1', 0, 'synthetic-operator')");
  q.run("UPDATE courses SET consent_version = 'synthetic-v1', ends_at = ? WHERE id = ?", [clock + 86400000, team.courseId]);
  q.run("INSERT INTO consents (course_id, student_id, status, version, recorded_at) VALUES (?, ?, 'granted', 'synthetic-v1', 1)", [team.courseId, student.id]);
  const token = "a".repeat(43);
  q.run(`INSERT INTO consent_confirmations (token_hash, team_id, student_id, version, issued_by_professor_id, created_at, expires_at, confirmed_at, consent_history_id, course_id)
    VALUES (?, ?, ?, 'synthetic-v1', ?, 1, ?, 2, (SELECT history_id FROM consents), ?)`,
    [await sha256(token), team.id, student.id, profA!.id, clock + 86400000, team.courseId]);
  const lookup = () => call("/consent-confirmations/lookup", "", { method: "POST", body: { token } });
  const history = q.query("SELECT * FROM consent_history ORDER BY id").all();
  const confirmation = q.query("SELECT * FROM consent_confirmations").get();
  q.run(`INSERT INTO message_refs (channel_id, slack_ts, team_id, user_id, revision, content_hash, source, first_seen_at, updated_at)
    VALUES (?, '1.0', ?, ?, 'r1', 'h1', 'event', 1, 1)`, [CHANNEL, team.id, USER]);
  const valid = (teamId: string) => (q.query(`SELECT ${validConsentSql("?", "?")} AS ok`).get(teamId, student.id) as { ok: number }).ok;
  expect(valid(team.id)).toBe(1);

  const moved = await call(`/teams/${other.id}/members/${student.id}`, cookie, { method: "PUT", body: { workspaceId: WORKSPACE.id } });
  expect(moved.status).toBe(200);
  expect(q.query("SELECT team_id FROM team_members").all()).toEqual([{ team_id: other.id }]);
  expect(q.query("SELECT course_id FROM consents").all()).toEqual([{ course_id: team.courseId }]);
  expect(valid(other.id)).toBe(1); // no re-confirmation needed
  expect(await (await lookup()).json()).toMatchObject({ teamName: other.name, confirmedAt: new Date(2).toISOString() });
  expect(q.query("SELECT content_hash, deleted_at FROM message_refs").get()).toEqual({ content_hash: "h1", deleted_at: null });
  expect((await call(`/teams/${other.id}/members/${student.id}`, cookie, { method: "DELETE" })).status).toBe(200);
  expect(await (await lookup()).json()).toMatchObject({ teamName: null, confirmedAt: new Date(2).toISOString() });
  expect(await (await call(`/teams/${other.id}/consents`, cookie)).json()).toEqual({ consents: [] });
  expect(await (await call(`/courses/${team.courseId}/consents`, cookie)).json()).toMatchObject({
    consents: [{ courseId: team.courseId, studentId: student.id, teamId: null, studentConfirmedAt: new Date(2).toISOString() }],
  });
  expect((await call(`/teams/${other.id}/members/${student.id}`, cookie, { method: "PUT", body: { workspaceId: WORKSPACE.id } })).status).toBe(200);
  expect(q.query("SELECT * FROM consent_history ORDER BY id").all()).toEqual(history);
  expect(q.query("SELECT * FROM consent_confirmations").get()).toEqual(confirmation);
  q.run("UPDATE teams SET collection_status = 'active' WHERE id = ?", [other.id]);
  q.run("INSERT INTO collection_windows (team_id, started_at) VALUES (?, 2)", [other.id]);
  q.run(`INSERT INTO message_refs (channel_id, slack_ts, team_id, user_id, revision, content_hash, source, first_seen_at, updated_at)
    VALUES ('CSYNTHCH02', '2.0', ?, ?, 'r2', 'h2', 'event', 2, 2)`, [other.id, USER]);
  // A professor can withdraw from a screen opened before the student moved.
  const withdrawn = await call(`/teams/${team.id}/consents/${student.id}`, cookie, {
    method: "PUT", body: { status: "withdrawn", version: "synthetic-v1" },
  });
  expect(withdrawn.status).toBe(200);
  expect(await withdrawn.json()).toMatchObject({ teamId: other.id, status: "withdrawn" });
  expect(q.query("SELECT course_id, status FROM consents").all()).toEqual([{ course_id: team.courseId, status: "withdrawn" }]);
  expect((await lookup()).status).toBe(404);
  expect(q.query("SELECT user_id, content_hash, deleted_at FROM message_refs ORDER BY slack_ts").all()).toEqual([
    { user_id: null, content_hash: null, deleted_at: clock }, { user_id: null, content_hash: null, deleted_at: clock },
  ]);
  expect(q.query("SELECT collection_status FROM teams WHERE id = ?").get(other.id)).toEqual({ collection_status: "paused" });
  expect(q.query("SELECT ended_at, end_reason FROM collection_windows WHERE team_id = ?").get(other.id))
    .toEqual({ ended_at: clock, end_reason: "consent_changed" });
  expect(q.query("SELECT COUNT(*) AS count FROM consent_evidence").get()).toEqual({ count: 1 });
});

test("two concurrent moves of one student leave it in exactly one team", async () => {
  const cookie = await login(profA!.email);
  const { team, student } = await teamWithStudent(cookie);
  const b = teamSchema.parse(await (await designate(cookie, { channelId: "CSYNTHCH02", name: "2조" })).json());
  const c = teamSchema.parse(await (await designate(cookie, { channelId: "CSYNTHCH03", name: "3조" })).json());
  expect((await setMember(cookie, team.id, student.id)).status).toBe(200);
  // Both requests read the student's old team before either writes: hold each batch until both are ready.
  const batch = database.db.batch, held: (() => void)[] = [];
  database.db.batch = (async (statements: Parameters<typeof batch>[0]) => {
    await new Promise<void>(go => { held.push(go); if (held.length === 2) held.forEach(release => release()); });
    return batch(statements);
  }) as typeof batch;
  const move = (to: string) => call(`/teams/${to}/members/${student.id}`, cookie, { method: "PUT", body: { workspaceId: WORKSPACE.id } });
  const results = await Promise.all([move(b.id), move(c.id)]);
  expect(results.map(r => r.status).sort()).toEqual([200, 409]);
  expect(count("team_members")).toBe(1);
});

test("only an unused team of one's own course can be deleted; a team with a student stays, and the delete is audited", async () => {
  const cookie = await login(profA!.email);
  const other = await login(profB!.email);
  const { team, student } = await teamWithStudent(cookie);
  const spare = teamSchema.parse(await (await designate(cookie, { channelId: "CSYNTHCH02", name: "2조" })).json());
  expect(await errorOf(await call(`/teams/${spare.id}`, other, { method: "DELETE" }))).toEqual({ status: 404, code: "NOT_FOUND" });
  expect((await setMember(cookie, team.id, student.id)).status).toBe(200);
  expect(await errorOf(await call(`/teams/${team.id}`, cookie, { method: "DELETE" }))).toEqual({ status: 409, code: "CONFLICT" });
  const deleted = await call(`/teams/${spare.id}`, cookie, { method: "DELETE" });
  expect(deleted.status).toBe(200);
  expect(await deleted.json()).toEqual({ teamId: spare.id, deleted: true });
  expect(count("teams")).toBe(1);
  expect(database.sqlite.query("SELECT result FROM audit_events WHERE action = 'team.delete' ORDER BY id").all()).toEqual([{ result: "denied" }, { result: "succeeded" }]);
  expect(methods().filter(m => m.startsWith("conversations.archive"))).toEqual([]);
});
