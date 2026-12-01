import { ArrowLeft, ArrowUpRight, LoaderCircle } from 'lucide-react';
import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import { cn } from '../foundations/cn';
import { pressMotion } from '../foundations/control-classes';
import { Button, type ButtonProps } from './button';

export function ActionLink({ external = false, className, children, ...props }: ComponentPropsWithoutRef<'a'> & { external?: boolean }) {
  return (
    <a {...props} className={cn('baro-action-link inline-flex items-center gap-1 rounded-sm text-baro-primary-text baro-type-body-sm underline decoration-1 underline-offset-[.2em] hover:text-baro-primary-hover [&>svg]:flex-none motion-safe:[transition:color_var(--baro-motion-fast)_ease-out]', className)} target={external ? '_blank' : props.target} rel={external ? 'noopener noreferrer' : props.rel}>
      {children}{external && <><ArrowUpRight size={14} aria-hidden="true" /><VisuallyHidden> (새 탭)</VisuallyHidden></>}
    </a>
  );
}

export function FloatingButton({ className, placement = 'viewport', ...props }: ButtonProps & { placement?: 'viewport' | 'inline' }) {
  return <Button {...props} data-placement={placement} className={cn(
    'baro-fab data-[size=icon]:rounded-baro',
    placement === 'viewport' && 'fixed z-20 end-[max(1rem,env(safe-area-inset-right))] [inset-block-end:max(1rem,env(safe-area-inset-bottom))]',
    className,
  )} />;
}

export function BackButton({ children = '뒤로', className, ...props }: ButtonProps) {
  return <Button variant="solid" {...props} className={cn(
    'data-[variant=solid]:[--button-bg:var(--baro-surface-control,var(--baro-surface-container))] data-[variant=solid]:[--button-hover:var(--baro-surface-control-hover,var(--baro-secondary-container))]',
    className,
  )}><ArrowLeft size={17} aria-hidden="true" />{children}</Button>;
}

const tagClass = 'inline-flex items-center rounded-[999px] border border-baro-control-outline bg-baro-control-fill px-2 text-baro-on-surface baro-type-label-md';

export function Tag({ children, selected, onClick }: { children: ReactNode; selected?: boolean; onClick?: () => void }) {
  return onClick
    ? <button type="button" className={cn(
      tagClass, pressMotion,
      'min-block-baro-control-sm cursor-pointer pointer-coarse:min-block-baro-control-md',
      '[&:hover:not([aria-pressed=true])]:bg-[var(--baro-surface-control-hover,var(--baro-surface-container-high))]',
      'aria-pressed:bg-baro-selected-fill aria-pressed:text-baro-primary-text',
    )} aria-pressed={selected ?? false} onClick={onClick}>{children}</button>
    : <span className={`${tagClass} min-block-6`}>{children}</span>;
}

export function Spinner({ label = '불러오는 중' }: { label?: string }) {
  return <span className="inline-flex items-center gap-2 min-block-6 baro-type-body-sm text-baro-on-surface-variant" role="status"><LoaderCircle size={16} className="baro-spinner flex-none text-baro-primary motion-safe:animate-baro-spin" aria-hidden="true" />{label}</span>;
}

export function VisuallyHidden({ className, ...props }: ComponentPropsWithoutRef<'span'>) {
  return <span {...props} className={cn('absolute w-px h-px overflow-hidden whitespace-nowrap [clip-path:inset(50%)]', className)} />;
}

export function MediaImage({ caption, ...props }: ComponentPropsWithoutRef<'img'> & { alt: string; caption?: ReactNode }) {
  return <figure className="baro-media grid max-w-full gap-2 justify-items-start m-0">
    <img {...props} alt={props.alt} className={cn('block max-w-full', props.className)} />
    {caption && <figcaption className="baro-type-label-md text-baro-on-surface-variant">{caption}</figcaption>}
  </figure>;
}

export function SkipLink({ target, children = '본문 바로가기' }: { target: string; children?: ReactNode }) {
  return <a className="baro-skip-link fixed start-2 top-2 z-90 [transform:translateY(calc(-100%_-_1rem))] rounded-baro-sm bg-baro-primary px-3 py-2 text-baro-on-primary baro-type-label-lg focus-visible:[transform:none]" href={`#${target}`}>{children}</a>;
}
