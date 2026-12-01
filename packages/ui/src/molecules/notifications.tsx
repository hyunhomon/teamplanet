import { CheckCircle2, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '../atoms/button';
import { VisuallyHidden } from '../atoms/system';
import { cn } from '../foundations/cn';
import { surfaceFrame } from '../foundations/control-classes';
import { feedbackDismiss, feedbackFrame } from './feedback';

function FeedbackMessage({ message, closeLabel, onClose, icon, actions }: {
  message?: string;
  closeLabel: string;
  onClose: () => void;
  icon?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <>
      <VisuallyHidden role="status">{message}</VisuallyHidden>
      {message && <div className={cn(
        'baro-feedback flex inline-fit max-inline-full flex-wrap items-center py-2 motion-safe:animate-baro-feedback',
        '[--baro-surface-fill:var(--baro-feedback-fill)]', feedbackFrame, surfaceFrame,
      )} data-baro-surface="base">
        <p className="baro-feedback-message m-0 flex min-inline-0 flex-auto items-center gap-2 wrap-anywhere" aria-hidden="true">{icon}{message}</p>
        <div className="baro-feedback-actions ms-auto flex max-inline-full flex-wrap items-center gap-2">
          {actions}
          <Button variant="ghost" size="icon" className={feedbackDismiss} aria-label={closeLabel} onClick={onClose}><X aria-hidden="true" /></Button>
        </div>
      </div>}
    </>
  );
}

export function Toast({ message, onClose, duration = 6500 }: { message?: string; onClose: () => void; duration?: number }) {
  const [hover, setHover] = useState(false);
  const [focused, setFocused] = useState(false);
  const close = useRef(onClose);

  useEffect(() => { close.current = onClose; }, [onClose]);

  useEffect(() => {
    if (!message || hover || focused) return;
    const timer = setTimeout(() => close.current(), Math.max(5000, duration));
    return () => clearTimeout(timer);
  }, [message, duration, hover, focused]);

  useEffect(() => {
    if (message) return;
    setHover(false);
    setFocused(false);
  }, [message]);

  return (
    <div className={message ? 'mbs-1' : undefined} onPointerEnter={() => setHover(true)} onPointerLeave={() => setHover(false)} onFocus={() => setFocused(true)}
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false); }}>
      <FeedbackMessage message={message} closeLabel="토스트 닫기" onClose={onClose}
        icon={<CheckCircle2 className="baro-message-icon inline-baro-icon-md block-baro-icon-md flex-none self-center text-baro-on-surface-variant" aria-hidden="true" />} />
    </div>
  );
}

export function Snackbar({ message, actionLabel, onAction, onClose }: {
  message?: string; actionLabel: string; onAction: () => void; onClose: () => void;
}) {
  return (
    <div className={message ? 'mbs-1' : undefined}>
      <FeedbackMessage message={message} closeLabel="스낵바 닫기" onClose={onClose}
        actions={<Button variant="solid" size="small" onClick={onAction}>{actionLabel}</Button>} />
    </div>
  );
}
