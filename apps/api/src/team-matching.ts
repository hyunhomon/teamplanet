import { Hono, type Context } from "hono";
import {
  courseParamsSchema, matchingAssignmentsSchema, matchingProposeSchema,
  type MatchingAssignment, type MatchingResult, type PersonalityScores,
} from "@teamplanet/contracts";
import { apiError, parseBody } from "./errors";
import { audit, owned, type ProtectedEnv } from "./guard";
import { describeTeams, proposeTeams, type AvoidRequest, type MatchStudent } from "./matching";

type Row = { id: string } & { [K in keyof PersonalityScores]: number | null };

/** #73: proposal, evaluation of the professor's edits, and approval. Only team-level counts leave the server. */
export function teamMatchingRoutes(now: () => number) {
  const routes = new Hono<ProtectedEnv>();
  const load = async (context: Context<ProtectedEnv>) => {
    const path = courseParamsSchema.safeParse({ courseId: context.req.param("courseId") });
    if (!path.success || !await owned(context, "course", path.data.courseId)) return null;
    const courseId = path.data.courseId, db = context.env.DB;
    const [students, teams, avoid] = await Promise.all([
      db.prepare(`SELECT s.id, p.extraversion, p.agreeableness, p.conscientiousness, p.neuroticism, p.openness FROM students s
        LEFT JOIN personality_profiles p ON p.access_hash = s.access_hash AND p.course_id = s.course_id WHERE s.course_id = ? ORDER BY s.id`).bind(courseId).all<Row>(),
      db.prepare("SELECT id, workspace_id FROM teams WHERE course_id = ? ORDER BY rowid").bind(courseId).all<{ id: string; workspace_id: string }>(),
      db.prepare(`SELECT s.id AS "from", a.student_id AS "to" FROM avoid_requests a
        JOIN students s ON s.access_hash = a.access_hash AND s.course_id = a.course_id WHERE a.course_id = ?`).bind(courseId).all<AvoidRequest>(),
    ]);
    const list: MatchStudent[] = students.results.map(({ id, ...scores }) => ({ id, scores: scores.extraversion === null ? null : scores as PersonalityScores }));
    return { courseId, students: list, teams: teams.results, avoid: avoid.results };
  };
  type Loaded = NonNullable<Awaited<ReturnType<typeof load>>>;
  const result = (data: Loaded, assignments: MatchingAssignment[], seed: number | null): MatchingResult => {
    const teams = describeTeams(data.students, assignments, data.teams.map(t => t.id), data.avoid);
    return { seed, assignments, teams, violations: teams.reduce((n, t) => n + t.violations, 0),
      tested: data.students.filter(s => s.scores).length, total: data.students.length };
  };
  // An edited arrangement must still place every current student exactly once in a team of this course.
  const covers = (data: Loaded, assignments: MatchingAssignment[]) => {
    const ids = new Set(assignments.map(a => a.studentId)), teams = new Set(data.teams.map(t => t.id));
    return ids.size === assignments.length && ids.size === data.students.length
      && data.students.every(s => ids.has(s.id)) && assignments.every(a => teams.has(a.teamId));
  };
  const notFound = (context: Context<ProtectedEnv>) => apiError(context, "NOT_FOUND", "리소스를 찾을 수 없습니다.");
  const stale = (context: Context<ProtectedEnv>) => apiError(context, "CONFLICT", "학생이나 팀이 그사이 바뀌었습니다. 다시 제안받으세요.");

  routes.post("/courses/:courseId/matching", async context => {
    const input = await parseBody(context, matchingProposeSchema);
    if (input.error) return input.error;
    const data = await load(context);
    if (!data) return notFound(context);
    if (!data.teams.length || !data.students.length) return apiError(context, "VALIDATION_ERROR", "팀과 학생을 먼저 등록하세요.");
    const seed = input.data.seed ?? crypto.getRandomValues(new Uint32Array(1))[0]! % 2 ** 31;
    return context.json(result(data, proposeTeams(data.students, data.teams.map(t => t.id), data.avoid, seed), seed), 200);
  });
  routes.post("/courses/:courseId/matching/evaluate", async context => {
    const input = await parseBody(context, matchingAssignmentsSchema);
    if (input.error) return input.error;
    const data = await load(context);
    if (!data) return notFound(context);
    return covers(data, input.data.assignments) ? context.json(result(data, input.data.assignments, null), 200) : stale(context);
  });
  routes.post("/courses/:courseId/matching/approve", async context => {
    const input = await parseBody(context, matchingAssignmentsSchema);
    if (input.error) return input.error;
    const data = await load(context);
    if (!data) return notFound(context);
    if (!covers(data, input.data.assignments)) return stale(context);
    const { violations } = result(data, input.data.assignments, null);
    if (violations) return apiError(context, "CONFLICT", `회피 요청 충돌 ${violations}건이 있어 승인할 수 없습니다.`);
    const db = context.env.DB, workspace = new Map(data.teams.map(t => [t.id, t.workspace_id]));
    // One transaction: the course's placements are replaced by the approved arrangement.
    await db.batch([
      db.prepare("DELETE FROM team_members WHERE course_id = ?").bind(data.courseId),
      ...input.data.assignments.map(a => db.prepare("INSERT INTO team_members (team_id, student_id, course_id, workspace_id) VALUES (?, ?, ?, ?)")
        .bind(a.teamId, a.studentId, data.courseId, workspace.get(a.teamId)!)),
      audit(context, { action: "team.matching_approve", targetType: "course", targetId: data.courseId, result: "succeeded" }, now),
    ]);
    return context.json({ placed: input.data.assignments.length }, 200);
  });
  return routes;
}
