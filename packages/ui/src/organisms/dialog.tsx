import { Description, Dialog as HeadlessDialog, DialogBackdrop, DialogPanel, DialogTitle } from '@headlessui/react';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { PointerEvent, ReactNode, RefObject } from 'react';
import { Button } from '../atoms/button';
import { cn } from '../foundations/cn';
import type { BaroTheme } from '../foundations/types';

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children?: ReactNode;
  actions?: ReactNode;
  theme?: BaroTheme;
}

export function Dialog(props: DialogProps) {
  return <OverlayDialog {...props} />;
}

export function BottomSheet(props: DialogProps) {
  return <OverlayDialog {...props} placement="bottom" />;
}

export interface ConfirmDialogProps extends Omit<DialogProps, 'actions' | 'children'> {
  confirmLabel: string;
  cancelLabel?: string;
  tone?: 'primary' | 'danger';
  onConfirm: () => void;
}

export function ConfirmDialog({
  confirmLabel,
  cancelLabel = '취소',
  tone = 'primary',
  onConfirm,
  ...props
}: ConfirmDialogProps) {
  return (
    <OverlayDialog
      {...props}
      variant="confirm"
      role={tone === 'danger' ? 'alertdialog' : 'dialog'}
      actions={
        <>
          <Button variant="solid" data-autofocus onClick={props.onClose}>{cancelLabel}</Button>
          <Button variant={tone} onClick={onConfirm}>{confirmLabel}</Button>
        </>
      }
    />
  );
}

function OverlayDialog({
  open,
  onClose,
  title,
  description,
  children,
  actions,
  theme = 'system',
  placement = 'center',
  variant,
  role = 'dialog',
}: DialogProps & { placement?: 'center' | 'bottom'; variant?: 'confirm'; role?: 'dialog' | 'alertdialog' }) {
  const panel = useRef<HTMLDivElement>(null);
  const bottom = placement === 'bottom';

  return (
    <HeadlessDialog open={open} onClose={onClose} role={role} className="baro-dialog relative z-60 font-baro text-baro-on-surface" data-baro-theme={theme}>
      <DialogBackdrop className="baro-dialog-backdrop fixed inset-0 bg-(--baro-overlay) data-closed:opacity-0 motion-safe:[transition:opacity_var(--baro-motion-fast)_ease-out] motion-reduce:transition-none" transition />
      <div className={cn(
        'baro-dialog-positioner fixed inset-0 grid grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] place-items-center',
        bottom ? 'items-end pt-[max(var(--baro-space-6),env(safe-area-inset-top))]' : 'p-4',
      )} data-placement={placement}>
        <DialogPanel ref={panel} className={cn(
          'baro-dialog-panel group/sheet flex max-h-full w-full flex-col overflow-hidden rounded-baro-lg border border-baro-divider data-closed:opacity-0',
          '[box-shadow:0_25px_68px_rgb(0_0_0/.35)] motion-safe:[transition:opacity_var(--baro-motion),transform_var(--baro-motion),translate_var(--baro-motion)]',
          'motion-safe:data-dragging:transition-none motion-safe:data-closed:[transform:translateY(var(--baro-dialog-travel))] motion-reduce:transition-none',
          bottom
            ? [
                'max-w-[30rem] rounded-b-none pbe-[env(safe-area-inset-bottom,0px)] [translate:0_var(--baro-sheet-drag,0px)]',
                '[--baro-dialog-padding:max(var(--baro-space-4),env(safe-area-inset-left),env(safe-area-inset-right))] [--baro-dialog-travel:var(--baro-space-2)]',
                '[--baro-radio-gap:var(--baro-space-1)] [--baro-radio-padding:var(--baro-space-1)]',
              ]
            : [
                variant === 'confirm' ? 'max-w-sm' : 'max-w-md',
                '[--baro-dialog-padding:var(--baro-space-4)] [--baro-dialog-travel:var(--baro-space-1)]',
              ],
        )} data-baro-surface="auto" data-placement={placement} data-variant={variant} transition>
          {bottom && <SheetHandle panel={panel} open={open} onDismiss={onClose} />}
          <header className={cn(
            'baro-dialog-header relative flex-none ps-(--baro-dialog-padding) pe-[calc(var(--baro-dialog-padding)+var(--baro-control-sm)+var(--baro-space-3))]',
            !bottom && 'pbs-4', description ? 'pbe-0.5' : 'pbe-2',
          )}>
            <DialogTitle className="baro-dialog-title m-0 baro-type-title-sm wrap-anywhere">{title}</DialogTitle>
            <Button aria-label="닫기" variant="ghost" size="icon" className={cn(
              'absolute end-(--baro-dialog-padding) inline-baro-control-sm min-block-baro-control-sm', bottom ? 'top-0' : 'top-3',
            )} onClick={onClose}>
              <X aria-hidden="true" />
            </Button>
          </header>
          {(description || children) && (
            <DialogContent>
              {description && <Description className="baro-dialog-description m-0 text-baro-on-surface-variant baro-type-description wrap-anywhere not-last:mbe-3">{description}</Description>}
              {children}
            </DialogContent>
          )}
          {actions && <footer className={cn(
            'baro-dialog-actions flex flex-none justify-end gap-3 px-(--baro-dialog-padding) pb-4 pt-1',
            bottom ? 'items-stretch [&>.baro-button]:min-inline-0 [&>.baro-button]:flex-1' : 'flex-wrap items-center',
          )}>{actions}</footer>}
        </DialogPanel>
      </div>
    </HeadlessDialog>
  );
}

function SheetHandle({ panel, open, onDismiss }: { panel: RefObject<HTMLDivElement | null>; open: boolean; onDismiss: () => void }) {
  const drag = useRef<{ id: number; startY: number }>(null);

  useEffect(() => {
    if (!open) return;
    drag.current = null;
    const sheet = panel.current;
    sheet?.style.removeProperty('--baro-sheet-drag');
    sheet?.removeAttribute('data-dragging');
  }, [panel, open]);

  function finish(event: PointerEvent<HTMLDivElement>, released = false) {
    const start = drag.current;
    const sheet = panel.current;
    if (!start || start.id !== event.pointerId || !sheet) return;
    drag.current = null;
    sheet.removeAttribute('data-dragging');
    if (released && event.clientY - start.startY >= Math.min(96, sheet.offsetHeight * .25)) {
      sheet.style.setProperty('--baro-sheet-drag', `${sheet.offsetHeight}px`);
      onDismiss();
    } else {
      sheet.style.removeProperty('--baro-sheet-drag');
    }
  }

  return (
    <div
      aria-hidden="true"
      className="baro-sheet-handle grid block-6 flex-none cursor-grab touch-none select-none place-items-center before:block-1 before:inline-baro-control-sm before:rounded-[999px] before:bg-baro-control-line group-data-dragging/sheet:cursor-grabbing"
      onPointerDown={(event) => {
        if (!open || !event.isPrimary || event.button !== 0 || !panel.current) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { id: event.pointerId, startY: event.clientY };
        panel.current.setAttribute('data-dragging', '');
      }}
      onPointerMove={(event) => {
        const start = drag.current;
        if (start?.id !== event.pointerId) return;
        panel.current?.style.setProperty('--baro-sheet-drag', `${Math.max(0, event.clientY - start.startY)}px`);
      }}
      onPointerUp={(event) => finish(event, true)}
      onPointerCancel={finish}
      onLostPointerCapture={finish}
    />
  );
}

function DialogContent({ children }: { children: ReactNode }) {
  const id = useId();
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const controls = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ overflow: false, above: false, below: false });

  const updatePosition = useCallback(() => {
    const body = scroller.current;
    if (!body) return;
    // Include the controls' space when deciding if they're still needed after a resize.
    const availableHeight = body.clientHeight + (controls.current?.offsetHeight ?? 0);
    const next = {
      overflow: body.scrollHeight > availableHeight + 1,
      above: body.scrollTop > 1,
      below: body.scrollTop + body.clientHeight < body.scrollHeight - 1,
    };
    setPosition((previous) => previous.overflow === next.overflow && previous.above === next.above && previous.below === next.below ? previous : next);
  }, []);

  useEffect(() => {
    if (!scroller.current || !content.current) return;
    const observer = new ResizeObserver(updatePosition);
    observer.observe(scroller.current);
    observer.observe(content.current);
    updatePosition();
    return () => observer.disconnect();
  }, [updatePosition]);

  function scroll(direction: -1 | 1) {
    const body = scroller.current;
    if (body) body.scrollBy({ top: direction * Math.max(1, Math.floor(body.clientHeight * .8)), behavior: 'instant' });
  }

  const scrollButton = 'aria-disabled:cursor-default aria-disabled:opacity-[.55] [&[aria-disabled=true]:hover]:bg-transparent';

  return (
    <div className="baro-dialog-content flex min-h-0 flex-col">
      <div
        ref={scroller}
        id={id}
        className="baro-dialog-body min-h-0 overflow-y-auto overscroll-contain px-(--baro-dialog-padding) pb-3"
        tabIndex={position.overflow ? 0 : undefined}
        role={position.overflow ? 'region' : undefined}
        aria-label={position.overflow ? '대화 상자 내용' : undefined}
        onScroll={updatePosition}
      >
        <div ref={content}>{children}</div>
      </div>
      {position.overflow && (
        <div className="baro-dialog-scroll flex flex-none justify-end gap-1 px-(--baro-dialog-padding) pb-2" role="group" aria-label="본문 스크롤" ref={controls}>
          <Button
            variant="ghost"
            size="small"
            className={scrollButton}
            aria-controls={id}
            aria-disabled={!position.above}
            onClick={() => { if (position.above) scroll(-1); }}
          ><ChevronUp size={15} aria-hidden="true" /> 위로</Button>
          <Button
            variant="ghost"
            size="small"
            className={scrollButton}
            aria-controls={id}
            aria-disabled={!position.below}
            onClick={() => { if (position.below) scroll(1); }}
          ><ChevronDown size={15} aria-hidden="true" /> 아래로</Button>
        </div>
      )}
    </div>
  );
}
