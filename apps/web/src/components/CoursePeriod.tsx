import { useEffect, useState, type SubmitEvent } from "react";
import { coursePilotResponseSchema, coursePilotSchema, type CoursePilotResponse } from "@teamplanet/contracts";
import { seoulDateTime, seoulInput } from "../lib/analysis-dashboard";
import type { SetupController } from "../lib/setup";
import { addDays, DateRangeCalendar, shortDate, TimeSelect } from "./DateRangeCalendar";
import { Button, TextField } from "./ui";

export function CoursePeriod({ pilot, courseId, controller, disabled }: {
  pilot: CoursePilotResponse | null;
  courseId: string;
  controller: SetupController;
  disabled: boolean;
}) {
  const [saved, setSaved] = useState(pilot);
  const [error, setError] = useState("");
  // Seoul wall-clock values "YYYY-MM-DDTHH:mm" of the saved period, or "".
  const start = saved?.startsAt ? seoulInput(saved.startsAt) : "";
  const end = saved?.endsAt ? seoulInput(saved.endsAt) : "";
  const today = seoulInput(new Date().toISOString()).slice(0, 10);
  // An empty period starts today and runs about one semester (15 weeks).
  // Times default to 0시 and 24시 (23:59).
  const [range, setRange] = useState(() => ({ start: start.slice(0, 10) || today, end: end.slice(0, 10) || addDays(today, 104) }));
  const [times, setTimes] = useState(() => ({ start: start.slice(11) || "00:00", end: end.slice(11) || "23:59" }));
  useEffect(() => { if (pilot) setSaved(pilot); }, [pilot]);
  // Copied during render, not in an effect, so the remounted calendar already opens on the saved months.
  const [synced, setSynced] = useState(`${start}|${end}`);
  if (synced !== `${start}|${end}`) {
    setSynced(`${start}|${end}`);
    if (start || end) {
      setRange({ start: start.slice(0, 10), end: end.slice(0, 10) });
      setTimes({ start: start.slice(11) || "00:00", end: end.slice(11) || "23:59" });
    }
  }
  if (!saved) return null;

  const savedVersion = saved.consentVersion ?? "";
  const consentField = <TextField name="consentVersion" label="종이 동의서 버전" required maxLength={100}
    defaultValue={savedVersion}
    hint="운영자가 전달한 승인 동의서에 적힌 버전을 그대로 입력하세요. 버전이 보이지 않으면 운영자에게 문의하세요." />;

  function save(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!range.start || !range.end) { setError("달력에서 시작일과 종료일을 고르세요."); return; }
    // An unchanged day and time keeps the saved instant exactly (seconds included).
    const from = `${range.start}T${times.start}`, to = `${range.end}T${times.end}`;
    const startsAt = from === start ? saved?.startsAt : seoulDateTime(from);
    const endsAt = to === end ? saved?.endsAt : seoulDateTime(to);
    if (!startsAt || !endsAt || Date.parse(startsAt) >= Date.parse(endsAt) || Date.parse(endsAt) <= Date.now()) {
      setError("시작은 종료보다 앞서야 하며, 종료는 현재보다 늦어야 합니다.");
      return;
    }
    const values = new FormData(event.currentTarget);
    const parsed = coursePilotSchema.safeParse({ startsAt, endsAt, consentVersion: String(values.get("consentVersion") ?? "").trim() });
    if (!parsed.success) {
      setError("동의서에 적힌 버전과 수업 기간을 확인해 주세요.");
      return;
    }
    setError("");
    void controller.mutate(`courses/${courseId}/pilot`, coursePilotResponseSchema, parsed.data, "PUT", "수업 기간을 저장했습니다.");
  }

  return <div className="setup-subtask">
    <h3 id="course-period-title">수업 기간</h3>
    <form key={savedVersion} className="setup-edit" aria-labelledby="course-period-title" onSubmit={save}>
      <fieldset disabled={disabled}>
        {/* Remounted when the saved period changes, so it opens on the saved months. */}
        <DateRangeCalendar key={`${start}|${end}`} start={range.start} end={range.end} today={today}
          disabled={disabled} onChange={(from, to) => setRange({ start: from, end: to })} />
        <div className="period-times">
          <TimeSelect label={`시작 시간${range.start ? ` · ${shortDate(range.start)}` : ""}`} value={times.start} disabled={disabled}
            onChange={value => setTimes(current => ({ ...current, start: value }))} />
          <TimeSelect label={`종료 시간${range.end ? ` · ${shortDate(range.end)}` : ""}`} value={times.end} end disabled={disabled}
            onChange={value => setTimes(current => ({ ...current, end: value }))} />
        </div>
        {saved.policyApproved ? <details className="setup-policy-notes">
          <summary>동의서 버전 변경</summary>
          <p>버전을 변경하면 수집 중인 팀이 중지되며 학생 동의를 다시 확인해야 합니다.</p>
          {consentField}
        </details> : consentField}
        <div className="setup-actions"><Button type="submit">저장</Button></div>
      </fieldset>
      {error && <p role="alert" className="form-error">{error}</p>}
    </form>
  </div>;
}
