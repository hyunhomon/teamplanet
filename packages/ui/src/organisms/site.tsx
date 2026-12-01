import type { ReactNode } from 'react';
import { siteBarClassName } from '../molecules/identity';

export function SiteHeader({ brand, navigation, actions }: { brand: ReactNode; navigation?: ReactNode; actions?: ReactNode }) {
  return (
    <header className={`${siteBarClassName} gap-x-4`} data-baro-surface="auto">
      <div className="min-inline-0 wrap-anywhere">{brand}</div>
      {navigation && <div className="min-inline-0 wrap-anywhere">{navigation}</div>}
      {actions && <div className="ms-auto flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

export function SiteFooter({ brand, links, detail }: { brand: ReactNode; links?: ReactNode; detail?: ReactNode }) {
  return (
    <footer className={`${siteBarClassName} gap-x-4`} data-baro-surface="auto">
      <div className="min-inline-0 wrap-anywhere">{brand}</div>
      {(links || detail) && (
        <div className="ms-auto grid justify-items-end gap-0.5 text-end">
          {links && <div className="flex flex-wrap items-center justify-end gap-2">{links}</div>}
          {detail && <small className="baro-type-label-sm text-baro-on-surface-variant">{detail}</small>}
        </div>
      )}
    </footer>
  );
}
