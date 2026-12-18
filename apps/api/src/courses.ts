import { Hono } from "hono";
import { clockMinutes, courseParamsSchema, createCourseSchema, createStudentSchema, parseStoredRubricSelection, rubricSelectionSchema, storedRubricSelection, courseRubricResponseSchema, studentIdSchema, updateCourseScheduleSchema, weekdays,
  type Course, type CourseSchedule, type DeleteCourseResponse, type DeleteStudentResponse, type Student } from "@teamplanet/contracts";
import { apiError, parseBody } from "./errors";
import { audit, owned, type ProtectedEnv } from "./guard";

type StudentRow = { id: string; course_id: string; display_name: string; created_at: number;
  student_number?: string | null; department?: string | null; grade?: number | null; slack_email?: string | null };
const toStudent = (row: StudentRow): Student => ({
  id: row.id, courseId: row.course_id, displayName: row.display_name, createdAt: new Date(row.created_at).toISOString(),
  studentNumber: row.student_number ?? null, department: row.department ?? null, grade: row.grade ?? null, slackEmail: row.slack_email ?? null,
});

type CourseRow = { id: string; professor_id: string; name: string; created_at: number;
  schedule_days?: number | null; schedule_start?: number | null; schedule_end?: number | null };
// #101: course_schedules keeps days as a bitmask (mon=1 … sun=64) and times as minutes from midnight, Korea time.
const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
const toSchedule = (row: CourseRow): CourseSchedule | null => row.schedule_days == null || row.schedule_start == null || row.schedule_end == null ? null : {
  days: weekdays.filter((_, index) => row.schedule_days! & (1 << index)), startTime: clock(row.schedule_start), endTime: clock(row.schedule_end),
};
const scheduleColumns = (schedule: CourseSchedule) => [
  schedule.days.reduce((mask, day) => mask | (1 << weekdays.indexOf(day)), 0), clockMinutes(schedule.startTime), clockMinutes(schedule.endTime),
] as const;
const COURSE_SELECT = `SELECT c.*, s.days AS schedule_days, s.start_minute AS schedule_start, s.end_minute AS schedule_end
  FROM courses c LEFT JOIN course_schedules s ON s.course_id = c.id`;
const toCourse = (row: CourseRow): Course => ({
  id: row.id, professorId: row.professor_id, name: row.name, createdAt: new Date(row.created_at).toISOString(), schedule: toSchedule(row),
});

/** Operating records: while any exists the course stays. Analysis, collection and inquiries all hang off its teams and students. */
const courseRecordTables = ["teams", "students", "student_registrations", "team_members", "student_slack_mappings", "consents", "consent_history",
  "consent_confirmations", "consent_documents", "inquiries", "inquiry_tickets", "personality_profiles", "avoid_requests"];
/** The course's own settings, removed with it. */
const courseSettingTables = ["course_schedules", "course_rubric_settings", "inquiry_settings", "course_join_codes"];

export function courseRoutes(now: () => number) {
  const routes = new Hono<ProtectedEnv>();

  routes.get("/courses/:courseId/rubric", async context => {
    const path = courseParamsSchema.safeParse({ courseId: context.req.param("courseId") });
    if (!path.success) return apiError(context, "VALIDATION_ERROR", "요청 형식을 확인하세요.");
    const { courseId } = path.data;
    if (!await owned(context, "course", courseId)) {
      await audit(context, { action: "course.rubric_read", targetType: "course", targetId: courseId, result: "denied" }, now).run();
      return apiError(context, "NOT_FOUND", "리소스를 찾을 수 없습니다.");
    }
    const row = await context.env.DB.prepare("SELECT rubric_version, selected_competencies_json, updated_at FROM course_rubric_settings WHERE course_id = ?")
      .bind(courseId).first<{ rubric_version: string; selected_competencies_json: string; updated_at: number }>();
    return context.json(courseRubricResponseSchema.parse({ courseId,
      selection: row ? parseStoredRubricSelection(row.rubric_version, row.selected_competencies_json).data ?? null : null,
      updatedAt: row ? new Date(row.updated_at).toISOString() : null,
    }), 200);
  });

  routes.put("/courses/:courseId/rubric", async context => {
    const path = courseParamsSchema.safeParse({ courseId: context.req.param("courseId") });
    if (!path.success) return apiError(context, "VALIDATION_ERROR", "요청 형식을 확인하세요.");
    const { courseId } = path.data;
    if (!await owned(context, "course", courseId)) {
      await audit(context, { action: "course.rubric_set", targetType: "course", targetId: courseId, result: "denied" }, now).run();
      return apiError(context, "NOT_FOUND", "리소스를 찾을 수 없습니다.");
    }
    const input = await parseBody(context, rubricSelectionSchema);
    if (input.error) return input.error;
    const at = now();
    await context.env.DB.batch([
      context.env.DB.prepare(`INSERT INTO course_rubric_settings (course_id, rubric_version, selected_competencies_json, updated_at)
        VALUES (?, ?, ?, ?) ON CONFLICT(course_id) DO UPDATE SET rubric_version = excluded.rubric_version,
        selected_competencies_json = excluded.selected_competencies_json, updated_at = excluded.updated_at`)
        .bind(courseId, input.data.rubricVersion, storedRubricSelection(input.data), at),
      audit(context, { action: "course.rubric_set", targetType: "course", targetId: courseId, result: "succeeded" }, () => at),
    ]);
    return context.json(courseRubricResponseSchema.parse({ courseId, selection: input.data, updatedAt: new Date(at).toISOString() }), 200);
  });

  routes.post("/courses", async context => {
    const input = await parseBody(context, createCourseSchema);
    if (input.error) return input.error;
    const row: CourseRow = {
      id: `course_${crypto.randomUUID()}`, professor_id: context.get("professor").id, name: input.data.name, created_at: now(),
    };
    const schedule = input.data.schedule ? scheduleColumns(input.data.schedule) : null;
    if (schedule) [row.schedule_days, row.schedule_start, row.schedule_end] = schedule;
    await context.env.DB.batch([
      context.env.DB.prepare("INSERT INTO courses (id, professor_id, name, created_at) VALUES (?, ?, ?, ?)")
        .bind(row.id, row.professor_id, row.name, row.created_at),
      ...schedule ? [context.env.DB.prepare("INSERT INTO course_schedules (course_id, days, start_minute, end_minute, updated_at) VALUES (?, ?, ?, ?, ?)")
        .bind(row.id, ...schedule, row.created_at)] : [],
      audit(context, { action: "course.create", targetType: "course", targetId: row.id, result: "succeeded" }, now),
    ]);
    return context.json(toCourse(row), 201);
  });

  routes.get("/courses", async context => {
    const { results } = await context.env.DB.prepare(`${COURSE_SELECT} WHERE c.professor_id = ? ORDER BY c.created_at, c.id`)
      .bind(context.get("professor").id).all<CourseRow>();
    return context.json({ courses: results.map(toCourse) }, 200);
  });

  // #100: a course made by mistake can go while it has no operating record; its own settings go with it.
  // Every statement repeats the "unused" check, so a student or team added concurrently leaves the course and its settings intact.
  routes.delete("/courses/:courseId", async context => {
    const path = courseParamsSchema.safeParse({ courseId: context.req.param("courseId") });
    if (!path.success) return apiError(context, "VALIDATION_ERROR", "요청 형식을 확인하세요.");
    const { courseId } = path.data;
    if (!await owned(context, "course", courseId)) {
      await audit(context, { action: "course.delete", targetType: "course", targetId: courseId, result: "denied" }, now).run();
      return apiError(context, "NOT_FOUND", "리소스를 찾을 수 없습니다.");
    }
    const db = context.env.DB;
    const unused = `NOT EXISTS (SELECT 1 WHERE ${courseRecordTables.map(table => `EXISTS (SELECT 1 FROM ${table} WHERE course_id = ?1)`).join(" OR ")})`;
    const results = await db.batch([
      ...courseSettingTables.map(table => db.prepare(`DELETE FROM ${table} WHERE course_id = ?1 AND ${unused}`).bind(courseId)),
      db.prepare(`DELETE FROM courses WHERE id = ?1 AND professor_id = ?2 AND ${unused}`).bind(courseId, context.get("professor").id),
    ]);
    if (!results.at(-1)?.meta.changes) {
      // A concurrent delete got there first: the course is simply gone.
      if (!await db.prepare("SELECT 1 FROM courses WHERE id = ?").bind(courseId).first()) return apiError(context, "NOT_FOUND", "리소스를 찾을 수 없습니다.");
      await audit(context, { action: "course.delete", targetType: "course", targetId: courseId, result: "denied" }, now).run();
      return apiError(context, "CONFLICT", "학생·팀·등록·동의·문의 기록이 있는 수업은 삭제할 수 없습니다.");
    }
    await audit(context, { action: "course.delete", targetType: "course", targetId: courseId, result: "succeeded" }, now).run();
    return context.json({ courseId, deleted: true } satisfies DeleteCourseResponse, 200);
  });

  // #101: set or clear the weekly slot. The contract and the table CHECK both keep it inside 09:00–22:00.
  routes.put("/courses/:courseId/schedule", async context => {
    const path = courseParamsSchema.safeParse({ courseId: context.req.param("courseId") });
    if (!path.success) return apiError(context, "VALIDATION_ERROR", "요청 형식을 확인하세요.");
    const { courseId } = path.data;
    if (!await owned(context, "course", courseId)) {
      await audit(context, { action: "course.schedule_set", targetType: "course", targetId: courseId, result: "denied" }, now).run();
      return apiError(context, "NOT_FOUND", "리소스를 찾을 수 없습니다.");
    }
    const input = await parseBody(context, updateCourseScheduleSchema);
    if (input.error) return input.error;
    const at = now();
    await context.env.DB.batch([
      input.data.schedule
        ? context.env.DB.prepare(`INSERT INTO course_schedules (course_id, days, start_minute, end_minute, updated_at) VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(course_id) DO UPDATE SET days = excluded.days, start_minute = excluded.start_minute, end_minute = excluded.end_minute,
          updated_at = excluded.updated_at`).bind(courseId, ...scheduleColumns(input.data.schedule), at)
        : context.env.DB.prepare("DELETE FROM course_schedules WHERE course_id = ?").bind(courseId),
      audit(context, { action: "course.schedule_set", targetType: "course", targetId: courseId, result: "succeeded" }, () => at),
    ]);
    const row = await context.env.DB.prepare(`${COURSE_SELECT} WHERE c.id = ?`).bind(courseId).first<CourseRow>();
    return context.json(toCourse(row!), 200);
  });

  // #7: students belong to one owned course; their Slack account is linked later through team membership.
  routes.post("/courses/:courseId/students", async context => {
    const path = courseParamsSchema.safeParse({ courseId: context.req.param("courseId") });
    if (!path.success) return apiError(context, "VALIDATION_ERROR", "요청 형식을 확인하세요.");
    const input = await parseBody(context, createStudentSchema);
    if (input.error) return input.error;
    if (!await owned(context, "course", path.data.courseId)) return apiError(context, "NOT_FOUND", "리소스를 찾을 수 없습니다.");
    const row: StudentRow = { id: `student_${crypto.randomUUID()}`, course_id: path.data.courseId, display_name: input.data.displayName, created_at: now() };
    await context.env.DB.batch([
      context.env.DB.prepare("INSERT INTO students (id, course_id, display_name, created_at) VALUES (?, ?, ?, ?)")
        .bind(row.id, row.course_id, row.display_name, row.created_at),
      audit(context, { action: "student.create", targetType: "student", targetId: row.id, result: "succeeded" }, now),
    ]);
    return context.json(toStudent(row), 201);
  });

  // Only a student nothing depends on yet: no consent, inquiry or analysis record. Their placement and Slack link go with them.
  routes.delete("/courses/:courseId/students/:studentId", async context => {
    const path = courseParamsSchema.safeParse({ courseId: context.req.param("courseId") });
    const student = studentIdSchema.safeParse(context.req.param("studentId"));
    if (!path.success || !student.success) return apiError(context, "VALIDATION_ERROR", "요청 형식을 확인하세요.");
    const { courseId } = path.data, studentId = student.data;
    if ((await owned<{ course_id: string }>(context, "student", studentId))?.course_id !== courseId) {
      await audit(context, { action: "student.delete", targetType: "student", targetId: studentId, result: "denied" }, now).run();
      return apiError(context, "NOT_FOUND", "리소스를 찾을 수 없습니다.");
    }
    const db = context.env.DB;
    const used = await db.prepare(`SELECT 1 WHERE ${["consents", "consent_history", "legacy_team_consents", "consent_confirmations", "inquiries",
      "inquiry_tickets", "inquiry_effects", "assessments", "analysis_sources"].map(table => `EXISTS (SELECT 1 FROM ${table} WHERE student_id = ?1)`).join(" OR ")}`)
      .bind(studentId).first();
    if (used) return apiError(context, "CONFLICT", "동의·문의·분석 기록이 있는 학생은 지울 수 없습니다.");
    await db.batch([
      db.prepare("DELETE FROM team_members WHERE student_id = ? AND course_id = ?").bind(studentId, courseId),
      db.prepare("DELETE FROM student_slack_mappings WHERE student_id = ? AND course_id = ?").bind(studentId, courseId),
      db.prepare("DELETE FROM personality_profiles WHERE access_hash = (SELECT access_hash FROM students WHERE id = ? AND course_id = ?)").bind(studentId, courseId),
      db.prepare("DELETE FROM students WHERE id = ? AND course_id = ?").bind(studentId, courseId),
      audit(context, { action: "student.delete", targetType: "student", targetId: studentId, result: "succeeded" }, now),
    ]);
    return context.json({ studentId, deleted: true } satisfies DeleteStudentResponse, 200);
  });

  routes.get("/courses/:courseId/students", async context => {
    const path = courseParamsSchema.safeParse({ courseId: context.req.param("courseId") });
    if (!path.success) return apiError(context, "VALIDATION_ERROR", "요청 형식을 확인하세요.");
    if (!await owned(context, "course", path.data.courseId)) return apiError(context, "NOT_FOUND", "리소스를 찾을 수 없습니다.");
    const { results } = await context.env.DB.prepare("SELECT * FROM students WHERE course_id = ? ORDER BY created_at, id")
      .bind(path.data.courseId).all<StudentRow>();
    return context.json({ students: results.map(toStudent) }, 200);
  });

  return routes;
}
