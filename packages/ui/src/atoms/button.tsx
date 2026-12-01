import { LoaderCircle } from 'lucide-react';
import type { ComponentPropsWithRef } from 'react';
import { cn } from '../foundations/cn';
import { pressMotion } from '../foundations/control-classes';

export interface ButtonProps extends ComponentPropsWithRef<'button'> {
  variant?: 'primary' | 'solid' | 'secondary' | 'ghost' | 'danger';
  size?: 'small' | 'medium' | 'icon';
  loading?: boolean;
}

const variants = {
  primary: [
    '[--button-bg:var(--baro-primary)] [--button-fg:var(--baro-on-primary)] [--button-hover:var(--baro-primary-hover)]',
    '[&:disabled:not([aria-busy=true])]:bg-[var(--baro-surface-control,var(--baro-surface-container-high))]',
    '[&:disabled:not([aria-busy=true])]:text-baro-on-surface-variant',
  ],
  solid: '[--button-bg:var(--baro-secondary)] [--button-fg:var(--baro-on-secondary)] [--button-hover:var(--baro-secondary-hover)]',
  secondary: [
    '[--button-bg:var(--baro-surface-control,var(--baro-surface))] [--button-fg:var(--baro-on-surface)]',
    '[--button-hover:var(--baro-surface-control-hover,var(--baro-surface-container))] border-baro-control-outline',
  ],
  ghost: '[--button-bg:transparent] [--button-fg:var(--baro-on-surface-variant)] [--button-hover:var(--baro-surface-hover,var(--baro-surface-container))]',
  danger: [
    '[--button-bg:var(--baro-danger-container)] [--button-fg:var(--baro-danger)]',
    '[--button-hover:color-mix(in_srgb,var(--baro-danger)_16%,var(--baro-surface))]',
  ],
} satisfies Record<NonNullable<ButtonProps['variant']>, string | string[]>;

const standardSize = '[--button-size:2.25rem] [--button-icon:var(--baro-icon-md)] pointer-coarse:[--button-size:var(--baro-control-lg)]';
const sizes = {
  medium: [standardSize, 'px-3 baro-type-button'],
  small: [
    '[--button-size:var(--baro-control-sm)] [--button-icon:var(--baro-icon-sm)] pointer-coarse:[--button-size:var(--baro-control-md)]',
    'px-2 baro-type-button-sm',
  ],
  icon: [standardSize, 'inline-(--button-size) p-0 baro-type-button'],
};

export function Button({
  variant = 'primary',
  size = 'medium',
  loading = false,
  disabled,
  type = 'button',
  className,
  children,
  ...props
}: ButtonProps) {
  return (
    <button
      {...props}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || props['aria-busy']}
      className={cn(
        'baro-button inline-flex max-inline-full min-block-(--button-size) items-center justify-center gap-2 rounded-baro-sm border border-transparent py-1 wrap-anywhere',
        'bg-(--button-bg) text-(color:--button-fg) [&>svg]:flex-none [&>svg]:size-(--button-icon)',
        'enabled:cursor-pointer [&:enabled:hover]:bg-(--button-hover) disabled:cursor-not-allowed disabled:opacity-[.62]',
        'aria-busy:cursor-wait aria-busy:opacity-[var(--baro-button-busy-opacity,.8)]',
        pressMotion, variants[variant], sizes[size], className,
      )}
      data-variant={variant}
      data-size={size}
    >
      {loading && <LoaderCircle className="baro-spinner motion-safe:animate-baro-spin" size={16} aria-hidden="true" />}
      {children}
    </button>
  );
}
