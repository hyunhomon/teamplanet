import { Popover, PopoverButton, PopoverPanel } from '@headlessui/react';
import { CalendarDays } from 'lucide-react';
import { useEffect, useRef, useState, type ComponentPropsWithoutRef } from 'react';
import { cn } from '../foundations/cn';
import { FieldMessage, fieldClassName, fieldLabelClassName, textEntryClassName, useFieldControl, type TextField } from '../molecules/fields';
import { popoverMotion } from '../foundations/control-classes';
import { Calendar } from './calendar';
import { dateKey, parseDateKey } from './calendar-date';

type DateInputProps = Omit<ComponentPropsWithoutRef<typeof TextField>, 'type'>;
const dayMilliseconds = 86_400_000;

function dateError(value: string, min: DateInputProps['min'], max: DateInputProps['max'], step: DateInputProps['step'], defaultValue: DateInputProps['defaultValue']) {
  if (!value) return '';
  const time = parseDateKey(value)?.getTime();
  if (time === undefined) return '날짜를 YYYY-MM-DD 형식으로 입력해 주세요.';
  const minimum = parseDateKey(min)?.getTime();
  const maximum = parseDateKey(max)?.getTime();
  if (minimum !== undefined && time < minimum) return `${min} 이후 날짜를 선택해 주세요.`;
  if (maximum !== undefined && time > maximum) return `${max} 이전 날짜를 선택해 주세요.`;
  const interval = Number(step);
  if (interval > 0 && Number.isFinite(interval)) {
    const base = minimum ?? parseDateKey(defaultValue)?.getTime() ?? 0;
    const offset = (time - base) / dayMilliseconds / interval;
    if (Math.abs(offset - Math.round(offset)) > 1e-9) return '선택 가능한 날짜를 입력해 주세요.';
  }
  return '';
}

export function DateInput({ label, hint, error, className, value, defaultValue, min, max, step,
  disabled, readOnly, onChange, ...props }: DateInputProps) {
  const { noteId, control } = useFieldControl(props, hint, error);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const field = input.current;
    if (!field) return;
    const form = field.form;
    const validate = () => field.setCustomValidity(dateError(field.value, min, max, step, defaultValue));
    const onReset = () => queueMicrotask(validate);
    validate();
    form?.addEventListener('reset', onReset);
    return () => form?.removeEventListener('reset', onReset);
  }, [value, defaultValue, min, max, step, props.form]);

  return (
    <Popover className={fieldClassName}>
      {({ open, close }) => (
        <>
          <label htmlFor={control.id} className={fieldLabelClassName}>{label}</label>
          <div className="relative min-inline-0">
            <input {...props} {...control} ref={input} type="text" placeholder={props.placeholder ?? 'YYYY-MM-DD'}
              className={cn(textEntryClassName, 'pe-baro-control-lg', className)} value={value} defaultValue={defaultValue}
              disabled={disabled} readOnly={readOnly} onChange={(event) => {
                const field = event.currentTarget;
                field.setCustomValidity(dateError(field.value, min, max, step, defaultValue));
                onChange?.(event);
              }} />
            <PopoverButton className={cn(
              'baro-date-trigger absolute inset-y-0 end-1 my-auto grid size-baro-control-sm place-items-center rounded-baro-sm text-baro-on-surface-variant baro-icon-md pointer-coarse:end-0.5 pointer-coarse:size-baro-control-md',
              'disabled:cursor-not-allowed disabled:opacity-[.55]',
              '[&:enabled:is(:hover,[aria-expanded=true])]:bg-baro-hover-fill [&:enabled:is(:hover,[aria-expanded=true])]:text-baro-on-surface',
            )} disabled={disabled || readOnly} aria-haspopup="dialog"
              aria-label={`${label} 달력 ${open ? '닫기' : '열기'}`}>
              <CalendarDays aria-hidden="true" />
            </PopoverButton>
            <PopoverPanel
              anchor={{ to: 'bottom end', gap: 'var(--baro-space-1)', padding: 'var(--baro-space-3)' }}
              className={cn(
                'baro-date-panel z-70 box-border inline-[min(calc(100vw-2*var(--baro-space-3)),calc(17rem+2*var(--baro-space-2)+2px))] rounded-baro border border-baro-control-outline p-2 font-baro shadow-baro-popover',
                popoverMotion,
              )}
              data-baro-theme={input.current?.closest('[data-baro-theme]')?.getAttribute('data-baro-theme') ?? 'system'}
              data-baro-surface="auto" data-baro-overlay="" role="dialog" aria-label={`${label} 날짜 선택`} focus transition inert={!open}
            >
              <DatePicker value={input.current?.value ?? ''} min={min} max={max} isDateDisabled={(day) => Boolean(dateError(day, min, max, step, defaultValue))}
                onSelect={(day) => {
                  const field = input.current;
                  if (field && field.value !== day) {
                    // Deliver the same React change event as typing into the field.
                    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field, day);
                    field.dispatchEvent(new Event('input', { bubbles: true }));
                  }
                  close(input);
                }} />
            </PopoverPanel>
          </div>
          <FieldMessage id={noteId} hint={hint} error={error} />
        </>
      )}
    </Popover>
  );
}

function DatePicker({ value, min, max, isDateDisabled, onSelect }: {
  value: string; min: DateInputProps['min']; max: DateInputProps['max'];
  isDateDisabled: (day: string) => boolean; onSelect: (day: string) => void;
}) {
  const parsed = parseDateKey(value);
  const date = parsed && !isDateDisabled(value) ? value : undefined;
  const [month, setMonth] = useState(() => {
    const today = new Date();
    const current = parsed ?? new Date(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate()));
    const first = parseDateKey(min);
    const last = parseDateKey(max);
    if (first && current < first) return dateKey(first).slice(0, 7);
    if (last && current > last) return dateKey(last).slice(0, 7);
    return dateKey(current).slice(0, 7);
  });
  return <Calendar month={month} value={date} onMonthChange={setMonth} onChange={onSelect} isDateDisabled={isDateDisabled} autoFocus />;
}
