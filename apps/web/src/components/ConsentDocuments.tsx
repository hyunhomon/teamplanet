import { useCallback, useEffect, useState, type FormEvent } from "react";
import { consentDocumentListSchema, consentDocumentSchema, type ConsentDocument } from "@teamplanet/contracts";
import { Button } from "./ui";

const dateFormat = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "medium", timeStyle: "short" });
const sizeLabel = (bytes: number) => bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))}KB` : `${(bytes / 1024 / 1024).toFixed(1)}MB`;

/**
 * #94: the signed paper forms go up as one PDF. Every student still without consent starts checked;
 * the professor unticks anyone whose form is missing. Uploading records their consent with this PDF as evidence.
 */
export default function ConsentDocuments({ courseId, students, ready, disabled, onUploaded }: {
  courseId: string; students: { id: string; displayName: string }[]; ready: boolean; disabled: boolean; onUploaded: () => void;
}) {
  const [documents, setDocuments] = useState<ConsentDocument[]>([]);
  const [file, setFile] = useState<File | null>(null), [left, setLeft] = useState<Set<string>>(new Set());
  const [over, setOver] = useState(false);
  const [error, setError] = useState(""), [notice, setNotice] = useState(""), [busy, setBusy] = useState(false), [formKey, setFormKey] = useState(0);
  const base = `/v1/courses/${courseId}/consent-documents`;

  const load = useCallback(async () => {
    const response = await fetch(base, { credentials: "same-origin", cache: "no-store", headers: { Accept: "application/json" }, signal: AbortSignal.timeout(12000) });
    const parsed = consentDocumentListSchema.safeParse(await response.json().catch(() => null));
    if (!response.ok || !parsed.success) throw new Error("FAILED");
    setDocuments(parsed.data.documents);
  }, [base]);
  useEffect(() => {
    setDocuments([]); setLeft(new Set()); setError(""); setNotice("");
    if (courseId) void load().catch(() => setError("올린 동의서를 불러오지 못했습니다."));
  }, [courseId, load]);

  const chosen = students.filter(student => !left.has(student.id));
  async function upload(event: FormEvent) {
    event.preventDefault();
    if (!file || !chosen.length || busy) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const body = new FormData();
      body.set("file", file);
      body.set("studentIds", JSON.stringify(chosen.map(student => student.id)));
      const response = await fetch(base, { method: "POST", credentials: "same-origin", body, signal: AbortSignal.timeout(60000) });
      const parsed = consentDocumentSchema.safeParse(await response.json().catch(() => null));
      if (!response.ok || !parsed.success) {
        setError(response.status === 400 ? "20MB 이하 PDF 파일만 올릴 수 있습니다." : response.status === 409 ? "수업 기간을 먼저 저장하세요." : "올리지 못했습니다. 다시 시도하세요.");
        return;
      }
      setNotice(`${parsed.data.studentCount}명의 동의를 기록했습니다.`);
      setFile(null); setLeft(new Set()); setFormKey(key => key + 1);
      onUploaded();
      await load().catch(() => {});
    } catch { setError("올리지 못했습니다. 다시 시도하세요."); } finally { setBusy(false); }
  }
  const toggle = (id: string) => setLeft(current => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });

  return <div className="consent-documents">
    {!ready ? <p className="field-help">수업 기간을 먼저 저장하세요.</p>
    : students.length > 0 && <form key={formKey} className="consent-upload" onSubmit={e => void upload(e)} aria-label="동의서 PDF 올리기">
      <label className="consent-dropzone" data-filled={!!file} data-over={over}
        onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={e => { e.preventDefault(); setOver(false); const dropped = e.dataTransfer.files[0]; if (dropped && !disabled && !busy) setFile(dropped); }}>
        <input className="consent-dropzone-input" type="file" accept="application/pdf,.pdf" aria-label="동의서 PDF" disabled={disabled || busy}
          onChange={e => setFile(e.target.files?.[0] ?? null)} />
        <svg className="consent-dropzone-icon" viewBox="0 0 24 24" width="36" height="36" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 16V4" /><path d="m7 9 5-5 5 5" /><path d="M20 16v3a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-3" />
        </svg>
        <strong>{file ? file.name : "파일 업로드"}</strong>
        <span>{file ? sizeLabel(file.size) : "동의서 PDF"}</span>
      </label>
      <fieldset className="consent-upload-students" disabled={disabled || busy}>
        <legend>동의서를 낸 학생 <span className="setup-count">{chosen.length}/{students.length}명</span></legend>
        {students.map(student => <label key={student.id} className="consent-upload-student">
          <input type="checkbox" checked={!left.has(student.id)} onChange={() => toggle(student.id)} /> {student.displayName}
        </label>)}
      </fieldset>
      <div className="setup-actions"><Button type="submit" disabled={disabled || busy || !file || !chosen.length}>{busy ? "올리는 중…" : `동의서 올리기 (${chosen.length}명)`}</Button></div>
    </form>}
    {error && <p role="alert" className="form-error">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {documents.length > 0 && <ul className="consent-document-list" aria-label="올린 동의서">
      {documents.map(doc => <li key={doc.id}>
        <a className="text-link" href={`${base}/${doc.id}/file`} download={doc.fileName}>{doc.fileName}</a>
        <span>{dateFormat.format(new Date(doc.uploadedAt))} · {doc.studentCount}명 · {sizeLabel(doc.size)}</span>
      </li>)}
    </ul>}
  </div>;
}
