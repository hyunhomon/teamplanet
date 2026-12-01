import { Popover, PopoverButton, PopoverPanel } from '@headlessui/react';
import { AlertTriangle, CircleHelp, Compass, Volume2, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Button } from '../atoms/button';
import { VisuallyHidden } from '../atoms/system';
import { cn } from '../foundations/cn';
import { popoverMotion, statusInk } from '../foundations/control-classes';
import { feedbackDismiss, messageBody, messageIcon, noticeFrame } from './feedback';

const helpTrigger = 'baro-help-trigger inline-flex items-center gap-1 min-block-baro-control-md rounded-baro-sm px-2 py-1 text-start text-baro-primary-text baro-type-button baro-icon-md wrap-anywhere pointer-coarse:min-block-baro-control-lg';
const helpPanel = cn('baro-help-content grid gap-3 rounded-baro border border-baro-divider p-4 text-baro-on-surface baro-type-body-sm mt-2', popoverMotion);

export function ContextualHelp({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Popover className="baro-popover">
      {({ open }) => (
        <>
          <PopoverButton className={helpTrigger}><CircleHelp aria-hidden="true" /><span className="[translate:0_-.04em]">{label}</span></PopoverButton>
          <PopoverPanel className={helpPanel} data-baro-surface="auto" data-baro-overlay="" transition inert={!open}>{children}</PopoverPanel>
        </>
      )}
    </Popover>
  );
}

export function Tooltip({ description, children }: { description: string; children: (props: { 'aria-describedby': string }) => ReactNode }) {
  const id = useId();
  const [pointer, setPointer] = useState(false);
  const [focus, setFocus] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const visible = (pointer || focus) && !dismissed;

  useEffect(() => {
    if (!visible) return;
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape') setDismissed(true);
    }
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [visible]);

  return (
    <span className="baro-tooltip relative inline-flex"
      onPointerEnter={() => { setPointer(true); setDismissed(false); }} onPointerLeave={() => setPointer(false)}
      onFocus={() => { setFocus(true); setDismissed(false); }} onBlur={() => setFocus(false)}
    >
      {children({ 'aria-describedby': id })}
      <span role="tooltip" id={id} className={cn(
        'baro-tooltip-content absolute start-0 top-full z-5 w-max max-w-[min(13.5rem,75vw)] rounded-baro-sm border border-baro-control-outline px-2 py-1 text-baro-on-surface shadow-baro-popover baro-type-label-md wrap-anywhere',
        'data-[visible=false]:invisible data-[visible=false]:pointer-events-none',
        'motion-safe:[transition:opacity_var(--baro-motion),transform_var(--baro-motion),visibility_var(--baro-motion)] motion-safe:data-[visible=false]:opacity-0 motion-safe:data-[visible=false]:[transform:translateY(-.25rem)]',
      )} data-baro-surface="auto" data-baro-overlay="" data-visible={visible}>{description}</span>
    </span>
  );
}

export function SpeechButton({ text, lang = 'ko-KR' }: { text: string; lang?: string }) {
  const utterance = useRef<SpeechSynthesisUtterance | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => () => {
    if (utterance.current) {
      utterance.current.onend = null;
      utterance.current.onerror = null;
      window.speechSynthesis.cancel();
      utterance.current = null;
    }
  }, []);

  function toggle() {
    if (!window.speechSynthesis || typeof SpeechSynthesisUtterance === 'undefined') {
      setMessage('이 브라우저에서는 음성 읽기를 사용할 수 없어요.');
      return;
    }
    if (utterance.current) {
      utterance.current = null;
      window.speechSynthesis.cancel();
      setSpeaking(false);
      setMessage('읽기를 중지했어요.');
      return;
    }
    const next = new SpeechSynthesisUtterance(text);
    next.lang = lang;
    next.onend = () => {
      if (utterance.current !== next) return;
      utterance.current = null;
      setSpeaking(false);
      setMessage('읽기가 끝났어요.');
    };
    next.onerror = () => {
      if (utterance.current !== next) return;
      utterance.current = null;
      setSpeaking(false);
      setMessage('읽기를 시작하지 못했어요.');
    };
    utterance.current = next;
    setSpeaking(true);
    setMessage('텍스트를 읽고 있어요.');
    window.speechSynthesis.speak(next);
  }

  return <><Button variant="secondary" size="small" onClick={toggle}><Volume2 size={16} aria-hidden="true" />{speaking ? '읽기 중지' : '음성으로 읽기'}</Button><VisuallyHidden role="status">{message}</VisuallyHidden></>;
}

export function CriticalAlert({ title, children, onDismiss }: { title: string; children: ReactNode; onDismiss?: () => void }) {
  return (
    <div className={cn(
      'baro-critical-alert', noticeFrame, statusInk.warning,
      onDismiss ? 'grid-cols-[var(--baro-icon-md)_minmax(0,1fr)_auto]' : 'grid-cols-[var(--baro-icon-md)_minmax(0,1fr)]',
    )} data-baro-surface="base" data-tone="warning">
      <AlertTriangle className={messageIcon} aria-hidden="true" />
      <div className="baro-message-copy grid gap-0.5 wrap-anywhere" role="alert">
        <strong className="baro-type-label-lg">{title}</strong><div className={messageBody}>{children}</div>
      </div>
      {onDismiss && <Button variant="ghost" size="icon" className={cn(feedbackDismiss, '-mbs-1')} aria-label="긴급 공지 닫기" onClick={onDismiss}><X aria-hidden="true" /></Button>}
    </div>
  );
}

export function CoachMark({ label, title, children }: { label: string; title: string; children: ReactNode }) {
  const titleId = useId();
  return (
    <Popover className="baro-popover">
      {({ open, close }) => (
        <>
          <PopoverButton className={helpTrigger}><Compass aria-hidden="true" /><span className="[translate:0_-.055em]">{label}</span></PopoverButton>
          <PopoverPanel className={helpPanel} data-baro-surface="auto" data-baro-overlay="" role="dialog" aria-labelledby={titleId} focus transition inert={!open}>
            <div className="baro-message-copy grid gap-0.5 wrap-anywhere">
              <strong id={titleId} className="baro-type-label-lg">{title}</strong><div className={messageBody}>{children}</div>
            </div>
            <Button className="justify-self-start" size="small" onClick={() => close()}>안내 닫기</Button>
          </PopoverPanel>
        </>
      )}
    </Popover>
  );
}
