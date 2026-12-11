import { Hono, type Context } from "hono";
import {
  courseParamsSchema, joinLookupSchema, joinProfileInputSchema, registrationIdsSchema, registrationInputSchema, scorePersonality,
  type Registration, type RegistrationWarning,
} from "@teamplanet/contracts";
import { iso, randomToken, sha256 } from "./auth";
import { apiError, parseBody } from "./errors";
import { audit, owned, type ProtectedEnv } from "./guard";

type RegistrationRow = { id: string; course_id: string; student_number: string; name: string; department: string; grade: number; slack_email: string; submitted_at: number };
type StudentRow = { id: string; display_name: string; student_number: string | null; slack_email: string | null };
/** Bounds what one leaked course QR can write before the professor closes it. */
const MAX_PENDING = 300;

/**
 * #93 pre-check, recomputed on every read so it always reflects the current roster. Warnings only inform the
 * professor; a student typed or imported by name with no 학번 yet is the roster entry a registration merges into.
 */
export function checkRegistrations(registrations: RegistrationRow[], students: StudentRow[]): Registration[] {
  const count = <K extends keyof RegistrationRow>(key: K, value: RegistrationRow[K]) => registrations.filter(r => r[key] === value).length;
  return registrations.map(r => {
    const warnings: RegistrationWarning[] = [];
    if (count("student_number", r.student_number) > 1) warnings.push("duplicate_number");
    if (count("slack_email", r.slack_email) > 1) warnings.push("duplicate_email");
    if (students.some(s => s.student_number === r.student_number)) warnings.push("number_taken");
    if (students.some(s => s.slack_email === r.slack_email)) warnings.push("email_taken");
    const sameName = students.filter(s => s.display_name === r.name);
    const open = sameName.filter(s => s.student_number === null);
    if (sameName.length > open.length) warnings.push("name_taken");
    if (open.length > 1) warnings.push("ambiguous_name");
    if (students.length && !sameName.length) warnings.push("not_in_roster");
    return { id: r.id, studentNumber: r.student_number, name: r.name, department: r.department, grade: r.grade, slackEmail: r.slack_email,
      submittedAt: iso(r.submitted_at), warnings, rosterStudentId: open.length === 1 ? open[0]!.id as Registration["rosterStudentId"] : null };
  });
}

export function registrationRoutes(now: () => number) {
  const routes = new Hono<ProtectedEnv>();
  const openCourse = async (context: Context<ProtectedEnv>, code: string) => context.env.DB.prepare(`SELECT c.id, c.name FROM course_join_codes j
    JOIN courses c ON c.id = j.course_id WHERE j.code_hash = ? AND j.closed_at IS NULL`).bind(await sha256(code)).first<{ id: string; name: string }>();
  const ownedCourse = async (context: Context<ProtectedEnv>) => {
    const path = courseParamsSchema.safeParse({ courseId: context.req.param("courseId") });
    return path.success && await owned(context, "course", path.data.courseId) ? path.data.courseId : null;
  };
  const notFound = (context: Context<ProtectedEnv>) => apiError(context, "NOT_FOUND", "리소스를 찾을 수 없습니다.");
  const read = async (context: Context<ProtectedEnv>, courseId: string) => {
    const db = context.env.DB;
    const [registrations, students] = await Promise.all([
      db.prepare("SELECT * FROM student_registrations WHERE course_id = ? ORDER BY submitted_at, rowid").bind(courseId).all<RegistrationRow>(),
      db.prepare("SELECT id, display_name, student_number, slack_email FROM students WHERE course_id = ?").bind(courseId).all<StudentRow>(),
    ]);
    return checkRegistrations(registrations.results, students.results);
  };

  // Students: the course QR is the only credential. Submitting creates nothing but a pending row.
  routes.post("/join/lookup", async context => {
    const input = await parseBody(context, joinLookupSchema);
    if (input.error) return input.error;
    const course = await openCourse(context, input.data.code);
    return course ? context.json({ courseName: course.name }, 200) : notFound(context);
  });
  routes.post("/join", async context => {
    const input = await parseBody(context, registrationInputSchema);
    if (input.error) return input.error;
    const db = context.env.DB;
    const course = await openCourse(context, input.data.code);
    if (!course) return notFound(context);
    const { studentNumber, name, department, grade, slackEmail } = input.data;
    // #94: the student's own key for inquiries, replacing the old re-confirmation link. Only its hash is kept.
    const access = randomToken();
    const inserted = await db.prepare(`INSERT INTO student_registrations (id, course_id, student_number, name, department, grade, slack_email, submitted_at, access_hash)
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM student_registrations WHERE course_id = ?) < ?`)
      .bind(`registration_${crypto.randomUUID()}`, course.id, studentNumber, name, department, grade, slackEmail, now(), await sha256(access), course.id, MAX_PENDING).run();
    if (!inserted.meta.changes) return apiError(context, "CONFLICT", "등록 대기 인원이 너무 많습니다. 교수에게 알려 주세요.");
    return context.json({ courseName: course.name, inquiryUrl: new URL(`/inquiries#${access}`, context.req.url).toString() }, 201);
  });

  // #72: the roster a student picks "rather not be with" from. Names only; the course QR is the credential.
  routes.post("/join/roster", async context => {
    const input = await parseBody(context, joinLookupSchema);
    if (input.error) return input.error;
    const course = await openCourse(context, input.data.code);
    if (!course) return notFound(context);
    const { results } = await context.env.DB.prepare("SELECT id, display_name FROM students WHERE course_id = ? ORDER BY display_name, id")
      .bind(course.id).all<{ id: string; display_name: string }>();
    return context.json({ students: results.map(row => ({ id: row.id, displayName: row.display_name })) }, 200);
  });
  // #72: the personal link from /join proves who answers, before or after the professor confirms them. Resubmitting replaces.
  routes.post("/join/profile", async context => {
    const input = await parseBody(context, joinProfileInputSchema);
    if (input.error) return input.error;
    const db = context.env.DB;
    const course = await openCourse(context, input.data.code);
    if (!course) return notFound(context);
    const hash = await sha256(input.data.access);
    const self = await db.prepare(`SELECT NULL AS id, name FROM student_registrations WHERE access_hash = ?1 AND course_id = ?2
      UNION ALL SELECT id, display_name AS name FROM students WHERE access_hash = ?1 AND course_id = ?2 LIMIT 1`).bind(hash, course.id).first<{ id: string | null; name: string }>();
    if (!self) return notFound(context);
    const { results: targets } = await db.prepare("SELECT id, display_name FROM students WHERE course_id = ? AND id IN (SELECT value FROM json_each(?))")
      .bind(course.id, JSON.stringify(input.data.avoid)).all<{ id: string; display_name: string }>();
    if (targets.length !== input.data.avoid.length) return notFound(context);
    // Before confirmation the student is only a name; the roster entry of that name is who they would merge into.
    if (targets.some(t => t.id === self.id || t.display_name === self.name)) return apiError(context, "VALIDATION_ERROR", "본인은 고를 수 없습니다.");
    const scores = scorePersonality(input.data.answers);
    await db.batch([
      db.prepare(`INSERT INTO personality_profiles (access_hash, course_id, extraversion, agreeableness, conscientiousness, neuroticism, openness, submitted_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (access_hash) DO UPDATE SET extraversion = excluded.extraversion, agreeableness = excluded.agreeableness,
        conscientiousness = excluded.conscientiousness, neuroticism = excluded.neuroticism, openness = excluded.openness, submitted_at = excluded.submitted_at`)
        .bind(hash, course.id, scores.extraversion, scores.agreeableness, scores.conscientiousness, scores.neuroticism, scores.openness, now()),
      db.prepare("DELETE FROM avoid_requests WHERE access_hash = ?").bind(hash),
      ...targets.map(t => db.prepare("INSERT INTO avoid_requests (access_hash, course_id, student_id) VALUES (?, ?, ?)").bind(hash, course.id, t.id)),
    ]);
    return context.json({ scores }, 200);
  });

  // Professor: issue (or reissue, voiding the old QR), close, and check the course QR.
  routes.get("/courses/:courseId/join-code", async context => {
    const courseId = await ownedCourse(context);
    if (!courseId) return notFound(context);
    const row = await context.env.DB.prepare("SELECT issued_at, closed_at FROM course_join_codes WHERE course_id = ?").bind(courseId)
      .first<{ issued_at: number; closed_at: number | null }>();
    return context.json({ courseId, open: !!row && row.closed_at === null, issuedAt: row && row.closed_at === null ? iso(row.issued_at) : null }, 200);
  });
  routes.post("/courses/:courseId/join-code", async context => {
    const courseId = await ownedCourse(context);
    if (!courseId) return notFound(context);
    const code = randomToken(), at = now();
    await context.env.DB.batch([
      context.env.DB.prepare(`INSERT INTO course_join_codes (course_id, code_hash, issued_at, closed_at) VALUES (?, ?, ?, NULL)
        ON CONFLICT (course_id) DO UPDATE SET code_hash = excluded.code_hash, issued_at = excluded.issued_at, closed_at = NULL`)
        .bind(courseId, await sha256(code), at),
      audit(context, { action: "course.join_code_issue", targetType: "course", targetId: courseId, result: "succeeded" }, () => at),
    ]);
    // The code rides in the fragment so it never reaches server logs or Referer headers.
    return context.json({ joinUrl: `${new URL(context.req.url).origin}/join#${code}`, issuedAt: iso(at) }, 201);
  });
  routes.delete("/courses/:courseId/join-code", async context => {
    const courseId = await ownedCourse(context);
    if (!courseId) return notFound(context);
    await context.env.DB.batch([
      context.env.DB.prepare("UPDATE course_join_codes SET closed_at = ? WHERE course_id = ? AND closed_at IS NULL").bind(now(), courseId),
      audit(context, { action: "course.join_code_close", targetType: "course", targetId: courseId, result: "succeeded" }, now),
    ]);
    return context.json({ courseId, open: false, issuedAt: null }, 200);
  });

  routes.get("/courses/:courseId/registrations", async context => {
    const courseId = await ownedCourse(context);
    return courseId ? context.json({ registrations: await read(context, courseId) }, 200) : notFound(context);
  });
  // Only the professor's confirmation makes a student. A roster name without 학번 is filled in rather than duplicated.
  routes.post("/courses/:courseId/registrations/confirm", async context => {
    const courseId = await ownedCourse(context);
    if (!courseId) return notFound(context);
    const input = await parseBody(context, registrationIdsSchema);
    if (input.error) return input.error;
    const db = context.env.DB, at = now();
    const chosen = (await read(context, courseId)).filter(r => input.data.ids.includes(r.id));
    if (chosen.length !== new Set(input.data.ids).size) return apiError(context, "CONFLICT", "그사이 바뀐 등록이 있습니다. 다시 조회하세요.");
    const merged = new Set<string>();
    const writes = chosen.flatMap(r => {
      const into = r.rosterStudentId && !merged.has(r.rosterStudentId) ? r.rosterStudentId : null;
      if (into) merged.add(into);
      const id = into ?? `student_${crypto.randomUUID()}`;
      return [
        into
          ? db.prepare(`UPDATE students SET student_number = ?, department = ?, grade = ?, slack_email = ?,
              access_hash = (SELECT access_hash FROM student_registrations WHERE id = ?) WHERE id = ? AND course_id = ? AND student_number IS NULL`)
            .bind(r.studentNumber, r.department, r.grade, r.slackEmail, r.id, into, courseId)
          : db.prepare(`INSERT INTO students (id, course_id, display_name, created_at, student_number, department, grade, slack_email, access_hash)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, (SELECT access_hash FROM student_registrations WHERE id = ?))`)
            .bind(id, courseId, r.name, at, r.studentNumber, r.department, r.grade, r.slackEmail, r.id),
        db.prepare("DELETE FROM student_registrations WHERE id = ? AND course_id = ?").bind(r.id, courseId),
        audit(context, { action: "student.registration_confirm", targetType: "student", targetId: id, result: "succeeded" }, () => at),
      ];
    });
    try {
      await db.batch(writes);
    } catch (error) {
      if (String(error).includes("UNIQUE")) return apiError(context, "CONFLICT", "이미 있는 학번입니다. 겹치는 등록을 버리고 다시 확정하세요.");
      throw error;
    }
    return context.json({ confirmed: chosen.length, discarded: 0 }, 200);
  });
  routes.post("/courses/:courseId/registrations/discard", async context => {
    const courseId = await ownedCourse(context);
    if (!courseId) return notFound(context);
    const input = await parseBody(context, registrationIdsSchema);
    if (input.error) return input.error;
    const db = context.env.DB;
    const results = await db.batch([
      // A discarded submission takes its test answers and avoid requests (cascade) with it.
      ...input.data.ids.map(id => db.prepare(`DELETE FROM personality_profiles WHERE access_hash =
        (SELECT access_hash FROM student_registrations WHERE id = ? AND course_id = ?)`).bind(id, courseId)),
      ...input.data.ids.map(id => db.prepare("DELETE FROM student_registrations WHERE id = ? AND course_id = ?").bind(id, courseId)),
      audit(context, { action: "student.registration_discard", targetType: "course", targetId: courseId, result: "succeeded" }, now),
    ]);
    return context.json({ confirmed: 0, discarded: results.slice(input.data.ids.length, -1).reduce((n, r) => n + r.meta.changes, 0) }, 200);
  });

  return routes;
}
