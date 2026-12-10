import { useRef, useState, type KeyboardEvent } from "react";

const DAY = 86_400_000;
const weekdays = ["일", "월", "화", "수", "목", "금", "토"];
// Plain calendar dates ("YYYY-MM-DD") counted in UTC days, so no time zone or DST can shift a day.
// ponytail: Temporal.PlainDate would do this natively; switch once Safari ships it, without a polyfill dependency now.
const toDays = (date: string) => Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10)) / DAY;
const fromDays = (days: number) => new Date(days * DAY).toISOString().slice(0, 10);
const weekday = (date: string) => new Date(toDays(date) * DAY).getUTCDay();
export const addDays = (date: string, days: number) => fromDays(toDays(date) + days);
const firstOfMonth = (date: string, months = 0) =>
  new Date(Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1 + months, 1)).toISOString().slice(0, 10);
export const shortDate = (date: string) => `${+date.slice(5, 7)}.${+date.slice(8, 10)} ${weekdays[weekday(date)]}`;
/** "HH:mm" as 오전/오후 h:mm; 23:59 is the end of the day, shown as 자정 (24:00). */
export const timeLabel = (time: string) => {
  if (time === "23:59") return "자정 (24:00)";
  const hour = +time.slice(0, 2);
  return `${hour < 12 ? "오전" : "오후"} ${hour % 12 || 12}:${time.slice(3, 5)}`;
};
const quarterHours = Array.from({ length: 96 }, (_, i) => `${String(Math.floor(i / 4)).padStart(2, "0")}:${String(i % 4 * 15).padStart(2, "0")}`);
/** 15-minute steps; the end list also ends the day at 24:00. A saved time off the grid stays selectable. */
export function TimeSelect({ label, value, end = false, disabled, onChange }: {
  label: string; value: string; end?: boolean; disabled: boolean; onChange(value: string): void;
}) {
  const times = end ? [...quarterHours.slice(1), "23:59"] : quarterHours;
  const options = times.includes(value) ? times : [...times, value].sort();
  return <label className="period-time">
    <span>{label}</span>
    <select className="time-select" value={value} disabled={disabled} onChange={event => onChange(event.target.value)}>
      {options.map(time => <option key={time} value={time}>{timeLabel(time)}</option>)}
    </select>
  </label>;
}
/** Days from start to end, both included. */
export const spanDays = (start: string, end: string) => toDays(end) - toDays(start) + 1;

/**
 * Two months side by side, each with its own arrows (the right one can show the end month while the left keeps the start).
 * Click the first day, then the last. Arrow keys move one day or one week (one tab stop).
 * Days before today are shown lighter but stay selectable: a course may already have begun.
 */
export function DateRangeCalendar({ start, end, today, disabled, onChange }: {
  start: string; end: string; today: string; disabled: boolean;
  onChange(start: string, end: string): void;
}) {
  // [left, right] months; always left < right, so a day is never shown twice.
  const [views, setViews] = useState(() => {
    const left = firstOfMonth(start || today), right = end ? firstOfMonth(end) : "";
    return [left, right > left ? right : firstOfMonth(left, 1)];
  });
  const [focus, setFocus] = useState(start || today);
  const [hover, setHover] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const visible = (date: string) => views.includes(firstOfMonth(date));
  const tabbable = visible(focus) ? focus : views[0];
  // Moving one side onto the other pushes the other along by a month.
  function shift(side: number, months: number) {
    setViews(([left, right]) => {
      if (side === 0) { const next = firstOfMonth(left, months); return [next, next < right ? right : firstOfMonth(next, 1)]; }
      const next = firstOfMonth(right, months);
      return [next > left ? left : firstOfMonth(next, -1), next];
    });
  }
  const previewEnd = end || (start && hover > start ? hover : "");

  function pick(date: string) {
    if (disabled) return;
    setFocus(date);
    if (!start || end || date < start) onChange(date, "");
    else onChange(start, date);
  }
  function move(event: KeyboardEvent, date: string) {
    const step = ({ ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 } as Record<string, number>)[event.key];
    if (!step || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    const next = addDays(date, step);
    setFocus(next);
    const month = firstOfMonth(next);
    // The side the focus was on follows it, unless that would cross the other side.
    if (!visible(next)) setViews(([left, right]) =>
      firstOfMonth(date) === right && month > left || month > right ? [left, month] : [month, right]);
    requestAnimationFrame(() => root.current?.querySelector<HTMLButtonElement>(`[data-date="${next}"]`)?.focus());
  }

  return (
    <div className="range-calendar" ref={root} onMouseLeave={() => setHover("")}>
      <div className="range-calendar-months">
        {views.map((month, side) => {
          const year = +month.slice(0, 4), number = +month.slice(5, 7);
          const first = toDays(month), count = new Date(Date.UTC(year, number, 0)).getUTCDate();
          const cells = [...Array<string>(weekday(month)).fill(""), ...Array.from({ length: count }, (_, day) => fromDays(first + day))];
          const rows = Array.from({ length: Math.ceil(cells.length / 7) }, (_, row) => cells.slice(row * 7, row * 7 + 7));
          return <div className="range-calendar-month" key={month}>
            <div className="range-calendar-head">
              <button type="button" className="range-calendar-nav" aria-label={`${side ? "오른쪽" : "왼쪽"} 달력 이전 달`} disabled={disabled} onClick={() => shift(side, -1)}>‹</button>
              <h4 id={`range-${month}`}>{year}년 {number}월</h4>
              <button type="button" className="range-calendar-nav" aria-label={`${side ? "오른쪽" : "왼쪽"} 달력 다음 달`} disabled={disabled} onClick={() => shift(side, 1)}>›</button>
            </div>
            <table role="grid" aria-labelledby={`range-${month}`}>
              <thead><tr>{weekdays.map(name => <th key={name} scope="col" abbr={`${name}요일`}>{name}</th>)}</tr></thead>
              <tbody>{rows.map((row, r) => <tr key={r}>{row.map((date, c) => {
                if (!date) return <td key={c} />;
                const edge = date === start || date === end;
                const inRange = !!start && !!previewEnd && date > start && date < previewEnd;
                const label = `${year}년 ${number}월 ${+date.slice(8)}일 ${weekdays[weekday(date)]}요일${date === start ? ", 시작일" : ""}${date === end ? ", 종료일" : ""}${date === today ? ", 오늘" : ""}`;
                return <td key={c} data-range={edge ? (date === start ? "start" : "end") : inRange ? "in" : undefined}
                  data-span={start && previewEnd ? "yes" : undefined} aria-selected={edge || inRange}>
                  <button type="button" data-date={date} tabIndex={date === tabbable ? 0 : -1} aria-label={label} aria-disabled={disabled} data-past={date < today}
                    data-sunday={weekday(date) === 0} data-today={date === today}
                    onClick={() => pick(date)} onMouseEnter={() => setHover(date)} onKeyDown={event => move(event, date)}>
                    {+date.slice(8)}
                  </button>
                </td>;
              })}</tr>)}</tbody>
            </table>
          </div>;
        })}
      </div>
      <div className="range-calendar-foot">
        <button type="button" className="range-calendar-reset" disabled={disabled || !start} onClick={() => onChange("", "")}>↺ 초기화</button>
        <p aria-live="polite">{start && end ? <>{shortDate(start)} - {shortDate(end)} <strong>({spanDays(start, end)}일)</strong></>
          : start ? `${shortDate(start)} - 종료일을 고르세요` : "시작일을 고르세요"}</p>
      </div>
    </div>
  );
}
