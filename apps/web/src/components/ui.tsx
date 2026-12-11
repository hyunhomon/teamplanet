import { Button as PrimitiveButton, Input as PrimitiveInput, Textarea as PrimitiveTextarea } from "@headlessui/react";
import { clsx } from "clsx";
import { useId, type AriaAttributes, type ComponentProps } from "react";

type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";

export function Button({ variant = "primary", className, type = "button", ...props }: ComponentProps<"button"> & { variant?: ButtonVariant }) {
  return <PrimitiveButton {...props} type={type} className={clsx("ds-button", `ds-button-${variant}`, className)} data-variant={variant} />;
}

type FieldAccessibility = Pick<AriaAttributes, "aria-describedby" | "aria-labelledby" | "aria-invalid">;

// Headless UI owns these attributes. Forward the explicit browser associations at the native element.
function NativeInput({ accessibility, ...props }: ComponentProps<"input"> & { accessibility: FieldAccessibility }) {
  return <input {...props} {...accessibility} />;
}

function NativeTextarea({ accessibility, ...props }: ComponentProps<"textarea"> & { accessibility: FieldAccessibility }) {
  return <textarea {...props} {...accessibility} />;
}

export function Input({ className, "aria-describedby": description, "aria-labelledby": label, "aria-invalid": invalid, ...props }: ComponentProps<"input">) {
  const accessibility = { "aria-describedby": description, "aria-labelledby": label, "aria-invalid": invalid };
  return <PrimitiveInput {...props} as={NativeInput} accessibility={accessibility} className={clsx("ds-input", className)} />;
}

function Textarea({ className, "aria-describedby": description, "aria-labelledby": label, "aria-invalid": invalid, ...props }: ComponentProps<"textarea">) {
  const accessibility = { "aria-describedby": description, "aria-labelledby": label, "aria-invalid": invalid };
  return <PrimitiveTextarea {...props} as={NativeTextarea} accessibility={accessibility} className={clsx("ds-input", "ds-textarea", className)} />;
}

type BadgeTone = "neutral" | "accent" | "success" | "warning" | "danger";

export function Badge({ tone = "neutral", className, ...props }: ComponentProps<"span"> & { tone?: BadgeTone }) {
  return <span {...props} className={clsx("ds-badge", `ds-badge-${tone}`, className)} data-tone={tone} />;
}

type FieldCopy = { label: string; hint?: string; error?: string };
type FieldAttributes = Pick<ComponentProps<"input">, "id" | "aria-describedby" | "aria-invalid">;

function useFieldControl(props: FieldAttributes, message: string | undefined, invalid: boolean) {
  const autoId = useId();
  const id = props.id ?? autoId;
  const noteId = `${id}-note`;
  const describedBy = [props["aria-describedby"], message && noteId].filter(Boolean).join(" ");

  return {
    noteId,
    attributes: { id, "aria-describedby": describedBy || undefined, "aria-invalid": invalid || props["aria-invalid"] },
  };
}

export function TextField({ label, hint, error, ...props }: ComponentProps<"input"> & FieldCopy) {
  const message = error || hint;
  const { noteId, attributes } = useFieldControl(props, message, Boolean(error));

  return (
    <div className="ds-field">
      <label htmlFor={attributes.id} className="ds-label">{label}</label>
      <Input {...props} {...attributes} />
      {message && <span id={noteId} className="ds-help" data-invalid={Boolean(error)}>{message}</span>}
    </div>
  );
}

export function TextareaField({ label, hint, error, rows = 3, ...props }: ComponentProps<"textarea"> & FieldCopy) {
  const message = error || hint;
  const { noteId, attributes } = useFieldControl(props, message, Boolean(error));

  return (
    <div className="ds-field">
      <label htmlFor={attributes.id} className="ds-label">{label}</label>
      <Textarea {...props} {...attributes} rows={rows} />
      {message && <span id={noteId} className="ds-help" data-invalid={Boolean(error)}>{message}</span>}
    </div>
  );
}
