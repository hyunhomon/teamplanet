import { afterEach, beforeEach, expect, test } from "bun:test";
import { courseListResponseSchema, courseSchema, type CourseSchedule } from "@teamplanet/contracts";
import { professors, courses } from "@teamplanet/contracts/fixtures";
import { sqliteD1 } from "../../../tests/helpers/d1";
import { createApp, type Bindings } from "./index";
import { authPolicy } from "./auth";

// #101: one weekly slot per course, 09:00–22:00 Korea time in 30-minute steps; courses created before it read as null.
const origin = "https://teamplanet.cloby.co";
let db: ReturnType<typeof sqliteD1>;
let app: ReturnType<typeof createApp>;
let env: Bindings;
let now: number;
let code: string;
const slot: CourseSchedule = { days: ["mon", "wed"], startTime: "10:30", endTime: "12:00" };
beforeEach(() => {
  now = Date.parse("2026-11-02T00:00:00.000Z"); db = sqliteD1();
  for (const p of professors) db.sqlite.run("INSERT INTO professors VALUES (?, ?, ?)", [p.id, p.email, 0]);
  for (const c of courses) db.sqlite.run("INSERT INTO courses (id, professor_id, name, created_at) VALUES (?, ?, ?, ?)", [c.id, c.professorId, c.name, 0]);
  app = createApp({ now: () => now, sleep: async () => {}, policy: authPolicy, mailer: () => async mail => { code = mail.code; } });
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
const rows = () => db.sqlite.query("SELECT course_id, days, start_minute, end_minute FROM course_schedules ORDER BY course_id").all();
const list = async (cookie: string) => courseListResponseSchema.parse(await (await call("/courses", "GET", undefined, cookie)).json()).courses;

test("existing courses read as unset; create with a slot stores it and lists it back", async () => {
  const cookie = await login();
  expect((await list(cookie)).map(course => course.schedule)).toEqual([null]);
  const created = await call("/courses", "POST", { name: "알고리즘", schedule: slot }, cookie);
  expect(created.status).toBe(201);
  const course = courseSchema.parse(await created.json());
  expect(course.schedule).toEqual(slot);
  expect(rows()).toEqual([{ course_id: course.id, days: 1 | 4, start_minute: 630, end_minute: 720 }]);
  expect((await list(cookie)).find(item => item.id === course.id)?.schedule).toEqual(slot);
  const plain = courseSchema.parse(await (await call("/courses", "POST", { name: "자료구조" }, cookie)).json());
  expect(plain.schedule).toBeNull();
});

test("update replaces the slot, null clears it, and both are audited", async () => {
  const cookie = await login(), target = `/courses/${courses[0]!.id}/schedule`;
  const saved = await call(target, "PUT", { schedule: slot }, cookie);
  expect(courseSchema.parse(await saved.json()).schedule).toEqual(slot);
  const changed = { days: ["fri", "tue"], startTime: "09:00", endTime: "22:00" };
  const updated = courseSchema.parse(await (await call(target, "PUT", { schedule: changed }, cookie)).json());
  expect(updated.schedule).toEqual({ days: ["tue", "fri"], startTime: "09:00", endTime: "22:00" });
  expect(rows()).toEqual([{ course_id: courses[0]!.id, days: 2 | 16, start_minute: 540, end_minute: 1320 }]);
  expect(courseSchema.parse(await (await call(target, "PUT", { schedule: null }, cookie)).json()).schedule).toBeNull();
  expect(rows()).toEqual([]);
  const audit = db.sqlite.query("SELECT action, result FROM audit_events WHERE action = 'course.schedule_set'").all();
  expect(audit).toEqual(Array(3).fill({ action: "course.schedule_set", result: "succeeded" }));
});

test("times outside 09:00–22:00, off the half hour, reversed, or with bad days are refused without writing", async () => {
  const cookie = await login(), target = `/courses/${courses[0]!.id}/schedule`;
  for (const schedule of [
    { ...slot, startTime: "08:30" }, { ...slot, endTime: "22:30" }, { ...slot, startTime: "12:00", endTime: "12:00" },
    { ...slot, startTime: "13:00", endTime: "12:00" }, { ...slot, startTime: "10:15" }, { ...slot, endTime: "24:00" },
    { ...slot, days: [] }, { ...slot, days: ["mon", "mon"] }, { ...slot, days: ["holiday"] }, { days: ["mon"] },
  ]) {
    expect((await call(target, "PUT", { schedule }, cookie)).status).toBe(400);
    expect((await call("/courses", "POST", { name: "x", schedule }, cookie)).status).toBe(400);
  }
  expect(rows()).toEqual([]);
  expect((await list(cookie)).length).toBe(1);
});

test("the table itself refuses out-of-window values and follows course deletion", () => {
  for (const [start, end] of [[510, 600], [600, 1350], [700, 600], [600, 615]]) {
    expect(() => db.sqlite.run("INSERT INTO course_schedules VALUES (?, 1, ?, ?, 0)", [courses[0]!.id, start, end])).toThrow();
  }
  expect(() => db.sqlite.run("INSERT INTO course_schedules VALUES (?, 0, 600, 660, 0)", [courses[0]!.id])).toThrow();
  db.sqlite.run("INSERT INTO course_schedules VALUES (?, 3, 540, 1320, 0)", [courses[0]!.id]);
  db.sqlite.run("PRAGMA foreign_keys = ON");
  db.sqlite.run("DELETE FROM courses WHERE id = ?", [courses[0]!.id]);
  expect(rows()).toEqual([]);
});

test("another professor's course is not found and stays untouched", async () => {
  const cookie = await login(1);
  const response = await call(`/courses/${courses[0]!.id}/schedule`, "PUT", { schedule: slot }, cookie);
  expect(response.status).toBe(404);
  expect(rows()).toEqual([]);
});
