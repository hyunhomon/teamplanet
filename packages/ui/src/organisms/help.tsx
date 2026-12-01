import { X } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import { Button } from '../atoms/button';

export function HelpPanel({ title, children, onClose }: { title: string; children: ReactNode; onClose?: () => void }) {
  const id = useId();
  return (
    <aside className="baro-help-panel grid gap-x-3 gap-y-0.5 rounded-baro border border-baro-divider p-4 text-baro-on-surface baro-type-description motion-safe:animate-baro-enter" data-baro-surface="auto" aria-labelledby={id}>
      <header className="baro-help-heading flex items-center justify-between gap-2">
        <h3 id={id} className="m-0 baro-type-label-lg wrap-anywhere">{title}</h3>
        {onClose && <Button variant="ghost" size="icon" className="inline-baro-control-sm min-block-baro-control-sm flex-none" aria-label="도움 패널 닫기" onClick={onClose}><X aria-hidden="true" /></Button>}
      </header>
      {children}
    </aside>
  );
}
