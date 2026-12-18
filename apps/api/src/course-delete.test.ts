import { afterEach, beforeEach, expect, test } from "bun:test";
import { courseSchema, deleteCourseResponseSchema } from "@teamplanet/contracts";
import { professors, courses } from "@teamplanet/contracts/fixtures";
import { sqliteD1 } from "../../../tests/helpers/d1";
import { createApp, type Bindings } from "./index";
import { authPolicy } from "./auth";

// #100: only a course without operating records can be deleted; its own settings go with it.
const origin = "https://teamplanet.cloby.co";
let db: ReturnType<typeof sqliteD1>;
let app: ReturnType<typeof createApp>;
let env: Bindings;
let code: string;
beforeEach(() => {
  db = sqliteD1();
  for (const p of professors) db.sqlite.run("INSERT INTO professors VALUES (?, ?, ?)", [p.id, p.email, 0]);
  for (const c of courses) db.sqlite.run("INSERT INTO courses (id, professor_id, name, created_at) VALUES (?, ?, ?, ?)", [c.id, c.professorId, c.name, 0]);
  app = createApp({ now: () => Date.parse("2026-11-02T00:00:00.000Z"), sleep: async () => {}, policy: authPolicy, mailer: () => async mail => { code = mail.code; } });
  env = { DB: db.db } as Bindings;
});
afterEach(() => db.sqlite.close());
function call(path: string, method = "GET", body?: unknown, cookie = "") {
  return app.request(origin + "/v1" + path, { method, headers: { Origin: origin, Cookie: cookie, "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) }, env);
}
async function login(index = 0) {
  const challenge = await (await call("/auth/otp/request", "POST", { email: professors[index]!.email })).json() as { challengeId: string };
  const response = await call("/auth/otp/verify", "POST", { challengeId: challenge.challengeId, code });
  return response.headers.get("Set-Cookie")!.split(";")[0]!;
}
const count = (table: string, courseId: string) => (db.sqlite.query(`SELECT COUNT(*) AS n FROM ${table} WHERE ${table === "courses" ? "id" : "course_id"} = ?`).get(courseId) as { n: number }).n;
const audits = () => db.sqlite.query("SELECT result FROM audit_events WHERE action = 'course.delete' ORDER BY rowid").all().map(row => (row as { result: string }).result);
async function configuredCourse(cookie: string) {
  const course = courseSchema.parse(await (await call("/courses", "POST", { name: "잘못 만든 수업", schedule: { days: ["mon"], startTime: "10:00", endTime: "11:00" } }, cookie)).json());
  expect((await call(`/courses/${course.id}/rubric`, "PUT", { rubricVersion: "communication-v1", selectedCompetencies: ["clarity"] }, cookie)).status).toBe(200);
  expect((await call(`/courses/${course.id}/inquiry-settings`, "PUT", { days: 7 }, cookie)).status).toBe(200);
  expect((await call(`/courses/${course.id}/join-code`, "POST", {}, cookie)).status).toBeLessThan(300);
  return course.id;
}

test("an empty course is deleted with its settings and drops out of the list", async () => {
  const cookie = await login(), courseId = await configuredCourse(cookie);
  for (const table of ["course_schedules", "course_rubric_settings", "inquiry_settings", "course_join_codes"]) expect(count(table, courseId)).toBe(1);
  const response = await call(`/courses/${courseId}`, "DELETE", undefined, cookie);
  expect(response.status).toBe(200);
  expect(deleteCourseResponseSchema.parse(await response.json())).toEqual({ courseId, deleted: true });
  for (const table of ["courses", "course_schedules", "course_rubric_settings", "inquiry_settings", "course_join_codes"]) expect(count(table, courseId)).toBe(0);
  const list = await (await call("/courses", "GET", undefined, cookie)).json() as { courses: { id: string }[] };
  expect(list.courses.some(course => course.id === courseId)).toBe(false);
  expect(audits()).toEqual(["succeeded"]);
});

test("another professor's course is not found and stays", async () => {
  const other = courses.find(course => course.professorId !== professors[0]!.id)!;
  const response = await call(`/courses/${other.id}`, "DELETE", undefined, await login());
  expect(response.status).toBe(404);
  expect(count("courses", other.id)).toBe(1);
  expect(audits()).toEqual(["denied"]);
});

test("a course with a student keeps the course, the student and its settings", async () => {
  const cookie = await login(), courseId = await configuredCourse(cookie);
  expect((await call(`/courses/${courseId}/students`, "POST", { displayName: "합성 학생" }, cookie)).status).toBe(201);
  const response = await call(`/courses/${courseId}`, "DELETE", undefined, cookie);
  expect(response.status).toBe(409);
  for (const table of ["courses", "students", "course_schedules", "course_rubric_settings", "inquiry_settings", "course_join_codes"]) expect(count(table, courseId)).toBe(1);
  expect(audits()).toEqual(["denied"]);
});

test("two deletes at once: one succeeds and the other finds nothing", async () => {
  const cookie = await login(), courseId = await configuredCourse(cookie);
  const statuses = (await Promise.all([1, 2].map(() => call(`/courses/${courseId}`, "DELETE", undefined, cookie)))).map(response => response.status).sort();
  expect(statuses).toEqual([200, 404]);
  expect(count("courses", courseId)).toBe(0);
});
