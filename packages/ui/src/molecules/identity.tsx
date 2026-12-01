import type { ReactNode } from 'react';

export const siteBarClassName = 'flex min-h-baro-control-md flex-wrap items-center gap-y-3 px-4 py-3 rounded-baro-sm text-baro-on-surface baro-type-label-md';

export function Masthead({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return <div className={`${siteBarClassName} gap-x-2 justify-between`} data-baro-surface="auto"><span>{children}</span>{action}</div>;
}

export function Identifier({ name, detail, emblem }: { name: string; detail?: string; emblem?: ReactNode }) {
  return (
    <div className="baro-identifier flex items-center gap-2 [&>:is(img,svg)]:flex-none">
      {emblem}
      <div className="grid gap-0.5">
        <strong className="baro-type-label-lg text-baro-on-surface">{name}</strong>
        {detail && <small className="baro-type-label-sm text-baro-on-surface-variant">{detail}</small>}
      </div>
    </div>
  );
}
