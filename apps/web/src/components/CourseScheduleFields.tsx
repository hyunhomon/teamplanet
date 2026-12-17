import { useId } from "react";
import { weekdays } from "@teamplanet/contracts";
import { scheduleTimes, toggleDay, weekdayLabels, withStartTime, type ScheduleDraft } from "../lib/course-schedule";

/** #101: weekday toggles and a 09:00–22:00 start/end pair. Leaving every day off keeps the schedule unset. */
export default function CourseScheduleFields({ value, onChange, error }: { value: ScheduleDraft; onChange(next: ScheduleDraft): void; error?: string }) {
  const id = useId();
  const off = !value.days.length;
  return (
    <fieldset className="course-schedule" aria-describedby={`${id}-help${error ? ` ${id}-error` : ""}`}>
      <legend>수업 요일과 시간 <span className="course-schedule-optional">(선택)</span></legend>
      <div className="course-schedule-days" role="group" aria-label="수업 요일">
        {weekdays.map(day => (
          <button key={day} type="button" className="course-schedule-day" aria-pressed={value.days.includes(day)}
            onClick={() => onChange(toggleDay(value, day))}>{weekdayLabels[day]}</button>
        ))}
      </div>
      <div className="course-schedule-times">
        <label>
          <span className="sr-only">시작 시각</span>
          <select value={value.startTime} disabled={off} onChange={event => onChange(withStartTime(value, event.target.value))}>
            {scheduleTimes.slice(0, -1).map(time => <option key={time} value={time}>{time}</option>)}
          </select>
        </label>
        <span aria-hidden="true">–</span>
        <label>
          <span className="sr-only">종료 시각</span>
          <select value={value.endTime} disabled={off} onChange={event => onChange({ ...value, endTime: event.target.value })}>
            {scheduleTimes.slice(1).map(time => <option key={time} value={time}>{time}</option>)}
          </select>
        </label>
      </div>
      <p id={`${id}-help`} className="field-help">{off ? "요일을 고르면 시간을 정할 수 있어요. 나중에 수업 관리에서 바꿀 수 있습니다." : "09:00~22:00, 30분 단위"}</p>
      {error && <p id={`${id}-error`} className="form-error" role="alert">{error}</p>}
    </fieldset>
  );
}
