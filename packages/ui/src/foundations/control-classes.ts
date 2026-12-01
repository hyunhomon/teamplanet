import type { StatusTone } from './types';

export const pressMotion = 'motion-safe:[transition:background-color_var(--baro-motion-fast)_ease-out,transform_var(--baro-motion-fast)_ease-out] motion-safe:[&:enabled:active]:[transform:translateY(1px)]';
export const popoverMotion = 'motion-safe:[transition:opacity_var(--baro-motion),transform_var(--baro-motion)] motion-safe:data-closed:opacity-0 motion-safe:data-closed:[transform:translateY(-.25rem)]';
export const foldMotion = 'grid grid-rows-[1fr] motion-safe:[transition:grid-template-rows_var(--baro-motion),opacity_var(--baro-motion)] motion-safe:data-closed:grid-rows-[0fr] motion-safe:data-closed:opacity-0 motion-safe:[&:is([data-enter],[data-leave])>div]:overflow-hidden';
export const surfaceFrame = '[box-shadow:inset_0_0_0_1px_light-dark(var(--baro-surface-divider),transparent)]';

export const statusInk = {
  info: '[--baro-status-ink:var(--baro-on-info-container)]',
  success: '[--baro-status-ink:var(--baro-on-success-container)]',
  warning: '[--baro-status-ink:var(--baro-on-warning-container)]',
  danger: '[--baro-status-ink:var(--baro-on-danger-container)]',
} satisfies Record<StatusTone, string>;
