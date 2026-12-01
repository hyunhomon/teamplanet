import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Button } from '../atoms/button';
import { dateKey, isSupportedYear, parseDateKey } from './calendar-date';

const dayNames = ['일', '월', '화', '수', '목', '금', '토'];
const dayOffset: Readonly<Partial<Record<string, number>>> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
const calendarArrow = 'inline-(--button-size) p-0';

function addDays(date: Date, days: number) {
  const next = new Date(date);
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

function addMonths(date: Date, months: number) {
  const next = new Date(date);
  next.setUTCMonth(next.getUTCMonth() + months);
  return next;
}

export function Calendar({ month, value, onMonthChange, onChange, autoFocus = false, isDateDisabled }: {
  month: string; value?: string; onMonthChange: (month: string) => void; onChange: (day: string) => void;
  autoFocus?: boolean; isDateDisabled?: (day: string) => boolean;
}) {
  const [focusDate, setFocusDate] = useState(value);
  const requestedFocus = useRef<'initial' | 'keyboard' | null>(autoFocus ? 'initial' : null);
  const grid = useRef<HTMLTableElement>(null);

  useEffect(() => {
    if (!requestedFocus.current) return;
    const target = grid.current?.querySelector<HTMLButtonElement>('[data-date][tabindex="0"]');
    if (target) {
      target.focus({ preventScroll: requestedFocus.current === 'initial' });
      requestedFocus.current = null;
    }
  }, [focusDate, month]);

  const start = parseDateKey(`${month}-01`);
  if (!start) return null;
  const startKey = dateKey(start);
  const first = start.getUTCDay();
  const previousMonth = addMonths(start, -1);
  const nextMonth = addMonths(start, 1);
  const dayCount = addDays(nextMonth, -1).getUTCDate();
  const monthLabel = `${start.getUTCFullYear()}년 ${start.getUTCMonth() + 1}월`;
  const hasDate = (day?: string) => day?.slice(0, 7) === month && !!parseDateKey(day);
  const tabDate = hasDate(focusDate) ? focusDate : hasDate(value) ? value : startKey;

  function moveFocus(event: KeyboardEvent, date: Date) {
    const distance = dayOffset[event.key];
    if (distance === undefined && event.key !== 'Home' && event.key !== 'End') return;
    event.preventDefault();
    const next = addDays(date, distance ?? (event.key === 'Home' ? -date.getUTCDay() : 6 - date.getUTCDay()));
    if (!isSupportedYear(next)) return;
    const key = dateKey(next);
    if (key === dateKey(date)) return;
    requestedFocus.current = 'keyboard';
    setFocusDate(key);
    if (key.slice(0, 7) !== month) onMonthChange(key.slice(0, 7));
  }

  return (
    <div className="baro-calendar min-w-0 w-[min(100%,17rem)] text-baro-on-surface [--calendar-grid-width:min(100%,calc(7*var(--baro-control-md)+8*var(--baro-space-1)))]">
      <div className="baro-calendar-header mb-1 flex inline-(--calendar-grid-width) items-center justify-between gap-1 baro-type-label-lg">
        <Button variant="ghost" size="small" className={calendarArrow} aria-label="이전 달" disabled={!isSupportedYear(previousMonth)} onClick={() => onMonthChange(dateKey(previousMonth).slice(0, 7))}><ChevronLeft size={17} aria-hidden="true" /></Button>
        <strong role="status">{monthLabel}</strong>
        <Button variant="ghost" size="small" className={calendarArrow} aria-label="다음 달" disabled={!isSupportedYear(nextMonth)} onClick={() => onMonthChange(dateKey(nextMonth).slice(0, 7))}><ChevronRight size={17} aria-hidden="true" /></Button>
      </div>
      <table ref={grid} className="inline-(--calendar-grid-width) table-fixed border-separate border-spacing-1 text-center tabular-nums baro-type-label-md" aria-label={monthLabel}>
        <thead><tr>{dayNames.map((day) => <th scope="col" key={day} className="py-1 text-baro-on-surface-variant">{day}</th>)}</tr></thead>
        <tbody>{Array.from({ length: Math.ceil((dayCount + first) / 7) }, (_, week) => (
          <tr key={week}>{Array.from({ length: 7 }, (_, weekday) => {
            const offset = week * 7 + weekday - first;
            if (offset < 0 || offset >= dayCount) return <td key={weekday} />;
            const date = addDays(start, offset);
            const key = dateKey(date);
            const disabled = isDateDisabled?.(key);
            return <td key={weekday}><button
              className="grid aspect-square inline-full place-items-center rounded-baro-sm p-0 [&:not([aria-pressed=true]):hover]:bg-baro-hover-fill aria-pressed:bg-baro-primary-container aria-pressed:text-baro-on-primary-container aria-disabled:cursor-not-allowed aria-disabled:opacity-50 motion-safe:[transition:background-color_var(--baro-motion-fast)_ease-out,color_var(--baro-motion-fast)_ease-out] motion-reduce:transition-none"
              type="button" data-date={key} tabIndex={key === tabDate ? 0 : -1}
              aria-label={`${monthLabel} ${offset + 1}일`} aria-pressed={value === key} aria-disabled={disabled || undefined}
              onClick={() => { if (!disabled) { setFocusDate(key); onChange(key); } }}
              onKeyDown={(event) => moveFocus(event, date)}
            >{offset + 1}</button></td>;
          })}</tr>
        ))}</tbody>
      </table>
    </div>
  );
}
