import { AlertTriangle, CircleAlert, CircleCheck, Info } from 'lucide-react';
import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import { cn } from '../foundations/cn';
import { statusInk } from '../foundations/control-classes';
import type { StatusTone } from '../foundations/types';

export interface EmptyStateProps extends Omit<ComponentPropsWithoutRef<'div'>, 'children' | 'title'> {
  title: string;
  description?: string;
  icon?: ReactNode;
  actions?: ReactNode;
  tone?: 'neutral' | 'danger';
}

export function EmptyState({ title, description, icon, actions, tone = 'neutral', className, ...props }: EmptyStateProps) {
  return (
    <div data-baro-surface="auto" {...props} className={cn(
      'baro-empty grid justify-items-center gap-2 rounded-baro border border-dashed border-baro-divider p-3 text-center text-baro-on-surface',
      '[--baro-surface-neutral:light-dark(color-mix(in_srgb,var(--baro-surface-tone),var(--baro-surface)_68%),var(--baro-surface-tone))]',
      className,
    )} data-tone={tone}>
      {icon && <span className={cn(
        'baro-empty-icon grid size-baro-control-sm place-items-center rounded-baro-sm bg-baro-control-fill baro-icon-md',
        tone === 'danger' ? 'text-baro-danger' : 'text-baro-on-surface-variant',
      )} aria-hidden="true">{icon}</span>}
      <div className="baro-empty-copy grid min-w-0 gap-0.5">
        <strong className="baro-type-label-lg">{title}</strong>
        {description && <p className="m-0 max-w-[34ch] break-keep wrap-anywhere text-baro-on-surface-variant baro-type-description">{description}</p>}
      </div>
      {actions && <div className="baro-empty-actions flex flex-wrap justify-center gap-2">{actions}</div>}
    </div>
  );
}

const noticeIcon = { info: Info, success: CircleCheck, warning: AlertTriangle, danger: CircleAlert };
export const feedbackFrame = 'rounded-baro gap-3 px-4 text-baro-on-surface baro-type-body-sm';
export const noticeFrame = [
  feedbackFrame, 'grid items-start py-3',
  '[--baro-surface-fill:color-mix(in_srgb,var(--baro-status-ink)_8%,transparent)] [--baro-surface-hover:color-mix(in_srgb,var(--baro-status-ink)_15%,transparent)]',
];
export const messageIcon = 'baro-message-icon inline-baro-icon-md block-baro-icon-md flex-none self-start mbs-[calc((1lh-var(--baro-icon-md))/2)] text-(color:--baro-status-ink)';
export const messageBody = 'text-baro-on-surface-variant baro-type-description';
export const feedbackDismiss = 'min-block-baro-control-sm inline-baro-control-sm block-baro-control-sm flex-none [--button-icon:var(--baro-icon-sm)]';

export function Notice({ tone = 'info', title, children, role, className }: {
  tone?: StatusTone;
  title: string;
  children: ReactNode;
  role?: 'alert' | 'status';
  className?: string;
}) {
  const Icon = noticeIcon[tone];
  return (
    <div className={cn('baro-notice grid-cols-[var(--baro-icon-md)_minmax(0,1fr)]', noticeFrame, statusInk[tone], className)} data-baro-surface="base" data-tone={tone} role={role}>
      <Icon className={messageIcon} aria-hidden="true" />
      <div className="baro-message-copy grid gap-0.5 wrap-anywhere">
        <strong className="baro-type-label-lg">{title}</strong><div className={messageBody}>{children}</div>
      </div>
    </div>
  );
}
