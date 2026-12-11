import { afterEach, beforeEach, expect, test } from "bun:test";
import type { R2Bucket } from "@cloudflare/workers-types";
import { consentDocumentListSchema, consentDocumentSchema, consentFormVersion } from "@teamplanet/contracts";
import { professors, courses } from "@teamplanet/contracts/fixtures";
import { sweepDataRetention } from "@teamplanet/collection";
import { sqliteD1 } from "../../../tests/helpers/d1";
import { createApp, type Bindings } from "./index";
import { authPolicy } from "./auth";

const origin = "https://teamplanet.cloby.co";
const clock = Date.parse("2026-12-11T00:00:00.000Z");
const course = courses[0]!.id;
const students = ["student_00000000-0000-4000-8000-0000000000d1", "student_00000000-0000-4000-8000-0000000000d2", "student_00000000-0000-4000-8000-0000000000d3"];
const pdf = new TextEncoder().encode("%PDF-1.7\n합성 동의서\n%%EOF");
let db: ReturnType<typeof sqliteD1>, app: ReturnType<typeof createApp>, env: Bindings, code: string;
let objects: Map<string, Uint8Array>;

beforeEach(() => {
  db = sqliteD1();
  for (const p of professors) db.sqlite.run("INSERT INTO professors VALUES (?, ?, ?)", [p.id, p.email, 0]);
  for (const c of courses) db.sqlite.run("INSERT INTO courses (id, professor_id, name, created_at) VALUES (?, ?, ?, ?)", [c.id, c.professorId, c.name, 0]);
  for (const [i, id] of students.entries()) db.sqlite.run("INSERT INTO students (id, course_id, display_name, created_at) VALUES (?, ?, ?, 0)", [id, course, `합성 학생 ${i + 1}`]);
  objects = new Map();
  const bucket = {
    put: async (key: string, value: Uint8Array) => { objects.set(key, new Uint8Array(value)); },
    get: async (key: string) => objects.has(key) ? { body: new Blob([objects.get(key)!.slice().buffer as ArrayBuffer]).stream() } : null,
    delete: async (keys: string | string[]) => { for (const key of [keys].flat()) objects.delete(key); },
  } as unknown as R2Bucket;
  app = createApp({ now: () => clock, sleep: async () => {}, policy: authPolicy, mailer: () => async mail => { code = mail.code; } });
  env = { DB: db.db, CONSENT_DOCS: bucket } as Bindings;
});
afterEach(() => db.sqlite.close());

const call = (path: string, cookie: string, init: { method?: string; body?: BodyInit; json?: unknown } = {}) => app.request(origin + "/v1" + path, {
  method: init.method ?? "GET", headers: { Origin: origin, Cookie: cookie, ...(init.json === undefined ? {} : { "Content-Type": "application/json" }) },
  body: init.json === undefined ? init.body : JSON.stringify(init.json),
}, env);
async function login(email = professors[0]!.email) {
  const challenge = await (await call("/auth/otp/request", "", { method: "POST", json: { email } })).json() as { challengeId: string };
  const response = await call("/auth/otp/verify", "", { method: "POST", json: { challengeId: challenge.challengeId, code } });
  return response.headers.get("Set-Cookie")!.split(";")[0]!;
}
const form = (ids: unknown, file: Blob = new Blob([pdf], { type: "application/pdf" })) => {
  const body = new FormData();
  body.set("file", new File([file], "합성 동의서.pdf", { type: "application/pdf" }));
  body.set("studentIds", JSON.stringify(ids));
  return body;
};
const upload = (cookie: string, ids: unknown, file?: Blob) => call(`/courses/${course}/consent-documents`, cookie, { method: "POST", body: form(ids, file) });
const ready = (cookie: string) => call(`/courses/${course}/pilot`, cookie, { method: "PUT", json: { consentVersion: consentFormVersion, endsAt: new Date(clock + 90 * 86400000).toISOString() } });

test("one PDF records consent for the chosen students only, with the PDF as evidence; only the owner can read it", async () => {
  const cookie = await login();
  expect((await upload(cookie, students.slice(0, 2))).status).toBe(409); // no course period (form) yet
  expect((await ready(cookie)).status).toBe(200);
  expect((await upload(cookie, students.slice(0, 2), new Blob(["not a pdf"]))).status).toBe(400);
  expect((await upload(cookie, [])).status).toBe(400);
  expect((await upload(cookie, ["student_00000000-0000-4000-8000-0000000000ff"])).status).toBe(404);
  expect(objects.size).toBe(0);

  const created = await upload(cookie, students.slice(0, 2)); // the third student is left out (form missing)
  expect(created.status).toBe(201);
  const doc = consentDocumentSchema.parse(await created.json());
  expect(doc).toMatchObject({ fileName: "합성 동의서.pdf", size: pdf.byteLength, studentCount: 2 });
  expect(db.sqlite.query("SELECT student_id, status, version FROM consents ORDER BY student_id").all()).toEqual(
    students.slice(0, 2).map(student_id => ({ student_id, status: "granted", version: consentFormVersion })));
  expect(db.sqlite.query(`SELECT h.student_id, e.evidence_ref FROM consent_history h JOIN consent_evidence e ON e.history_id = h.id ORDER BY h.student_id`).all())
    .toEqual(students.slice(0, 2).map(student_id => ({ student_id, evidence_ref: `consent_document:${doc.id}` })));
  expect(consentDocumentListSchema.parse(await (await call(`/courses/${course}/consent-documents`, cookie)).json()).documents).toEqual([doc]);

  // Uploading again for an already consenting student writes no new history.
  const again = consentDocumentSchema.parse(await (await upload(cookie, students.slice(0, 1))).json());
  expect(again.studentCount).toBe(0);
  expect((db.sqlite.query("SELECT COUNT(*) AS n FROM consent_history").get() as { n: number }).n).toBe(2);

  const file = await call(`/courses/${course}/consent-documents/${doc.id}/file`, cookie);
  expect(file.status).toBe(200);
  expect(file.headers.get("Content-Type")).toBe("application/pdf");
  expect(file.headers.get("Cache-Control")).toBe("no-store");
  expect(new Uint8Array(await file.arrayBuffer())).toEqual(pdf);
  const other = await login(professors[1]!.email);
  expect((await call(`/courses/${course}/consent-documents/${doc.id}/file`, other)).status).toBe(404);
  expect((await call(`/courses/${course}/consent-documents`, other)).status).toBe(404);
  expect((await upload(other, students)).status).toBe(404);
});

test("retention purge removes the PDFs from R2 together with the grants they backed", async () => {
  const cookie = await login();
  await ready(cookie);
  expect((await upload(cookie, students)).status).toBe(201);
  expect(objects.size).toBe(1);
  db.sqlite.run("UPDATE courses SET ends_at = 1 WHERE id = ?", [course]);
  await sweepDataRetention(db.db, clock + 3650 * 86400000, env.CONSENT_DOCS);
  expect(objects.size).toBe(0);
  for (const table of ["consents", "consent_evidence", "consent_documents", "consent_document_deletions"]) {
    expect((db.sqlite.query(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n).toBe(0);
  }
});
