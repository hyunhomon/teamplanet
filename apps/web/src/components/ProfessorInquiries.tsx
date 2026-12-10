import { useEffect, useState } from "react";
import { Badge, Button, TextareaField, TextField } from "./ui";
import { inquiryListSchema, inquirySchema, inquirySettingsSchema, type Inquiry } from "@teamplanet/contracts";
import { inquiryRequest } from "../lib/inquiries";

const acknowledge = { parse: (value: unknown) => value };
const inquiryTime = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", dateStyle: "medium", timeStyle: "short" });

export default function ProfessorInquiries({ courseId }: { courseId: string }) {
  const [days, setDays] = useState("");
  const [configured, setConfigured] = useState(false);
  const [items, setItems] = useState<Inquiry[]>([]);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);
  const [now, setNow] = useState(Date.now());

  async function refresh() {
    setItems([]);
    const [settings, list] = await Promise.all([
      inquiryRequest(`/courses/${courseId}/inquiry-settings`, inquirySettingsSchema, undefined, true),
      inquiryRequest(`/courses/${courseId}/inquiries`, inquiryListSchema, undefined, true),
    ]);
    setDays(settings.days?.toString() ?? "");
    setConfigured(settings.days !== null);
    setItems(list.inquiries);
    setMessage(settings.cleanupError
      ? "문의 자동 삭제 실패. 다음 자동 정리에서 재시도합니다. 운영 확인이 필요합니다."
      : "");
  }

  async function perform(action: () => Promise<void>) {
    setBusy(true);
    setError("");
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

  const visibleItems = items.filter(item => Date.parse(item.expiresAt) > now);
  const settings = <section className="setup-task" aria-labelledby="inquiry-settings-title">
        <h2 id="inquiry-settings-title">문의 보관 기간</h2>
        <p>{configured ? "변경한 기간은 앞으로 접수되는 문의에 적용됩니다." : "기본 기한은 없습니다. 보관 기간을 저장하면 학생이 문의를 보낼 수 있습니다."}</p>
        <form className="setup-edit" onSubmit={event => {
          event.preventDefault();
          void perform(async () => {
            await inquiryRequest(`/courses/${courseId}/inquiry-settings`, acknowledge, { days: Number(days) }, true, "PUT");
            await refresh();
          });
        }}>
          <fieldset disabled={busy}>
            <div className="setup-fields">
              <TextField label="접수 후 답변 기한·자동 삭제 일수 n" type="number" min="1" step="1" required value={days} onChange={event => setDays(event.target.value)} />
            </div>
            <Button variant="secondary" type="submit">문의 기한 저장</Button>
          </fieldset>
        </form>
      </section>;
  const inbox = <section className="setup-task" aria-labelledby="prof-inquiries-title" aria-busy={busy}>
        <div className="setup-task-heading">
          <h2 id="prof-inquiries-title">받은 문의</h2>
          <Button variant="ghost" disabled={busy} onClick={() => void perform(refresh)}>새로고침</Button>
        </div>
        {!busy && !error && visibleItems.length === 0 && <p className="setup-empty">접수된 문의가 없습니다.</p>}
        {visibleItems.map(item => (
          <article className="setup-inquiry" key={item.id}>
            <div className="setup-inquiry-meta">
              <p>접수 <time dateTime={item.receivedAt}>{inquiryTime.format(new Date(item.receivedAt))}</time> · 만료 <time dateTime={item.expiresAt}>{inquiryTime.format(new Date(item.expiresAt))}</time> ({item.days}일)</p>
              <Badge tone={item.answer ? "success" : "neutral"}>{item.answer ? "답변 완료" : "미답변"}</Badge>
            </div>
            <p className="setup-inquiry-copy">{item.body}</p>
            {item.answer && <p className="setup-inquiry-copy">현재 답변 · {item.answer}</p>}
            <form className="setup-edit" onSubmit={event => {
              event.preventDefault();
              void perform(async () => {
                await inquiryRequest(`/inquiries/${item.id}/answer`, inquirySchema, { answer: answers[item.id] ?? "" }, true, "PUT");
                setAnswers({});
                await refresh();
              });
            }}>
              <TextareaField label="답변" required maxLength={4000} value={answers[item.id] ?? ""} onChange={event => setAnswers({ ...answers, [item.id]: event.target.value })} />
              <Button variant="secondary" type="submit" disabled={busy}>답변 저장</Button>
            </form>
            <details className="setup-policy-notes">
              <summary>철회·정정 요청 처리</summary>
              <p>요청 내용과 본인을 확인한 뒤 실제 철회 또는 정정을 처리하세요. 문의가 접수되어도 동의 상태는 유지됩니다.</p>
              <div className="setup-actions">
                {(["withdrawal", "correction"] as const).map(kind => (
                  <Button key={kind} variant="secondary" disabled={busy} onClick={() => void perform(async () => {
                    await inquiryRequest(`/inquiries/${item.id}/action`, acknowledge, { kind }, true);
                    await refresh();
                    setMessage(kind === "withdrawal" ? "철회를 처리하고 관련 작업을 중지했습니다." : "정정 요청에 따라 결과를 무효화했습니다. 재분석·검토가 필요합니다.");
                  })}>{kind === "withdrawal" ? "본인 요청 확인 후 동의 철회 처리" : "정정 요청 확인 후 결과 무효화"}</Button>
                ))}
              </div>
            </details>
          </article>
        ))}
      </section>;
  return (
    <>
      {message && <p className="form-notice" role="status">{message}</p>}
      {error && <p className="form-error" role="alert">{error}</p>}
      {configured ? <>{inbox}{settings}</> : <>{settings}{inbox}</>}
    </>
  );
}
