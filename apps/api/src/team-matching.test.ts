import { afterEach, beforeEach, expect, test } from "bun:test";
import { joinCodeIssueResponseSchema, joinResponseSchema, matchingResultSchema, registrationListSchema } from "@teamplanet/contracts";
import { professors, courses } from "@teamplanet/contracts/fixtures";
import { sqliteD1 } from "../../../tests/helpers/d1";
import { createApp, type Bindings } from "./index";
import { authPolicy } from "./auth";

const origin = "https://teamplanet.cloby.co";
const course = courses[0]!.id, other = courses[1]!.id;
const teams = ["team_00000000-0000-4000-8000-00000000a001", "team_00000000-0000-4000-8000-00000000a002"];
let db: ReturnType<typeof sqliteD1>;
let app: ReturnType<typeof createApp>;
let env: Bindings;
let otp: string;
beforeEach(() => {
  db = sqliteD1();
  for (const p of professors) db.sqlite.run("INSERT INTO professors VALUES (?, ?, ?)", [p.id, p.email, 0]);
  for (const c of courses) db.sqlite.run("INSERT INTO courses (id, professor_id, name, created_at) VALUES (?, ?, ?, ?)", [c.id, c.professorId, c.name, 0]);
  db.sqlite.run("INSERT INTO workspaces (id, slack_team_id, created_at) VALUES ('workspace_00000000-0000-4000-8000-00000000a0a0', 'TSYNTHMATCH', 0)");
  teams.forEach((id, i) => db.sqlite.run("INSERT INTO teams (id, course_id, workspace_id, channel_id, name) VALUES (?, ?, 'workspace_00000000-0000-4000-8000-00000000a0a0', ?, ?)",
    [id, course, `CSYNTHMT0${i}`, `합성 ${i + 1}팀`]));
  app = createApp({ now: () => Date.parse("2026-12-11T00:00:00.000Z"), sleep: async () => {}, policy: authPolicy, mailer: () => async mail => { otp = mail.code; } });
  env = { DB: db.db } as Bindings;
});
afterEach(() => db.sqlite.close());
function call(path: string, method = "GET", body?: unknown, cookie = "") {
  return app.request(origin + "/v1" + path, { method, headers: { Origin: origin, Cookie: cookie, "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) }, env);
}
async function login(email = professors[0]!.email) {
  const challenge = await (await call("/auth/otp/request", "POST", { email })).json() as { challengeId: string };
  return (await call("/auth/otp/verify", "POST", { challengeId: challenge.challengeId, code: otp })).headers.get("Set-Cookie")!.split(";")[0]!;
}
const addStudent = async (cookie: string, displayName: string, inCourse = course) =>
  ((await (await call(`/courses/${inCourse}/students`, "POST", { displayName }, cookie)).json()) as { id: string }).id;
/** QR join as `name` (merging into the roster entry of that name once confirmed); returns the personal access token. */
async function join(cookie: string, joinCode: string, name: string, number: string) {
  const response = await call("/join", "POST", { code: joinCode, studentNumber: number, name, department: "합성학과", grade: 2, slackEmail: `${number}@example.invalid` });
  return new URL(joinResponseSchema.parse(await response.json()).inquiryUrl).hash.slice(1);
}
const answers = (value: number) => Array(20).fill(value);
const profile = (joinCode: string, access: string, avoid: string[], value = 3) => call("/join/profile", "POST", { code: joinCode, access, answers: answers(value), avoid });

test("a student answers the test and names at most two classmates of the course; self, others' course and a third are refused", async () => {
  const cookie = await login();
  const joinCode = new URL(joinCodeIssueResponseSchema.parse(await (await call(`/courses/${course}/join-code`, "POST", undefined, cookie)).json()).joinUrl).hash.slice(1);
  const [sky, river, stone, wind] = [await addStudent(cookie, "김하늘"), await addStudent(cookie, "이강"), await addStudent(cookie, "박돌"), await addStudent(cookie, "최바람")];
  const outsider = await addStudent(await login(professors[1]!.email), "다른수업", other);
  expect(await (await call("/join/roster", "POST", { code: joinCode })).json())
    .toEqual({ students: [{ id: river, displayName: "이강" }, { id: sky, displayName: "김하늘" }, { id: stone, displayName: "박돌" }, { id: wind, displayName: "최바람" }]
      .sort((a, b) => a.displayName.localeCompare(b.displayName, "en"))});
  const access = await join(cookie, joinCode, "김하늘", "20260001");

  expect((await profile(joinCode, access, [river, stone, wind])).status).toBe(400);
  expect((await profile(joinCode, access, [sky])).status).toBe(400); // own roster entry, before confirmation
  expect((await profile(joinCode, access, [outsider])).status).toBe(404);
  expect((await profile(joinCode, "A".repeat(43), [river])).status).toBe(404);
  const saved = await profile(joinCode, access, [river, stone], 5);
  expect(await saved.json()).toEqual({ scores: { extraversion: 12, agreeableness: 12, conscientiousness: 12, neuroticism: 12, openness: 12 } });
  expect((await profile(joinCode, access, [wind])).status).toBe(200); // resubmitting replaces
  expect(db.sqlite.query("SELECT student_id FROM avoid_requests").all()).toEqual([{ student_id: wind }]);

  // After confirmation the student is that roster entry and still cannot name themselves.
  const [pending] = registrationListSchema.parse(await (await call(`/courses/${course}/registrations`, "GET", undefined, cookie)).json()).registrations;
  await call(`/courses/${course}/registrations/confirm`, "POST", { ids: [pending!.id] }, cookie);
  expect((await profile(joinCode, access, [sky])).status).toBe(400);
});

test("matching keeps avoid requests apart, explains teams by counts only, and approval replaces placements", async () => {
  const cookie = await login();
  const joinCode = new URL(joinCodeIssueResponseSchema.parse(await (await call(`/courses/${course}/join-code`, "POST", undefined, cookie)).json()).joinUrl).hash.slice(1);
  const names = ["가람", "나래", "다솜", "라온"];
  const ids = await Promise.all(names.map(name => addStudent(cookie, name)));
  const tokens = await Promise.all(names.map((name, i) => join(cookie, joinCode, name, `2026100${i}`)));
  const pending = registrationListSchema.parse(await (await call(`/courses/${course}/registrations`, "GET", undefined, cookie)).json()).registrations;
  await call(`/courses/${course}/registrations/confirm`, "POST", { ids: pending.map(r => r.id) }, cookie);
  // 가람 avoids 나래, 다솜 avoids 라온.
  expect((await profile(joinCode, tokens[0]!, [ids[1]!], 5)).status).toBe(200);
  expect((await profile(joinCode, tokens[2]!, [ids[3]!], 1)).status).toBe(200);

  const proposal = await call(`/courses/${course}/matching`, "POST", { seed: 11 }, cookie);
  const result = matchingResultSchema.parse(await proposal.json());
  expect(result).toMatchObject({ seed: 11, violations: 0, tested: 2, total: 4 });
  const raw = JSON.stringify(result);
  for (const name of names) expect(raw).not.toContain(name);
  expect(raw).not.toContain("extraversion");
  const teamOf = new Map(result.assignments.map(a => [a.studentId, a.teamId]));
  expect(teamOf.get(ids[0]!)).not.toBe(teamOf.get(ids[1]!));
  expect(matchingResultSchema.parse(await (await call(`/courses/${course}/matching`, "POST", { seed: 11 }, cookie)).json())).toEqual(result);

  // The professor puts 가람 and 나래 together: evaluation shows one conflict and approval is refused.
  const together = [ids[0], ids[1]].map(studentId => ({ studentId: studentId!, teamId: teams[0]! })).concat([ids[2], ids[3]].map(studentId => ({ studentId: studentId!, teamId: teams[1]! })));
  const evaluated = matchingResultSchema.parse(await (await call(`/courses/${course}/matching/evaluate`, "POST", { assignments: together }, cookie)).json());
  expect(evaluated).toMatchObject({ seed: null, violations: 2 });
  expect(evaluated.teams.map(t => t.notes[0])).toEqual(["회피 요청 충돌 1건", "회피 요청 충돌 1건"]);
  expect((await call(`/courses/${course}/matching/approve`, "POST", { assignments: together }, cookie)).status).toBe(409);
  expect((await call(`/courses/${course}/matching/approve`, "POST", { assignments: result.assignments.slice(1) }, cookie)).status).toBe(409);
  expect((await call(`/courses/${course}/matching`, "POST", {}, await login(professors[1]!.email))).status).toBe(404);

  const approved = await call(`/courses/${course}/matching/approve`, "POST", { assignments: result.assignments }, cookie);
  expect(await approved.json()).toEqual({ placed: 4 });
  expect(db.sqlite.query("SELECT student_id, team_id FROM team_members ORDER BY student_id").all())
    .toEqual(result.assignments.map(a => ({ student_id: a.studentId, team_id: a.teamId })).sort((a, b) => a.student_id < b.student_id ? -1 : 1));
  expect(db.sqlite.query("SELECT action FROM audit_events WHERE action = 'team.matching_approve'").all()).toHaveLength(1);
});
