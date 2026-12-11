import { Hono, type Context } from "hono";
import type { R2Bucket } from "@cloudflare/workers-types";
import { consentDocumentStudentsSchema, courseParamsSchema, type ConsentDocument } from "@teamplanet/contracts";
import { iso } from "./auth";
import { apiError } from "./errors";
import { audit, owned, type ProtectedEnv } from "./guard";

/** #94: the signed paper forms. The PDF stays in R2; consent_evidence of every grant it backs points to it. */
export type ConsentDocumentBindings = { CONSENT_DOCS?: R2Bucket };
type Env = { Bindings: ProtectedEnv["Bindings"] & ConsentDocumentBindings; Variables: ProtectedEnv["Variables"] };
type Row = { id: string; file_name: string; size: number; uploaded_at: number; student_count: number };

const MAX_BYTES = 20 * 1024 * 1024;
const evidenceRef = (id: string) => `consent_document:${id}`;
const notFound = (c: Context) => apiError(c, "NOT_FOUND", "리소스를 찾을 수 없습니다.");
const invalid = (c: Context, message = "요청 형식을 확인하세요.") => apiError(c, "VALIDATION_ERROR", message);
const toDocument = (row: Row): ConsentDocument =>
  ({ id: row.id, fileName: row.file_name, size: row.size, uploadedAt: iso(row.uploaded_at), studentCount: row.student_count });
const DOCUMENT_SQL = `SELECT d.id, d.file_name, d.size, d.uploaded_at,
    (SELECT COUNT(*) FROM consent_evidence e WHERE e.evidence_ref = 'consent_document:' || d.id) AS student_count
  FROM consent_documents d`;

export function consentDocumentRoutes(now: () => number) {
  const routes = new Hono<Env>();
  const ownedCourse = async (c: Context<Env>) => {
    const path = courseParamsSchema.safeParse({ courseId: c.req.param("courseId") });
    return path.success && await owned(c, "course", path.data.courseId) ? path.data.courseId : null;
  };

  routes.get("/courses/:courseId/consent-documents", async c => {
    const courseId = await ownedCourse(c);
    if (!courseId) return notFound(c);
    const { results } = await c.env.DB.prepare(`${DOCUMENT_SQL} WHERE d.course_id = ? ORDER BY d.uploaded_at DESC, d.rowid DESC`).bind(courseId).all<Row>();
    return c.json({ documents: results.map(toDocument) }, 200);
  });

  routes.get("/courses/:courseId/consent-documents/:documentId/file", async c => {
    const courseId = await ownedCourse(c);
    if (!courseId || !c.env.CONSENT_DOCS) return notFound(c);
    const row = await c.env.DB.prepare("SELECT object_key, file_name FROM consent_documents WHERE id = ? AND course_id = ?")
      .bind(c.req.param("documentId"), courseId).first<{ object_key: string; file_name: string }>();
    const object = row && await c.env.CONSENT_DOCS.get(row.object_key);
    if (!row || !object) return notFound(c);
    return new Response(object.body as unknown as BodyInit, { headers: {
      "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(row.file_name)}`,
      "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
    } });
  });

  // One upload grants consent to every chosen student on the course's form, with this PDF as the evidence.
  routes.post("/courses/:courseId/consent-documents", async c => {
    const courseId = await ownedCourse(c);
    if (!courseId) return notFound(c);
    const bucket = c.env.CONSENT_DOCS;
    if (!bucket) return apiError(c, "INTERNAL_SERVER_ERROR", "동의서 저장소가 설정되지 않았습니다.");
    if (Number(c.req.header("Content-Length") ?? 0) > MAX_BYTES + 65_536) return invalid(c, "20MB 이하 PDF만 올릴 수 있습니다.");
    const form = await c.req.formData().catch(() => null);
    const file = form?.get("file");
    let chosen: unknown = null;
    try { chosen = JSON.parse(String(form?.get("studentIds") ?? "null")); } catch { /* reported below */ }
    const ids = consentDocumentStudentsSchema.safeParse(chosen);
    if (!(file instanceof File) || !ids.success) return invalid(c);
    if (file.size > MAX_BYTES) return invalid(c, "20MB 이하 PDF만 올릴 수 있습니다.");
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (new TextDecoder().decode(bytes.subarray(0, 5)) !== "%PDF-") return invalid(c, "PDF 파일만 올릴 수 있습니다.");
    const students = JSON.stringify([...new Set(ids.data)]);
    const db = c.env.DB;
    const course = await db.prepare(`SELECT EXISTS (SELECT 1 FROM consent_policies p WHERE p.version = c.consent_version) AS approved,
        (SELECT COUNT(*) FROM students s JOIN json_each(?) j ON j.value = s.id WHERE s.course_id = c.id) = json_array_length(?) AS known
      FROM courses c WHERE c.id = ?`).bind(students, students, courseId).first<{ approved: number; known: number }>();
    if (!course?.approved) return apiError(c, "POLICY_NOT_APPROVED", "수업 기간을 먼저 저장하세요.");
    if (!course.known) return notFound(c);

    const id = `consent_document_${crypto.randomUUID()}`, key = `consent-documents/${courseId}/${id}.pdf`;
    const at = now(), actor = c.get("professor").id, fileName = file.name.slice(0, 200) || "동의서.pdf";
    await bucket.put(key, bytes, { httpMetadata: { contentType: "application/pdf" } });
    try {
      await db.batch([
        db.prepare("INSERT INTO consent_documents (id, course_id, object_key, file_name, size, uploaded_by, uploaded_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
          .bind(id, courseId, key, fileName, bytes.byteLength, actor, at),
        // Same upsert as PUT /consents; the history trigger writes one consent_history row per changed student.
        db.prepare(`INSERT INTO consents (course_id, student_id, status, version, recorded_at)
          SELECT c.id, s.id, 'granted', c.consent_version, ? FROM courses c JOIN consent_policies p ON p.version = c.consent_version
          JOIN students s ON s.course_id = c.id JOIN json_each(?) j ON j.value = s.id WHERE c.id = ?
          ON CONFLICT (course_id, student_id) DO UPDATE SET status = excluded.status, version = excluded.version, recorded_at = excluded.recorded_at
          WHERE consents.status <> excluded.status OR consents.version <> excluded.version`).bind(at, students, courseId),
        db.prepare(`INSERT INTO consent_evidence (history_id, actor_professor_id, evidence_ref)
          SELECT cs.history_id, ?, ? FROM consents cs JOIN json_each(?) j ON j.value = cs.student_id
          WHERE cs.course_id = ? AND cs.recorded_at = ? AND cs.status = 'granted' AND cs.history_id IS NOT NULL
            AND NOT EXISTS (SELECT 1 FROM consent_evidence e WHERE e.history_id = cs.history_id)`).bind(actor, evidenceRef(id), students, courseId, at),
        db.prepare(`INSERT INTO audit_events (actor_professor_id, action, target_type, target_id, result, recorded_at)
          SELECT ?, 'consent.set', 'student', e.student_id, 'succeeded', ? FROM consent_history e JOIN consent_evidence v ON v.history_id = e.id
          WHERE v.evidence_ref = ?`).bind(actor, at, evidenceRef(id)),
        audit(c, { action: "consent.document_upload", targetType: "course", targetId: courseId, result: "succeeded" }, () => at),
      ]);
    } catch (error) {
      await bucket.delete(key).catch(() => {});
      throw error;
    }
    const saved = await db.prepare(`${DOCUMENT_SQL} WHERE d.id = ?`).bind(id).first<Row>();
    return c.json(toDocument(saved!), 201);
  });
  return routes;
}
