import type { Context, MiddlewareHandler } from "hono";
import type { D1Database, D1PreparedStatement } from "@cloudflare/workers-types";
import type { Professor } from "@teamplanet/contracts";
import { sessionProfessor, sessionToken } from "./auth";
import { apiError } from "./errors";

export type ProtectedEnv = { Bindings: { DB: D1Database }; Variables: { professor: Professor } };

// Paths that authenticate themselves. The Slack OAuth callback checks its own state; Slack Events check request signatures.
// Student QR confirmation (#8) authenticates with its personal one-time token instead of a professor session.
const selfAuthenticated = (path: string) =>
  path === "/v1/health" || path.startsWith("/v1/auth/") || path === "/v1/slack/oauth/callback"
  || path === "/v1/slack/events" || path === "/v1/student-inquiries" || path.startsWith("/v1/student-inquiries/")
  || path === "/v1/join" || path === "/v1/join/lookup" || path === "/v1/join/roster" || path === "/v1/join/profile"; // #93/#72: the course QR code is the credential

/** Default deny: every other /v1 route needs a live professor session before any handler runs. */
export function requireSession(now: () => number): MiddlewareHandler<ProtectedEnv> {
  return async (context, next) => {
    if (selfAuthenticated(context.req.path)) return next();
    const session = await sessionProfessor(context.env.DB, sessionToken(context), now());
    if (!session) return apiError(context, "UNAUTHENTICATED", "로그인이 필요합니다.");
    context.set("professor", session.professor);
    await next();
  };
}

// The professor always comes from the session join, never from request input.
const ownershipSql = {
  course: "SELECT c.* FROM courses c WHERE c.id = ? AND c.professor_id = ?",
  team: "SELECT t.* FROM teams t JOIN courses c ON c.id = t.course_id WHERE t.id = ? AND c.professor_id = ?",
  student: "SELECT s.* FROM students s JOIN courses c ON c.id = s.course_id WHERE s.id = ? AND c.professor_id = ?",
  run: `SELECT r.* FROM analysis_runs r JOIN teams t ON t.id = r.team_id JOIN courses c ON c.id = t.course_id
    WHERE r.id = ? AND c.professor_id = ?`,
  evidence: `SELECT e.* FROM evidence_events e JOIN analysis_runs r ON r.id = e.run_id JOIN teams t ON t.id = r.team_id
    JOIN courses c ON c.id = t.course_id WHERE e.id = ? AND c.professor_id = ?`,
} as const;
export type OwnedKind = keyof typeof ownershipSql;

/** Row of `kind` owned by the session professor, or null for both "missing" and "someone else's" (same 404). */
export function owned<T = Record<string, unknown>>(context: Context<ProtectedEnv>, kind: OwnedKind, id: string) {
  return context.env.DB.prepare(ownershipSql[kind]).bind(id, context.get("professor").id).first<T>();
}

export type AuditAction =
  | "data.erasure_request" | "data.erasure_retry" | "data.invalidate"
  | "course.create" | "course.delete" | "course.schedule_set" | "course.rubric_set" | "course.rubric_read" | "team.read" | "slack.install"
  | "student.create" | "student.delete" | "student.slack_link" | "team.create" | "team.delete" | "team.member_set" | "team.member_remove" | "team.invite"
  | "course.pilot_set" | "consent.set" | "consent.document_upload" | "team.activate" | "team.deactivate"
  | "course.join_code_issue" | "course.join_code_close" | "student.registration_confirm" | "student.registration_discard" | "team.matching_approve";
export type AuditEvent = { action: AuditAction; targetType: OwnedKind | "workspace"; targetId: string; result: "succeeded" | "denied" };

/** Returns the INSERT so callers can `.run()` it or batch it atomically with the audited write. */
export function audit(context: Context<ProtectedEnv>, event: AuditEvent, now: () => number): D1PreparedStatement {
  return context.env.DB.prepare(`INSERT INTO audit_events (actor_professor_id, action, target_type, target_id, result, recorded_at)
    VALUES (?, ?, ?, ?, ?, ?)`).bind(context.get("professor").id, event.action, event.targetType, event.targetId, event.result, now());
}
