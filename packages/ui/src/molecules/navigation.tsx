import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../foundations/cn';

export interface BreadcrumbItem {
  label: string;
  href?: string;
}

const breadcrumbLabel = 'inline-flex items-center min-block-baro-control-sm p-1';
const pageControl = 'inline-flex min-block-baro-control-sm items-center justify-center gap-1 rounded-baro-sm p-1 text-baro-on-surface tabular-nums baro-type-button';
const pageButtonState = '[&:not([aria-disabled=true],[aria-current=page]):hover]:bg-baro-hover-fill aria-disabled:cursor-not-allowed aria-disabled:opacity-50';
const pageStep = 'baro-pagination-step min-inline-[calc(2*var(--baro-control-sm))] baro-icon-md [@container_(max-width:22rem)]:min-inline-baro-control-sm';
const pageStepLabel = '[@container_(max-width:22rem)]:hidden';
const hideIntermediatePage = '[@container_(max-width:19rem)]:[&:not(:first-child,:last-child,:focus-within,:has([aria-current=page]))]:hidden';

export function Breadcrumb({ items, label = '현재 경로', className }: {
  items: readonly BreadcrumbItem[];
  label?: string;
  className?: string;
}) {
  if (items.length === 0) return null;

  return (
    <nav aria-label={label} className={cn('baro-breadcrumb', className)}>
      <ol className="m-0 flex list-none flex-wrap items-center gap-1 p-0">
        {items.map(({ label: text, href }, index) => {
          const current = index === items.length - 1;
          return (
            <li key={index} className="flex min-w-0 items-center gap-1 baro-type-label-md text-baro-on-surface-variant wrap-anywhere">
              {index > 0 && <ChevronRight size={14} className="flex-none" aria-hidden="true" />}
              {href && !current
                ? <a href={href} className={`${breadcrumbLabel} rounded-baro-sm text-baro-primary-text underline underline-offset-2`}>{text}</a>
                : <span aria-current={current ? 'page' : undefined} className={current ? `${breadcrumbLabel} text-baro-on-surface` : undefined}>{text}</span>}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

export function Pagination({ page, pageCount, onPageChange, label = '페이지 이동', className }: {
  page: number;
  pageCount: number;
  onPageChange: (page: number) => void;
  label?: string;
  className?: string;
}) {
  if (!Number.isSafeInteger(pageCount) || pageCount < 2) return null;

  const current = Number.isSafeInteger(page) ? Math.max(1, Math.min(page, pageCount)) : 1;
  const pages = pageCount <= 5
    ? Array.from({ length: pageCount }, (_, index) => index + 1)
    : [...new Set([1, current - 1, current, current + 1, pageCount])]
      .filter((number) => number >= 1 && number <= pageCount);

  function goTo(next: number) {
    if (next !== current && next >= 1 && next <= pageCount) onPageChange(next);
  }

  return (
    <nav aria-label={label} className={cn('baro-pagination @container inline-full flex flex-wrap items-center justify-center gap-1', className)}>
      <button type="button" className={cn(pageControl, pageButtonState, pageStep)} aria-label="이전 페이지" aria-disabled={current === 1} onClick={() => goTo(current - 1)}>
        <ChevronLeft size={16} aria-hidden="true" /><span className={pageStepLabel}>이전</span>
      </button>
      <ol className="baro-pagination-pages m-0 flex min-inline-0 list-none flex-wrap items-center justify-center gap-1 p-0">
        {pages.flatMap((number, index) => {
          const previous = pages[index - 1];
          const pageButton = (
            <li key={number} className={cn('flex', hideIntermediatePage)}>
              <button type="button" className={cn(
                pageControl, pageButtonState, 'min-inline-baro-control-sm',
                'aria-[current=page]:bg-baro-navigation-fill aria-[current=page]:font-[650] forced-colors:aria-[current=page]:[background:SelectedItem] forced-colors:aria-[current=page]:[color:SelectedItemText]',
              )} aria-label={`${number}페이지`} aria-current={number === current ? 'page' : undefined} onClick={() => goTo(number)}>
                {number}
              </button>
            </li>
          );
          return previous && number - previous > 1
            ? [<li key={`gap-${number}`} className={cn(pageControl, 'min-inline-3 text-baro-on-surface-variant', hideIntermediatePage)} aria-hidden="true">…</li>, pageButton]
            : [pageButton];
        })}
      </ol>
      <button type="button" className={cn(pageControl, pageButtonState, pageStep)} aria-label="다음 페이지" aria-disabled={current === pageCount} onClick={() => goTo(current + 1)}>
        <span className={pageStepLabel}>다음</span><ChevronRight size={16} aria-hidden="true" />
      </button>
    </nav>
  );
}

export interface NavigationItem {
  id: string;
  label: string;
  href: string;
  icon?: ReactNode;
}

export function SiteNavigation({ label, items, current, variant = 'main', placement = 'viewport', className }: {
  label: string;
  items: readonly NavigationItem[];
  current?: string;
  variant?: 'main' | 'side' | 'in-page' | 'tab-bar';
  placement?: 'viewport' | 'inline';
  className?: string;
}) {
  const tabBar = variant === 'tab-bar';
  const fixed = tabBar && placement === 'viewport';

  return (
    <nav aria-label={label} className={cn(
      'baro-site-navigation min-w-0',
      variant === 'in-page' && 'border-s-2 border-baro-divider ps-1',
      tabBar && 'rounded-baro p-1',
      fixed && 'fixed inset-x-0 bottom-0 z-20 rounded-b-none pb-[max(var(--baro-space-1),env(safe-area-inset-bottom))]',
      tabBar && !fixed && '[--baro-surface-neutral:light-dark(color-mix(in_srgb,var(--baro-surface-tone),var(--baro-surface)_60%),var(--baro-surface-tone))]',
      className,
    )} data-variant={variant} data-placement={placement} data-baro-surface={tabBar ? fixed ? 'base' : 'auto' : undefined}>
      <ul className={cn('m-0 flex list-none flex-wrap gap-1 p-0', (variant === 'side' || variant === 'in-page') && 'flex-col')}>
        {items.map(({ id, label: name, href, icon }) => (
          <li key={id} className={cn('min-inline-0', tabBar && 'flex-1')}><a href={href} aria-current={current === id ? variant === 'in-page' ? 'location' : 'page' : undefined} className={cn(
            'flex min-block-baro-control-sm items-center gap-1 rounded-baro-sm px-2 py-1 baro-type-label-md wrap-anywhere motion-safe:[transition:background-color_var(--baro-motion-fast)_ease-out]',
            current === id ? 'bg-baro-navigation-fill text-baro-on-surface' : 'text-baro-on-surface-variant [&:hover]:bg-baro-hover-fill [&:hover]:text-baro-on-surface',
            tabBar && 'block-full min-block-baro-control-lg flex-col justify-center text-center',
          )}>
            {icon && <span className="grid size-baro-icon-md shrink-0 place-items-center baro-icon-md" aria-hidden="true">{icon}</span>}
            <span className="min-w-0">{name}</span>
          </a></li>
        ))}
      </ul>
    </nav>
  );
}
