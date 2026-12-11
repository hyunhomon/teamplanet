import { useEffect, useState, type FormEvent } from "react";
import {
  joinCodeSchema, joinLookupResponseSchema, joinProfileResponseSchema, joinResponseSchema, joinRosterResponseSchema, miniIpipItems,
  personalityFactorLabels, personalityFactors, personalityScale, type PersonalityScores,
} from "@teamplanet/contracts";
import { Button, TextField } from "./ui";

type Joined = { courseName: string; inquiryUrl: string };
type Phase = { kind: "loading" } | { kind: "closed" } | { kind: "form"; courseName: string }
  | ({ kind: "test" } & Joined) | ({ kind: "done"; scores: PersonalityScores } & Joined);

async function post(path: string, body: unknown) {
  const response = await fetch(`/v1${path}`, { method: "POST", credentials: "omit", cache: "no-store", signal: AbortSignal.timeout(12000),
    headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { status: response.status, data: await response.json().catch(() => null) as unknown };
}

/** #93: the course QR lands here. The code stays in the fragment, so it is never sent to the page server. */
export default function StudentJoin() {
  const [code] = useState(() => typeof window === "undefined" ? "" : window.location.hash.slice(1));
  const [phase, setPhase] = useState<Phase>({ kind: "loading" });
  const [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ studentNumber: "", name: "", department: "", grade: "", slackEmail: "" });
  const field = (key: keyof typeof form) => ({ value: form[key], onChange: (e: { target: { value: string } }) => setForm(f => ({ ...f, [key]: e.target.value })) });

  useEffect(() => {
    if (!joinCodeSchema.safeParse(code).success) { setPhase({ kind: "closed" }); return; }
    void post("/join/lookup", { code }).then(({ status, data }) => {
      const parsed = joinLookupResponseSchema.safeParse(data);
      setPhase(status === 200 && parsed.success ? { kind: "form", courseName: parsed.data.courseName } : { kind: "closed" });
    }, () => setPhase({ kind: "closed" }));
  }, [code]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (phase.kind !== "form" || busy) return;
    setBusy(true); setError("");
    try {
      const { status, data } = await post("/join", { code, ...form, grade: Number(form.grade) });
      const done = joinResponseSchema.safeParse(data);
      if (status === 201 && done.success) setPhase({ kind: "test", ...done.data });
      else setError(status === 400 ? "입력 내용을 확인하세요. 학번은 숫자·영문 4~20자, 학년은 1~6입니다."
        : status === 404 ? "QR이 닫혔거나 바뀌었습니다. 화면의 QR을 다시 찍어 주세요."
        : status === 409 ? "등록 대기 인원이 너무 많습니다. 교수에게 알려 주세요." : "제출하지 못했습니다. 다시 시도하세요.");
    } catch { setError("제출하지 못했습니다. 다시 시도하세요."); } finally { setBusy(false); }
  }

  return <section className="student-flow" aria-labelledby="join-title">
    <h1 id="join-title">수업 참여</h1>
    {phase.kind === "loading" && <p role="status">QR을 확인하고 있습니다.</p>}
    {phase.kind === "closed" && <p role="alert" className="form-error">QR이 닫혔거나 바뀌었습니다. 화면의 QR을 다시 찍어 주세요.</p>}
    {(phase.kind === "test" || phase.kind === "done") && <>
      <p role="status">{phase.courseName}에 제출했습니다. 교수가 확인하면 등록됩니다.</p>
      {/* The personal link exists only in this answer: losing it means asking the professor by email. */}
      <p>내 문의 링크: <a className="text-link" href={phase.inquiryUrl}>{phase.inquiryUrl.replace(/#.*/, "")}</a></p>
      <p className="field-help">이 링크는 다시 볼 수 없습니다. 북마크해 두세요.</p>
    </>}
    {phase.kind === "test" && <PersonalityTest code={code} access={new URL(phase.inquiryUrl).hash.slice(1)} self={form.name.trim()}
      onDone={scores => setPhase({ ...phase, kind: "done", scores })} />}
    {phase.kind === "done" && <PersonalityResult scores={phase.scores} />}
    {phase.kind === "form" && <form className="student-join-form" onSubmit={e => void submit(e)}>
      <p className="student-join-course">{phase.courseName}</p>
      <TextField label="학번" required inputMode="text" autoComplete="off" maxLength={20} {...field("studentNumber")} />
      <TextField label="이름" required autoComplete="name" maxLength={40} {...field("name")} />
      <TextField label="학과" required maxLength={60} {...field("department")} />
      <div className="ds-field">
        <label htmlFor="join-grade" className="ds-label">학년</label>
        <select id="join-grade" className="ds-input" required {...field("grade")}>
          <option value="" disabled>선택</option>
          {[1, 2, 3, 4, 5, 6].map(grade => <option key={grade} value={grade}>{grade}학년</option>)}
        </select>
      </div>
      <TextField label="Slack 계정 메일" type="email" required autoComplete="email" maxLength={254} {...field("slackEmail")} />
      {error && <p role="alert" className="form-error">{error}</p>}
      <Button type="submit" disabled={busy}>{busy ? "제출 중…" : "제출"}</Button>
    </form>}
  </section>;
}

/** #72: Mini-IPIP answers and up to two classmates to keep apart. Used only for team matching. */
function PersonalityTest({ code, access, self, onDone }: { code: string; access: string; self: string; onDone(scores: PersonalityScores): void }) {
  const [answers, setAnswers] = useState<(number | null)[]>(() => miniIpipItems.map(() => null));
  const [roster, setRoster] = useState<{ id: string; displayName: string }[]>([]);
  const [avoid, setAvoid] = useState<string[]>([]);
  const [error, setError] = useState(""), [busy, setBusy] = useState(false);
  useEffect(() => {
    void post("/join/roster", { code }).then(({ data }) => {
      const parsed = joinRosterResponseSchema.safeParse(data);
      if (parsed.success) setRoster(parsed.data.students.filter(student => student.displayName !== self));
    }, () => {});
  }, [code, self]);
  const left = answers.filter(answer => answer === null).length;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || left) return;
    setBusy(true); setError("");
    try {
      const { status, data } = await post("/join/profile", { code, access, answers, avoid });
      const done = joinProfileResponseSchema.safeParse(data);
      if (status === 200 && done.success) onDone(done.data.scores);
      else setError(status === 404 ? "QR이 닫혔거나 명단이 바뀌었습니다. 교수에게 알려 주세요." : status === 400 ? "본인은 고를 수 없습니다." : "제출하지 못했습니다. 다시 시도하세요.");
    } catch { setError("제출하지 못했습니다. 다시 시도하세요."); } finally { setBusy(false); }
  }

  return <form className="personality-form" onSubmit={e => void submit(e)} aria-labelledby="personality-title">
    <h2 id="personality-title">성격 검사</h2>
    <ol className="personality-items">
      {miniIpipItems.map((item, i) => <li key={item.text}>
        <fieldset className="personality-item">
          <legend>{item.text}</legend>
          <div className="personality-scale">
            {personalityScale.map((label, value) => <label key={label}>
              <input type="radio" name={`item-${i}`} required checked={answers[i] === value + 1}
                onChange={() => setAnswers(current => current.map((answer, j) => j === i ? value + 1 : answer))} />
              <span>{label}</span>
            </label>)}
          </div>
        </fieldset>
      </li>)}
    </ol>
    {roster.length > 0 && <fieldset className="personality-avoid">
      <legend>같은 팀이 되지 않았으면 하는 학생 (최대 2명)</legend>
      {roster.map(student => <label key={student.id} className="personality-avoid-option">
        <input type="checkbox" checked={avoid.includes(student.id)} disabled={!avoid.includes(student.id) && avoid.length >= 2}
          onChange={e => setAvoid(current => e.target.checked ? [...current, student.id] : current.filter(id => id !== student.id))} />
        {student.displayName}
      </label>)}
      <p className="field-help">고른 학생과 다른 학생에게는 보이지 않습니다.</p>
    </fieldset>}
    {error && <p role="alert" className="form-error">{error}</p>}
    <Button type="submit" disabled={busy || left > 0}>{busy ? "제출 중…" : left ? `${left}문항 남음` : "검사 제출"}</Button>
  </form>;
}

function PersonalityResult({ scores }: { scores: PersonalityScores }) {
  return <section className="personality-result" aria-labelledby="personality-result-title">
    <h2 id="personality-result-title">내 성격 검사 결과</h2>
    <dl>
      {personalityFactors.map(factor => <div key={factor}>
        <dt>{personalityFactorLabels[factor]}</dt>
        <dd><meter min={4} max={20} value={scores[factor]} aria-label={`${personalityFactorLabels[factor]} ${scores[factor]}점 (4~20)`} /> {scores[factor]}</dd>
      </div>)}
    </dl>
  </section>;
}
