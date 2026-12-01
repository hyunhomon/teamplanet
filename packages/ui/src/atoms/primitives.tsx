import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import { cn } from '../foundations/cn';
import { statusInk } from '../foundations/control-classes';
import type { StatusTone } from '../foundations/types';

type BadgeTone = 'neutral' | StatusTone;

const badgeLightInk = {
  info: '[--badge-light-ink:var(--baro-primary-text)]',
  success: '[--badge-light-ink:var(--baro-success)]',
  warning: '[--badge-light-ink:var(--baro-warning)]',
  danger: '[--badge-light-ink:var(--baro-danger)]',
} satisfies Record<StatusTone, string>;

export function Badge({ tone = 'neutral', className, children, ...props }: ComponentPropsWithoutRef<'span'> & { tone?: BadgeTone; children: ReactNode }) {
  return <span {...props} className={cn(
    'baro-badge inline-flex inline-fit max-inline-full min-block-6 items-center gap-1 rounded-full px-2 baro-type-label-md baro-icon-sm wrap-anywhere',
    tone === 'neutral'
      ? 'text-baro-on-surface bg-[light-dark(color-mix(in_srgb,var(--baro-surface-neutral,var(--baro-surface)),var(--baro-primary-container)_28%),var(--baro-surface-selected,var(--baro-secondary-container)))]'
      : [statusInk[tone], badgeLightInk[tone], 'text-[color:light-dark(var(--badge-light-ink),var(--baro-status-ink))] bg-[light-dark(color-mix(in_srgb,currentColor_12%,#fff),color-mix(in_srgb,currentColor_12%,transparent))]'],
    className,
  )} data-tone={tone}>{children}</span>;
}

export interface SurfaceProps extends ComponentPropsWithoutRef<'div'> {
  surface?: 'auto' | 'base' | 'canvas' | 'muted';
}

export function Surface({ surface = 'auto', ...props }: SurfaceProps) {
  return <div data-baro-surface={surface} {...props} />;
}

export function Card({ className, ...props }: SurfaceProps) {
  return <Surface {...props} className={cn('baro-card rounded-baro-lg border border-baro-divider text-baro-on-surface', className)} />;
}

const skeletonSize = {
  text: 'inline-full block-3 rounded-[999px]',
  block: 'inline-full block-baro-control-md rounded-baro-sm',
  circle: 'inline-baro-control-md block-auto aspect-square rounded-[50%]',
};

export interface SkeletonProps {
  variant?: 'text' | 'block' | 'circle';
  className?: string;
  style?: ComponentPropsWithoutRef<'span'>['style'];
}

export function Skeleton({ variant = 'block', className, style }: SkeletonProps) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'baro-skeleton pointer-events-none block motion-safe:animate-baro-pulse',
        'bg-[color-mix(in_srgb,var(--baro-surface-neutral,var(--baro-surface)),light-dark(var(--baro-on-surface-variant),var(--baro-on-surface))_14%)]',
        skeletonSize[variant], className,
      )}
      data-variant={variant}
      style={style}
    />
  );
}
