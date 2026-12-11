import { afterEach, beforeEach, expect, test } from "bun:test";
import { joinCodeIssueResponseSchema, joinResponseSchema, registrationListSchema } from "@teamplanet/contracts";
import { professors, courses } from "@teamplanet/contracts/fixtures";
import { sqliteD1 } from "../../../tests/helpers/d1";
import { createApp, type Bindings } from "./index";
import { authPolicy } from "./auth";

const origin = "https://teamplanet.cloby.co";
let db: ReturnType<typeof sqliteD1>;
let app: ReturnType<typeof createApp>;
let env: Bindings;
let code: string;
beforeEach(() => {
  db = sqliteD1();
  for (const p of professors) db.sqlite.run("INSERT INTO professors VALUES (?, ?, ?)", [p.id, p.email, 0]);
  for (const c of courses) db.sqlite.run("INSERT INTO courses (id, professor_id, name, created_at) VALUES (?, ?, ?, ?)", [c.id, c.professorId, c.name, 0]);
  app = createApp({ now: () => Date.parse("2026-12-11T00:00:00.000Z"), sleep: async () => {}, policy: authPolicy, mailer: () => async mail => { code = mail.code; } });
  env = { DB: db.db } as Bindings;
});
afterEach(() => db.sqlite.close());
function call(path: string, method = "GET", body?: unknown, cookie = "") {
  return app.request(origin + "/v1" + path, { method, headers: { Origin: origin, Cookie: cookie, "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) }, env);
}
async function login(email = professors[0]!.email) {
  const challenge = await (await call("/auth/otp/request", "POST", { email })).json() as { challengeId: string };
  const response = await call("/auth/otp/verify", "POST", { challengeId: challenge.challengeId, code });
  return response.headers.get("Set-Cookie")!.split(";")[0]!;
}
const course = courses[0]!.id;
const issue = async (cookie: string) => {
  const response = await call(`/courses/${course}/join-code`, "POST", undefined, cookie);
  expect(response.status).toBe(201);
  return new URL(joinCodeIssueResponseSchema.parse(await response.json()).joinUrl).hash.slice(1);
};
const student = (joinCode: string, extra: Record<string, unknown> = {}) =>
  ({ code: joinCode, studentNumber: "20260001", name: "김하늘", department: "합성학과", grade: 3, slackEmail: "Sky@Example.invalid", ...extra });
const list = async (cookie: string) => registrationListSchema.parse(await (await call(`/courses/${course}/registrations`, "GET", undefined, cookie)).json()).registrations;
const count = (table: string) => (db.sqlite.query(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;

test("a student registers with the course QR only; nothing becomes a student until the professor confirms", async () => {
  const cookie = await login();
  const joinCode = await issue(cookie);
  expect(db.sqlite.query("SELECT code_hash FROM course_join_codes").get()).not.toEqual({ code_hash: joinCode }); // hash only
  expect(await (await call("/join/lookup", "POST", { code: joinCode })).json()).toEqual({ courseName: courses[0]!.name });
  expect((await call("/join", "POST", student(joinCode))).status).toBe(201);
  expect(count("students")).toBe(0);
  const [pending] = await list(cookie);
  expect(pending).toMatchObject({ studentNumber: "20260001", name: "김하늘", grade: 3, slackEmail: "sky@example.invalid", warnings: [] });

  const confirmed = await call(`/courses/${course}/registrations/confirm`, "POST", { ids: [pending!.id] }, cookie);
  expect(await confirmed.json()).toEqual({ confirmed: 1, discarded: 0 });
  expect(db.sqlite.query("SELECT display_name, student_number, department, grade, slack_email FROM students").all())
    .toEqual([{ display_name: "김하늘", student_number: "20260001", department: "합성학과", grade: 3, slack_email: "sky@example.invalid" }]);
  expect(count("student_registrations")).toBe(0);
  expect(count("consents")).toBe(0); // registering is not consenting
});

test("reissuing voids the old QR, closing stops new submissions, and another professor cannot see or confirm anything", async () => {
  const cookie = await login();
  const first = await issue(cookie), second = await issue(cookie);
  expect((await call("/join", "POST", student(first))).status).toBe(404);
  expect((await call("/join", "POST", student(second))).status).toBe(201);
  expect((await call(`/courses/${course}/join-code`, "DELETE", undefined, cookie)).status).toBe(200);
  expect((await call("/join/lookup", "POST", { code: second })).status).toBe(404);
  expect((await call("/join", "POST", student(second, { studentNumber: "20260002" }))).status).toBe(404);

  const other = await login(professors[1]!.email);
  const [pending] = await list(cookie);
  expect((await call(`/courses/${course}/registrations`, "GET", undefined, other)).status).toBe(404);
  expect((await call(`/courses/${course}/registrations/confirm`, "POST", { ids: [pending!.id] }, other)).status).toBe(404);
  expect((await call(`/courses/${course}/join-code`, "POST", undefined, other)).status).toBe(404);
  expect(count("students")).toBe(0);
});

test("the pre-check flags duplicates and names off the roster; a roster name without 학번 is filled in, not duplicated", async () => {
  const cookie = await login();
  const joinCode = await issue(cookie);
  for (const name of ["김하늘", "이바다", "이바다"]) expect((await call(`/courses/${course}/students`, "POST", { displayName: name }, cookie)).status).toBe(201);
  await call("/join", "POST", student(joinCode));
  await call("/join", "POST", student(joinCode, { name: "박모름", slackEmail: "other@example.invalid" })); // same 학번, not on the roster
  await call("/join", "POST", student(joinCode, { studentNumber: "20260003", name: "이바다", slackEmail: "sea@example.invalid" }));
  const [sky, unknown, sea] = await list(cookie);
  expect(sky!.warnings).toEqual(["duplicate_number"]);
  expect(sky!.rosterStudentId).not.toBeNull();
  expect(unknown!.warnings).toEqual(["duplicate_number", "not_in_roster"]);
  expect(sea!.warnings).toEqual(["ambiguous_name"]);

  // The professor drops the stranger and confirms the rest; 김하늘 merges into the roster entry.
  const discard = await call(`/courses/${course}/registrations/discard`, "POST", { ids: [unknown!.id] }, cookie);
  expect(await discard.json()).toEqual({ confirmed: 0, discarded: 1 });
  expect((await call(`/courses/${course}/registrations/confirm`, "POST", { ids: [sky!.id, sea!.id] }, cookie)).status).toBe(200);
  expect(count("students")).toBe(4); // 김하늘 merged; ambiguous 이바다 added as a new student
  expect(db.sqlite.query("SELECT student_number FROM students WHERE display_name = '김하늘'").all()).toEqual([{ student_number: "20260001" }]);

  // A second registration with a 학번 already in the course is flagged, and confirming it is refused.
  await call("/join", "POST", student(joinCode, { name: "김하늘" }));
  const [again] = await list(cookie);
  expect(again!.warnings).toEqual(["number_taken", "email_taken", "name_taken"]);
  expect((await call(`/courses/${course}/registrations/confirm`, "POST", { ids: [again!.id] }, cookie)).status).toBe(409);
  expect(count("student_registrations")).toBe(1);
});

test("bad input is rejected and a leaked QR can queue only a bounded number of registrations", async () => {
  const cookie = await login();
  const joinCode = await issue(cookie);
  for (const bad of [{ grade: 0 }, { grade: 7 }, { studentNumber: "12" }, { slackEmail: "nope" }, { name: "" }, { extra: 1 }]) {
    expect((await call("/join", "POST", student(joinCode, bad))).status).toBe(400);
  }
  db.sqlite.run(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 300)
    INSERT INTO student_registrations (id, course_id, student_number, name, department, grade, slack_email, submitted_at) SELECT 'registration_00000000-0000-4000-8000-' || printf('%012d', i), ?, 'n' || i, '합성', '합성학과', 1, i || '@example.invalid', 0 FROM n`, [course]);
  expect((await call("/join", "POST", student(joinCode))).status).toBe(409);
  expect(count("student_registrations")).toBe(300);
});

test("the personal link from the QR form opens the student's inquiries once the professor confirms, and nothing before", async () => {
  const cookie = await login();
  const joined = await call("/join", "POST", student(await issue(cookie)));
  expect(joined.status).toBe(201);
  const { inquiryUrl } = joinResponseSchema.parse(await joined.json());
  const url = new URL(inquiryUrl);
  expect(url.pathname).toBe("/inquiries");
  const token = url.hash.slice(1);
  expect(JSON.stringify(db.sqlite.query("SELECT * FROM student_registrations").all())).not.toContain(token);
  const lookup = () => call("/student-inquiries/lookup", "POST", { token });
  expect((await lookup()).status).toBe(404);
  const [pending] = await list(cookie);
  expect((await call(`/courses/${course}/registrations/confirm`, "POST", { ids: [pending!.id] }, cookie)).status).toBe(200);
  const view = await lookup();
  expect(view.status).toBe(200);
  expect(await view.json()).toMatchObject({ professorEmail: professors[0]!.email, ticket: null });
});

test("a professor deletes an unused student of their own course; a student with consent or another professor's request is refused", async () => {
  const cookie = await login();
  const add = async (displayName: string) => ((await (await call(`/courses/${course}/students`, "POST", { displayName }, cookie)).json()) as { id: string }).id;
  const unused = await add("합성 삭제 학생"), consented = await add("합성 동의 학생");
  db.sqlite.run("INSERT INTO consent_policies VALUES ('synthetic-delete-v1', 0, 'synthetic-operator') ON CONFLICT DO NOTHING");
  db.sqlite.run("INSERT INTO consents (course_id, student_id, status, version, recorded_at) VALUES (?, ?, 'granted', 'synthetic-delete-v1', 1)", [course, consented]);
  const remove = (id: string, as = cookie, inCourse = course) => call(`/courses/${inCourse}/students/${id}`, "DELETE", undefined, as);

  expect((await remove(unused, await login(professors[1]!.email))).status).toBe(404);
  expect((await remove(unused, cookie, courses[1]!.id)).status).toBe(404);
  expect((await remove(consented)).status).toBe(409);
  const deleted = await remove(unused);
  expect(deleted.status).toBe(200);
  expect(await deleted.json()).toEqual({ studentId: unused, deleted: true });
  expect(db.sqlite.query("SELECT display_name FROM students").all()).toEqual([{ display_name: "합성 동의 학생" }]);
  expect((await remove(unused)).status).toBe(404);
});
