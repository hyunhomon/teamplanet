import { useId, type ReactNode } from "react";
import { Label, Listbox, ListboxButton, ListboxOption, ListboxOptions } from "@headlessui/react";
import { clockMinutes, weekdays } from "@teamplanet/contracts";
import { durationText, scheduleTimes, toggleDay, weekdayLabels, withStartTime, type ScheduleDraft } from "../lib/course-schedule";

type TimeOption = { time: string; hint?: string };

/** A time button that opens every allowed slot at once as a compact grid, instead of a long native dropdown. */
function TimePicker({ label, value, options, disabled, onChange }: { label: string; value: string; options: TimeOption[]; disabled: boolean; onChange(time: string): void }) {
  return (
    <Listbox value={value} onChange={onChange} disabled={disabled}>
      <Label className="sr-only">{label}</Label>
      <ListboxButton className="time-picker-button">
        <span>{value}</span>
        <svg aria-hidden="true" viewBox="0 0 16 16" width="14" height="14"><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" /></svg>
      </ListboxButton>
      <ListboxOptions anchor={{ to: "bottom start", gap: 6 }} className="time-picker-options" data-hints={options.some(option => option.hint) || undefined}>
        {options.map(option => (
          <ListboxOption key={option.time} value={option.time} className="time-picker-option">
            <span>{option.time}</span>{option.hint && <small>{option.hint}</small>}
          </ListboxOption>
        ))}
      </ListboxOptions>
    </Listbox>
  );
}

/**
 * #101: weekday chips and a start–end pair on one line. Leaving every day off keeps the schedule unset.
 * `children` sits at the end of the same line (the editor's save button).
 */
export default function CourseScheduleFields({ value, onChange, error, children }: { value: ScheduleDraft; onChange(next: ScheduleDraft): void; error?: string; children?: ReactNode }) {
  const id = useId();
  const off = !value.days.length;
  const start = clockMinutes(value.startTime);
  const ends = scheduleTimes.filter(time => clockMinutes(time) > start)
    .map(time => ({ time, hint: durationText(clockMinutes(time) - start) }));
  const length = clockMinutes(value.endTime) - start;
  return (
    <fieldset className="course-schedule" aria-describedby={error ? `${id}-error` : off ? `${id}-help` : undefined}>
      <legend>수업 요일과 시간 <span className="course-schedule-optional">(선택)</span></legend>
      <div className="course-schedule-row">
        <div className="course-schedule-days" role="group" aria-label="수업 요일">
          {weekdays.map(day => (
            <button key={day} type="button" className="course-schedule-day" aria-pressed={value.days.includes(day)}
              onClick={() => onChange(toggleDay(value, day))}>{weekdayLabels[day]}</button>
          ))}
        </div>
        <div className="course-schedule-range" data-off={off || undefined}>
          <TimePicker label="시작 시각" value={value.startTime} disabled={off}
            options={scheduleTimes.slice(0, -1).map(time => ({ time }))} onChange={time => onChange(withStartTime(value, time))} />
          <span aria-hidden="true" className="course-schedule-dash">–</span>
          <TimePicker label="종료 시각" value={value.endTime} disabled={off} options={ends}
            onChange={time => onChange({ ...value, endTime: time })} />
          {!off && length > 0 && <span className="course-schedule-length">{durationText(length)}</span>}
        </div>
        {children}
      </div>
      {off && <p id={`${id}-help`} className="field-help">요일을 고르면 시간을 정할 수 있어요.</p>}
      {error && <p id={`${id}-error`} className="form-error" role="alert">{error}</p>}
    </fieldset>
  );
}
