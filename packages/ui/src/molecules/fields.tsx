import {
  Checkbox as HeadlessCheckbox, Description, Field, Label, Listbox, ListboxButton, ListboxOption, ListboxOptions,
  Radio, RadioGroup as HeadlessRadioGroup, Switch as HeadlessSwitch,
} from '@headlessui/react';
import { Check, ChevronDown } from 'lucide-react';
import { useId } from 'react';
import type { ComponentPropsWithRef } from 'react';
import { cn } from '../foundations/cn';
import { popoverMotion } from '../foundations/control-classes';

export const fieldClassName = 'baro-field grid gap-2 min-w-0';
export const fieldLabelClassName = 'baro-label text-baro-on-surface baro-type-label-lg';
const inputClassName = [
  'baro-input box-border w-full rounded-baro-sm border border-baro-control-outline bg-baro-field-fill px-3 py-2 text-baro-on-surface baro-type-body-sm',
  'min-block-baro-control-md pointer-coarse:min-block-baro-control-lg disabled:cursor-not-allowed disabled:opacity-[.55]',
  'aria-invalid:border-[color:color-mix(in_srgb,var(--baro-danger)_65%,var(--baro-surface-outline,var(--baro-outline)))]',
];
export const textEntryClassName = [
  ...inputClassName,
  'placeholder:text-baro-on-surface-variant placeholder:opacity-100 pointer-coarse:[font-size:1rem]',
  '[&:is(input,textarea):focus]:border-[color:color-mix(in_srgb,var(--baro-surface-outline,var(--baro-outline)),var(--baro-focus)_64%)]',
  'forced-colors:[&:is(input,textarea):focus]:[border-color:Highlight]',
];

type FieldCopy = {
  label: string;
  hint?: string;
  error?: string;
};

type FieldInputProps = ComponentPropsWithRef<'input'> & FieldCopy;
type FieldTextareaProps = ComponentPropsWithRef<'textarea'> & FieldCopy;
type FieldControl = Pick<FieldInputProps, 'id' | 'aria-describedby' | 'aria-invalid'>;

export function useFieldControl(props: FieldControl, hint?: string, error?: string) {
  const autoId = useId();
  const id = props.id ?? autoId;
  const noteId = `${id}-note`;
  const describedBy = [props['aria-describedby'], hint || error ? noteId : undefined].filter(Boolean).join(' ');

  return {
    noteId,
    control: { id, 'aria-describedby': describedBy || undefined, 'aria-invalid': error ? true : props['aria-invalid'] },
  };
}

export function FieldMessage({ id, hint, error }: { id: string; hint?: string; error?: string }) {
  if (!hint && !error) return null;
  return <span id={id} className="text-baro-on-surface-variant baro-type-body-sm data-[invalid=true]:text-baro-danger" data-invalid={Boolean(error)}>{error || hint}</span>;
}

export function TextField({ label, hint, error, className, ...props }: FieldInputProps) {
  const { noteId, control } = useFieldControl(props, hint, error);
  return (
    <div className={fieldClassName}>
      <label htmlFor={control.id} className={fieldLabelClassName}>{label}</label>
      <input {...props} {...control} className={cn(textEntryClassName, className)} />
      <FieldMessage id={noteId} hint={hint} error={error} />
    </div>
  );
}

export function TextareaField({ label, hint, error, className, rows = 3, ...props }: FieldTextareaProps) {
  const { noteId, control } = useFieldControl(props, hint, error);
  return (
    <div className={fieldClassName}>
      <label htmlFor={control.id} className={fieldLabelClassName}>{label}</label>
      <textarea {...props} {...control} rows={rows} className={cn(
        textEntryClassName, 'block min-block-[calc(2*var(--baro-control-md))] resize-y pointer-coarse:min-block-[calc(2*var(--baro-control-md))]', className,
      )} />
      <FieldMessage id={noteId} hint={hint} error={error} />
    </div>
  );
}

type ChoiceProps = {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
};

const choiceField = 'group/choice inline-fit flex max-inline-full items-center gap-2 data-disabled:opacity-[.55]';
const choiceLabel = 'grid min-block-baro-control-sm cursor-pointer content-center text-baro-on-surface baro-type-body-sm wrap-anywhere group-data-disabled/choice:cursor-not-allowed';
const choiceControl = [
  'relative grid flex-none cursor-pointer border border-baro-control-line bg-baro-field-fill text-baro-on-primary',
  'before:absolute before:-inset-1 data-disabled:cursor-not-allowed data-checked:border-baro-primary data-checked:bg-baro-primary',
  'motion-safe:[transition:background-color_var(--baro-motion-fast)_ease-out,border-color_var(--baro-motion-fast)_ease-out]',
];
const checkMotion = 'motion-safe:[transition:opacity_var(--baro-motion-fast)_ease-out,transform_var(--baro-motion-fast)_ease-out]';

export function Checkbox({ label, checked, onChange, disabled }: ChoiceProps) {
  return (
    <Field as="div" disabled={disabled} className={choiceField}>
      <HeadlessCheckbox checked={checked} onChange={onChange} className={cn(
        choiceControl, 'baro-checkbox group/check size-baro-icon-lg place-items-center rounded-sm baro-icon-sm',
      )}>
        <Check size={13} strokeWidth={3} aria-hidden="true" className={cn(
          'opacity-0 group-data-checked/check:opacity-100 motion-safe:group-not-data-checked/check:[transform:scale(.8)]', checkMotion,
        )} />
      </HeadlessCheckbox>
      <Label className={choiceLabel}>{label}</Label>
    </Field>
  );
}

export function Switch({ label, checked, onChange, disabled }: ChoiceProps) {
  return (
    <Field as="div" disabled={disabled} className={choiceField}>
      <HeadlessSwitch checked={checked} onChange={onChange} className={cn(
        choiceControl, 'baro-switch group/switch inline-baro-control-md block-6 items-center justify-items-start rounded-[999px] p-1',
      )}>
        <span className="size-baro-icon-sm rounded-[50%] bg-baro-on-surface-variant group-data-checked/switch:bg-baro-on-primary group-data-checked/switch:[transform:translateX(var(--baro-space-4))] motion-safe:[transition:transform_var(--baro-motion)]" />
      </HeadlessSwitch>
      <Label className={choiceLabel}>{label}</Label>
    </Field>
  );
}

type SelectOption = { value: string; label: string; disabled?: boolean };

export function Select({ label, value, onChange, options, disabled }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: SelectOption[];
  disabled?: boolean;
}) {
  return (
    <Field as="div" className={fieldClassName}>
      <Label className={fieldLabelClassName}>{label}</Label>
      <Listbox value={value} onChange={onChange} disabled={disabled}>
        {({ open }) => (
          <div className="baro-select relative">
            <ListboxButton className={cn(
              inputClassName,
              'baro-select-button flex items-center justify-between gap-2 text-start baro-icon-md wrap-anywhere',
              '[&:enabled:is(:hover,[aria-expanded=true])]:bg-[var(--baro-surface-control-hover,var(--baro-secondary-container))]',
            )}>
              {options.find((option) => option.value === value)?.label ?? '선택'}
              <ChevronDown size={16} className="text-baro-on-surface-variant" aria-hidden="true" />
            </ListboxButton>
            <ListboxOptions className={cn(
              'baro-select-options absolute inset-x-0 z-4 max-block-[calc(7*var(--baro-control-sm))] overflow-auto rounded-baro border border-baro-control-outline p-1 shadow-baro-popover',
              '[inset-block-start:calc(100%+var(--baro-space-1))]', popoverMotion,
            )} data-baro-surface="auto" data-baro-overlay="" modal={false} transition inert={!open}>
              {options.map((option) => (
                <ListboxOption key={option.value} value={option.value} disabled={option.disabled} className={cn(
                  'baro-select-option group/option flex min-block-baro-control-sm cursor-pointer items-center justify-between gap-2 rounded-baro-sm px-2 py-1 text-baro-on-surface baro-type-body-sm baro-icon-sm wrap-anywhere',
                  'data-focus:not-data-selected:bg-baro-hover-fill data-selected:bg-baro-selected-fill data-selected:text-baro-primary-text data-disabled:cursor-not-allowed data-disabled:opacity-50',
                )}>
                  {option.label}
                  <Check size={15} className="invisible group-data-selected/option:visible" aria-hidden="true" />
                </ListboxOption>
              ))}
            </ListboxOptions>
          </div>
        )}
      </Listbox>
    </Field>
  );
}

export interface RadioOption {
  value: string;
  label: string;
  description?: string;
  disabled?: boolean;
}

export function RadioGroup({ label, value, onChange, options, disabled, className }: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: readonly RadioOption[];
  disabled?: boolean;
  className?: string;
}) {
  return (
    <HeadlessRadioGroup aria-label={label} value={value} onChange={onChange} disabled={disabled} className={cn('baro-radio-group grid gap-[var(--baro-radio-gap,var(--baro-space-2))]', className)}>
      {options.map((option) => (
        <Field as="div" key={option.value} disabled={option.disabled || disabled} className="data-disabled:opacity-[.55]">
          <Radio value={option.value} className={cn(
            'baro-radio group/radio grid min-block-baro-control-lg cursor-pointer grid-cols-[var(--baro-icon-lg)_minmax(0,1fr)] items-center gap-3 rounded-baro-sm px-3 py-[var(--baro-radio-padding,var(--baro-space-2))]',
            '[&:not([data-disabled],[data-checked]):hover]:bg-baro-hover-fill data-checked:bg-baro-selected-fill data-disabled:cursor-not-allowed',
            'motion-safe:[transition:background-color_var(--baro-motion-fast)_ease-out]',
          )}>
            <span className={cn(
              'baro-radio-mark box-border grid size-baro-icon-lg place-items-center rounded-[50%] border border-baro-control-line',
              'group-data-checked/radio:border-baro-primary group-data-checked/radio:bg-baro-primary group-data-checked/radio:text-baro-on-primary',
              'motion-safe:[transition:background-color_var(--baro-motion-fast)_ease-out,border-color_var(--baro-motion-fast)_ease-out]',
              'forced-colors:group-data-checked/radio:[forced-color-adjust:none] forced-colors:group-data-checked/radio:[background:Highlight] forced-colors:group-data-checked/radio:[border-color:Highlight] forced-colors:group-data-checked/radio:[color:HighlightText]',
            )}><Check size={14} strokeWidth={2.5} aria-hidden="true" className={cn(
              'opacity-0 group-data-checked/radio:opacity-100 motion-safe:group-not-data-checked/radio:[transform:scale(.8)]', checkMotion,
            )} /></span>
            <div className="grid gap-0.5 wrap-anywhere">
              <Label as="span" passive className={fieldLabelClassName}>{option.label}</Label>
              {option.description && <Description as="span" className="text-baro-on-surface-variant baro-type-description">{option.description}</Description>}
            </div>
          </Radio>
        </Field>
      ))}
    </HeadlessRadioGroup>
  );
}
