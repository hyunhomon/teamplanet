
import { useEffect, useState } from "react";
import { Badge, Button, TextareaField, TextField } from "./ui";
import { inquiryListSchema, inquirySchema, inquirySettingsSchema, type Inquiry } from "@teamplanet/contracts";
import { inquiryRequest } from "../lib/inquiries";

const acknowledge = { parse: (value: unknown) => value };
const inquiryTime = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "medium", timeStyle: "short" });
const inquiryDay = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", year: "numeric" });
const shortDay = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric" });
const pageSize = 6;

function deadline(expiresAt: string, now: number) {
  const expires = Date.parse(expiresAt);
  if (inquiryDay.format(expires) === inquiryDay.format(now)) return { label: "오늘 만료", tone: "danger" } as const;
  if (expires - now <= 24 * 60 * 60 * 1000) return { label: "24시간 이내 만료", tone: "warning" } as const;
  return { label: `${shortDay.format(expires)} 만료`, tone: "neutral" } as const;
}

export default function ProfessorInquiries({ courseId }: { courseId: string }) {
  const [days, setDays] = useState("");
  const [savedDays, setSavedDays] = useState<number | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [items, setItems] = useState<Inquiry[]>([]);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [cleanupError, setCleanupError] = useState(false);
  const [busy, setBusy] = useState(true);
  const [now, setNow] = useState(Date.now());
  const [answered, setAnswered] = useState(false);
  const [page, setPage] = useState(0);
  const [selectedId, setSelectedId] = useState<string>();

  async function refresh() {
    setItems([]);
    const [settings, list] = await Promise.all([
      inquiryRequest(`/courses/${courseId}/inquiry-settings`, inquirySettingsSchema, undefined, true),
      inquiryRequest(`/courses/${courseId}/inquiries`, inquiryListSchema, undefined, true),
    ]);
    setDays(settings.days?.toString() ?? "");
    setSavedDays(settings.days);
    setItems(list.inquiries);
    setCleanupError(!!settings.cleanupError);
  }

  async function perform(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await action();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "연결을 확인하세요.");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    void perform(refresh);
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const visible = items.filter(item => Date.parse(item.expiresAt) > now);
  const pending = visible.filter(item => !item.answer).sort((a, b) => Date.parse(a.expiresAt) - Date.parse(b.expiresAt));
  const completed = visible.filter(item => item.answer).sort((a, b) => Date.parse(b.answeredAt ?? b.receivedAt) - Date.parse(a.answeredAt ?? a.receivedAt));
  const list = answered ? completed : pending;
  const lastPage = Math.max(0, Math.ceil(list.length / pageSize) - 1);
  const currentPage = Math.min(page, lastPage);
  const pageItems = list.slice(currentPage * pageSize, currentPage * pageSize + pageSize);
  const selected = pageItems.find(item => item.id === selectedId) ?? pageItems[0];
  const urgent = pending.filter(item => deadline(item.expiresAt, now).tone !== "neutral").length;
  const settingsVisible = savedDays === null || settingsOpen;

  return <>
    {cleanupError && <p className="form-error" role="alert">문의 자동 삭제에 실패했습니다. 다음 자동 정리에서 다시 시도합니다.</p>}
    <section className="setup-task" aria-labelledby="inquiry-settings-title">
      <div className="qa-heading">
        <h2 id="inquiry-settings-title">문의 보관 기간 {savedDays !== null && <Badge tone="neutral">{savedDays}일</Badge>}</h2>
        {savedDays !== null && <Button variant="ghost" aria-expanded={settingsVisible} aria-controls="inquiry-settings" onClick={() => setSettingsOpen(value => !value)}>
          {settingsVisible ? "접기" : "변경"}
        </Button>}
      </div>
      <div id="inquiry-settings" hidden={!settingsVisible}>
        {savedDays === null && <p>보관 기간을 저장해야 학생이 문의를 보낼 수 있습니다.</p>}
        <form className="setup-edit" onSubmit={event => {
          event.preventDefault();
          void perform(async () => {
            await inquiryRequest(`/courses/${courseId}/inquiry-settings`, acknowledge, { days: Number(days) }, true, "PUT");
            await refresh();
            setSettingsOpen(false);
            setMessage("문의 보관 기간을 저장했습니다.");
          });
        }}>
          <fieldset disabled={busy}>
            <div className="setup-fields">
              <TextField label="접수 후 답변 기한·자동 삭제 일수 n" type="number" min="1" step="1" required value={days} onChange={event => setDays(event.target.value)} />
            </div>
            <Button type="submit">문의 기한 저장</Button>
          </fieldset>
        </form>
      </div>
    </section>
    <section className="setup-task" aria-labelledby="prof-inquiries-title" aria-busy={busy}>
      <div className="qa-heading">
        <h2 id="prof-inquiries-title">받은 문의 {urgent > 0 && <Badge tone="warning">기한 임박 {urgent}건</Badge>}</h2>
        <Button variant="secondary" disabled={busy} onClick={() => void perform(refresh)}>새로고침</Button>
      </div>
      {message && <p className="form-notice" role="status">{message}</p>}
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="qa-split qa-inbox">
        <div className="qa-frame">
          <div className="qa-tabs" role="group" aria-label="문의 상태">
            <Button variant="ghost" aria-pressed={!answered} onClick={() => { setAnswered(false); setPage(0); setSelectedId(undefined); }}>미답변 {pending.length}</Button>
            <Button variant="ghost" aria-pressed={answered} onClick={() => { setAnswered(true); setPage(0); setSelectedId(undefined); }}>답변 완료 {completed.length}</Button>
          </div>
          {!list.length && !busy && <p className="qa-pane">{answered ? "답변을 완료한 문의가 없습니다." : "답변을 기다리는 문의가 없습니다."}</p>}
          <ul className="qa-list" aria-label="문의 목록">
            {pageItems.map(item => {
              const due = deadline(item.expiresAt, now);
              return <li key={item.id}>
                <button className="qa-list-button qa-inquiry-choice" type="button" aria-pressed={item.id === selected?.id} onClick={() => setSelectedId(item.id)}>
                  <span className="qa-ellipsis">{item.body}</span>
                  <Badge tone={due.tone}>{due.label}</Badge>
                </button>
              </li>;
            })}
          </ul>
          {lastPage > 0 && <div className="qa-pagination">
            <Button variant="secondary" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>이전</Button>
            <span>{currentPage + 1} / {lastPage + 1}</span>
            <Button variant="secondary" disabled={currentPage === lastPage} onClick={() => setPage(currentPage + 1)}>다음</Button>
          </div>}
        </div>
        {selected && <article className="qa-frame qa-pane qa-inquiry-detail" key={selected.id} aria-label="선택한 문의">
          <div className="qa-heading">
            <h3>문의 내용</h3>
            <Badge tone={deadline(selected.expiresAt, now).tone}>{deadline(selected.expiresAt, now).label}</Badge>
          </div>
          <small>접수 <time dateTime={selected.receivedAt}>{inquiryTime.format(new Date(selected.receivedAt))}</time> · 만료 <time dateTime={selected.expiresAt}>{inquiryTime.format(new Date(selected.expiresAt))}</time></small>
          <p className="setup-inquiry-copy">{selected.body}</p>
          {selected.answer && <p className="setup-inquiry-copy"><strong>현재 답변</strong><br /><span>{selected.answer}</span></p>}
          <form className="setup-edit" onSubmit={event => {
            event.preventDefault();
            void perform(async () => {
              const saved = await inquiryRequest(`/inquiries/${selected.id}/answer`, inquirySchema, { answer: answers[selected.id] ?? "" }, true, "PUT");
              setItems(current => current.map(item => item.id === saved.id ? saved : item));
              setAnswers(current => Object.fromEntries(Object.entries(current).filter(([id]) => id !== saved.id)));
              setSelectedId(undefined);
              setMessage("답변을 저장했습니다.");
            });
          }}>
            <TextareaField label="답변" placeholder="학생에게 보낼 답변을 작성하세요" required maxLength={4000} value={answers[selected.id] ?? ""}
              onChange={event => setAnswers(current => ({ ...current, [selected.id]: event.target.value }))} />
            <Button type="submit" disabled={busy}>답변 저장</Button>
          </form>
          <details className="qa-disclosure">
            <summary>철회·정정 요청 처리</summary>
            <div className="qa-pane">
              <p>요청 내용과 본인을 확인한 뒤 처리하세요.</p>
              <div className="setup-actions">
                {(["withdrawal", "correction"] as const).map(kind => (
                  <Button key={kind} variant="secondary" disabled={busy} onClick={() => void perform(async () => {
                    await inquiryRequest(`/inquiries/${selected.id}/action`, acknowledge, { kind }, true);
                    await refresh();
                    setMessage(kind === "withdrawal" ? "철회를 처리하고 관련 작업을 중지했습니다." : "정정 요청에 따라 결과를 무효화했습니다. 재분석·검토가 필요합니다.");
                  })}>{kind === "withdrawal" ? "본인 확인 후 동의 철회" : "정정 확인 후 결과 무효화"}</Button>
                ))}
              </div>
            </div>
          </details>
        </article>}
      </div>
    </section>
  </>;
}
