import { useEffect, useState, type SubmitEvent } from "react";
import { consentFormVersion, coursePilotResponseSchema, coursePilotSchema, type CoursePilotResponse } from "@teamplanet/contracts";
import { seoulDateTime, seoulInput } from "../lib/analysis-dashboard";
import type { SetupController } from "../lib/setup";
import { DateRangeCalendar, shortDate, TimeSelect } from "./DateRangeCalendar";
import { type ClassDay, endAfterWeeks, MAX_WEEKS, periodWeeks, SEMESTER_WEEKS, semesterOptions, suggestedSemester } from "../lib/semester";
import { Button } from "./ui";

export function CoursePeriod({ pilot, courseId, controller, disabled, classDays = [] }: {
  pilot: CoursePilotResponse | null;
  courseId: string;
  /** The course's saved class days: a semester then starts on the first of them from 3.2 or 9.1. */
  classDays?: readonly ClassDay[];
  controller: SetupController;
  disabled: boolean;
}) {
  const [saved, setSaved] = useState(pilot);
  const [error, setError] = useState("");
  // Seoul wall-clock values "YYYY-MM-DDTHH:mm" of the saved period, or "".
  const start = saved?.startsAt ? seoulInput(saved.startsAt) : "";
  const end = saved?.endsAt ? seoulInput(saved.endsAt) : "";
  const today = seoulInput(new Date().toISOString()).slice(0, 10);
  const semesters = semesterOptions(today, classDays);
  // An unsaved period starts as a whole 14-week semester from the first class day, so most professors only press 저장.
  const [range, setRange] = useState(() => {
    if (start || end) return { start: start.slice(0, 10), end: end.slice(0, 10) };
    const { start: from, end: to } = suggestedSemester(today, classDays);
    return { start: from, end: to };
  });
  const [calendarVersion, setCalendarVersion] = useState(0);
  const dayKey = classDays.join(",");
  // Changing the class days moves a still-unsaved suggestion to the new first class day.
  useEffect(() => {
    if (start || end) return;
    const { start: from, end: to } = suggestedSemester(today, classDays);
    setRange({ start: from, end: to });
    setCalendarVersion(version => version + 1);
  }, [dayKey]);
  const weeks = range.start && range.end ? periodWeeks(range.start, range.end) : 0;
  function selectPeriod(period: typeof range) {
    setRange(period);
    setCalendarVersion(version => version + 1);
    setError("");
  }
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
    // #94: one form ("test") for new courses; a course that already has a version keeps it, so saving never pauses its teams.
    const parsed = coursePilotSchema.safeParse({ startsAt, endsAt, consentVersion: saved?.consentVersion ?? consentFormVersion });
    if (!parsed.success) {
      setError("수업 기간을 확인해 주세요.");
      return;
    }
    setError("");
    void controller.mutate(`courses/${courseId}/pilot`, coursePilotResponseSchema, parsed.data, "PUT", "수업 기간을 저장했습니다.");
  }

  return <div className="setup-subtask">
    <h3 id="course-period-title">수업 기간</h3>
    <form className="setup-edit" aria-labelledby="course-period-title" onSubmit={save}>
      <fieldset disabled={disabled}>
        <div className="period-presets" role="group" aria-label="학기">
          {semesters.map(term => (
            <button type="button" key={term.start} className="period-preset"
              aria-pressed={range.start === term.start && range.end === term.end} onClick={() => selectPeriod({ start: term.start, end: term.end })}>
              <strong>{term.year}년 {term.term}학기</strong>
              <span>{shortDate(term.start)} ~ {shortDate(term.end)} · {SEMESTER_WEEKS}주</span>
            </button>
          ))}
          <button type="button" className="period-preset" onClick={() => selectPeriod({ start: "", end: "" })}
            aria-pressed={!semesters.some(term => range.start === term.start && range.end === term.end)}>
            <strong>직접 고르기</strong><span>달력에서 시작일과 종료일</span>
          </button>
        </div>
        <DateRangeCalendar key={`${start}|${end}|${calendarVersion}`} start={range.start} end={range.end} today={today}
          disabled={disabled} onChange={(from, to) => setRange({ start: from, end: to })} />
        {range.start && <div className="period-length">
          <span className="period-length-label">수업 기간</span>
          {range.end
            ? <>
                <span className="period-stepper">
                  <button type="button" aria-label="1주 줄이기" disabled={weeks <= 1}
                    onClick={() => selectPeriod({ start: range.start, end: endAfterWeeks(range.start, weeks - 1) })}>−</button>
                  <output aria-live="polite">{weeks}주</output>
                  <button type="button" aria-label="1주 늘리기" disabled={weeks >= MAX_WEEKS}
                    onClick={() => selectPeriod({ start: range.start, end: endAfterWeeks(range.start, weeks + 1) })}>+</button>
                </span>
                <span className="period-length-end">{shortDate(range.end)} 종료</span>
              </>
            : <Button variant="secondary" onClick={() => selectPeriod({ start: range.start, end: endAfterWeeks(range.start, SEMESTER_WEEKS) })}>
                {SEMESTER_WEEKS}주로 채우기 · {shortDate(endAfterWeeks(range.start, SEMESTER_WEEKS))} 종료
              </Button>}
        </div>}
        {range.start && range.end && <div className="period-times">
          <TimeSelect label={`시작 시간${range.start ? ` · ${shortDate(range.start)}` : ""}`} value={times.start} disabled={disabled}
            onChange={value => setTimes(current => ({ ...current, start: value }))} />
          <TimeSelect label={`종료 시간${range.end ? ` · ${shortDate(range.end)}` : ""}`} value={times.end} end disabled={disabled}
            onChange={value => setTimes(current => ({ ...current, end: value }))} />
        </div>}
        <div className="setup-actions"><Button type="submit">저장</Button></div>
      </fieldset>
      {error && <p role="alert" className="form-error">{error}</p>}
    </form>
  </div>;
}
