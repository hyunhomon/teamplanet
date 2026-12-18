import { Dialog, DialogBackdrop, DialogPanel, DialogTitle } from "@headlessui/react";
import { useCallback, useEffect, useRef, useState } from "react";
import qrcode from "qrcode-generator";
import {
  joinCodeIssueResponseSchema, joinCodeStatusSchema, registrationListSchema, registrationResultSchema,
  type Registration, type RegistrationWarning,
} from "@teamplanet/contracts";
import { Badge, Button } from "./ui";

const warningLabels: Record<RegistrationWarning, string> = {
  duplicate_number: "학번 중복 제출", duplicate_email: "메일 중복 제출", number_taken: "이미 등록된 학번", email_taken: "이미 등록된 메일",
  name_taken: "이미 등록된 이름", not_in_roster: "명단에 없음", ambiguous_name: "명단에 같은 이름 여럿",
};
type Schema<T> = { safeParse(value: unknown): { success: true; data: T } | { success: false } };

/**
 * #93: the course QR and the registrations waiting for the professor. The server only flags problems;
 * flagged rows start unchecked and nothing becomes a student until "확정".
 */
export default function CourseRegistration({ courseId, disabled, onConfirmed }: { courseId: string; disabled: boolean; onConfirmed: () => void }) {
  const [showQr, setShowQr] = useState(false);
  const [open, setOpen] = useState(false), [qr, setQr] = useState<{ url: string; image: string } | null>(null);
  const [pending, setPending] = useState<Registration[]>([]), [checked, setChecked] = useState<Set<string>>(new Set());
  const [error, setError] = useState(""), [notice, setNotice] = useState(""), [busy, setBusy] = useState(false);
  // Rows the professor ticked or unticked keep that choice; the rest follow the pre-check.
  const touched = useRef(new Set<string>());

  const request = useCallback(async <T,>(path: string, schema: Schema<T>, method = "GET", body?: unknown) => {
    const response = await fetch(`/v1/courses/${courseId}/${path}`, { method, credentials: "same-origin", cache: "no-store",
      signal: AbortSignal.timeout(12000), headers: { Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}) });
    const parsed = schema.safeParse(await response.json().catch(() => null));
    if (!response.ok || !parsed.success) throw new Error(response.status === 409 ? "CONFLICT" : "FAILED");
    return parsed.data;
  }, [courseId]);

  const load = useCallback(async () => {
    const [status, list] = await Promise.all([request("join-code", joinCodeStatusSchema), request("registrations", registrationListSchema)]);
    setOpen(status.open);
    setPending(list.registrations);
    setChecked(current => new Set(list.registrations
      .filter(r => touched.current.has(r.id) ? current.has(r.id) : !r.warnings.length).map(r => r.id)));
  }, [request]);

  useEffect(() => {
    setQr(null); setPending([]); setChecked(new Set()); touched.current = new Set(); setError(""); setNotice("");
    if (!courseId) return;
    void load().catch(() => setError("등록 현황을 불러오지 못했습니다."));
  }, [courseId, load]);
  // While the QR is up, students keep arriving: refresh the list every few seconds.
  useEffect(() => {
    if (!open) return;
    const timer = window.setInterval(() => void load().catch(() => {}), 5000);
    return () => window.clearInterval(timer);
  }, [open, load]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true); setError(""); setNotice("");
    try { await action(); } catch (e) {
      setError(e instanceof Error && e.message === "CONFLICT" ? "이미 있는 학번이 섞여 있습니다. 겹치는 등록을 버리고 다시 확정하세요." : "처리하지 못했습니다. 다시 시도하세요.");
    } finally { setBusy(false); }
  };
  const show = () => run(async () => {
    const issued = await request("join-code", joinCodeIssueResponseSchema, "POST");
    const code = qrcode(0, "M"); code.addData(issued.joinUrl); code.make();
    setQr({ url: issued.joinUrl, image: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(code.createSvgTag(6, 16))}` });
    setOpen(true);
    setShowQr(true);
  });
  const close = () => run(async () => { await request("join-code", joinCodeStatusSchema, "DELETE"); setQr(null); setOpen(false); });
  const decide = (kind: "confirm" | "discard", ids: string[]) => run(async () => {
    const result = await request(`registrations/${kind}`, registrationResultSchema, "POST", { ids });
    setNotice(kind === "confirm" ? `${result.confirmed}명을 확정했습니다.` : `${result.discarded}건을 버렸습니다.`);
    await load();
    if (kind === "confirm") onConfirmed();
  });
  const toggle = (id: string) => {
    touched.current.add(id);
    setChecked(current => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  };
  const selected = pending.filter(r => checked.has(r.id)).map(r => r.id);
  const flagged = pending.filter(r => r.warnings.length).length;

  return <div className="registration">
    <div className="registration-actions">
      <Button disabled={disabled || busy} onClick={() => qr ? setShowQr(true) : void show()}>{open ? "QR 다시 띄우기" : "QR 띄우기"}</Button>
      {open && <Button variant="secondary" disabled={disabled || busy} onClick={() => void close()}>QR 닫기</Button>}
    </div>
    <Dialog open={showQr && !!qr} onClose={setShowQr} className="setup-dialog">
      <DialogBackdrop className="setup-dialog-backdrop registration-qr-backdrop" />
      <div className="setup-dialog-position"><DialogPanel className="setup-dialog-panel registration-qr-panel">
        <div className="qa-heading"><DialogTitle as="h2">학생 등록 QR</DialogTitle>
          <Button variant="secondary" onClick={() => setShowQr(false)}>팝업 닫기</Button>
        </div>
        {qr && <figure className="registration-qr">
          <img width="640" height="640" src={qr.image} alt="수업 참여 QR" />
          <figcaption><a className="text-link" href={qr.url} target="_blank" rel="noreferrer noopener">학생 등록 링크 열기 ↗</a></figcaption>
        </figure>}
      </DialogPanel></div>
    </Dialog>
    {error && <p role="alert" className="form-error">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {pending.length > 0 && <div className="registration-pending">
      <h3>등록 대기 <span className="setup-count">{pending.length}명</span>{flagged > 0 && <Badge tone="warning">확인 필요 {flagged}</Badge>}</h3>
      <div className="registration-table-wrap"><table className="registration-table">
        <thead><tr><th scope="col" aria-label="선택" /><th scope="col">학번</th><th scope="col">이름</th>
          <th scope="col">학과</th><th scope="col">학년</th><th scope="col">Slack 메일</th><th scope="col">확인</th></tr></thead>
        <tbody>{pending.map(r => <tr key={r.id} data-flagged={r.warnings.length > 0}>
          <td><input type="checkbox" checked={checked.has(r.id)} onChange={() => toggle(r.id)} aria-label={`${r.name} 선택`} /></td>
          <td>{r.studentNumber}</td><td>{r.name}</td><td>{r.department}</td><td>{r.grade}</td><td>{r.slackEmail}</td>
          <td><span className="registration-warnings">{r.warnings.map(w => <Badge key={w} tone="warning">{warningLabels[w]}</Badge>)}</span></td>
        </tr>)}</tbody>
      </table></div>
      <div className="setup-actions">
        <Button variant="secondary" disabled={disabled || busy || !selected.length} onClick={() => void decide("discard", selected)}>버리기</Button>
        <Button disabled={disabled || busy || !selected.length} onClick={() => void decide("confirm", selected)}>확정 ({selected.length}명)</Button>
      </div>
    </div>}
  </div>;
}
