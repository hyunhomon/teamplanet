import { Dialog, DialogBackdrop, DialogPanel, DialogTitle } from "@headlessui/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { WorkspaceView } from "../lib/setup";
import { Button } from "./ui";
import WorkspaceQuickJump from "./WorkspaceQuickJump";
import { ThemeToggle } from "./ThemeToggle";
import { WorkspaceLink } from "./WorkspaceLink";

export const workspacePages = {
  overview: { label: "홈", title: "교수 워크스페이스" },
  setup: { label: "수업 관리", title: "수업 관리" },
  students: { label: "학생 관리", title: "학생 관리" },
  participants: { label: "학생 동의", title: "학생 관리" },
  analysis: { label: "팀 분석", title: "팀 분석" },
  inquiries: { label: "학생 문의", title: "학생 문의" },
} as const;

const menu = ["overview", "setup", "students", "analysis", "inquiries"] as const;
const menuIcons = {
  overview: "m3 10 9-7 9 7v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM9 21v-7h6v7",
  setup: "M3 6h18M3 12h18M3 18h18M8 4v4m8 2v4m-6 2v4",
  students: "M9 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM1 21v-2a4 4 0 0 1 4-4h0a4 4 0 0 1 4 4v2M17 8a3 3 0 1 1-6 0 3 3 0 0 1 6 0ZM13 21v-2a4 4 0 0 1 4-4h2a4 4 0 0 1 4 4v2",
  participants: "M13 6a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM3 21v-3a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v3m2-9 2 2 4-4",
  analysis: "M3 3v18h18M7 15l4-5 4 3 6-7",
  inquiries: "M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-5 3v-3a2 2 0 0 1-1-2V6a2 2 0 0 1 2-2ZM7 9h10M7 13h7",
} as const;

function MenuIcon({ path }: { path: string }) {
  return <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={path} /></svg>;
}

type WorkspaceFrameProps = {
  view: WorkspaceView;
  href(view: WorkspaceView): string;
  logout(): void;
  children: ReactNode;
};

export function WorkspaceFrame({ view, href, logout, children }: WorkspaceFrameProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmLogout, setConfirmLogout] = useState(false);
  const menuToggle = useRef<HTMLButtonElement>(null);
  const previousView = useRef(view);
  const main = useRef<HTMLElement>(null);

  useEffect(() => {
    if (previousView.current === view) return;
    previousView.current = view;
    setMenuOpen(false);
    if (!window.location.hash) main.current?.querySelector<HTMLElement>('#workspace-title')?.focus({ preventScroll: true });
  }, [view]);

  useEffect(() => {
    if (!menuOpen) return;
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented || !menuToggle.current?.getClientRects().length) return;
      if (document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')) return;
      setMenuOpen(false);
      menuToggle.current.focus();
    }
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [menuOpen]);

  return (
    <div className="workspace-layout">
      <header className="workspace-toolbar">
        <div className="workspace-toolbar-leading">
          <button ref={menuToggle} type="button" className="workspace-menu-toggle" aria-controls="workspace-sidebar" aria-expanded={menuOpen} aria-label={menuOpen ? "워크스페이스 메뉴 닫기" : "워크스페이스 메뉴 열기"} onClick={() => setMenuOpen(open => !open)}>
            <MenuIcon path={menuOpen ? "m6 6 12 12M18 6 6 18" : "M4 6h16M4 12h16M4 18h16"} />
            <span>{menuOpen ? "닫기" : "메뉴"}</span>
          </button>
          <WorkspaceLink className="workspace-mobile-brand" href={href("overview")} aria-label="TeamPlanet 워크스페이스 홈">
            <img src="/teamplanet-wordmark.svg" width="257" height="40" alt="" />
          </WorkspaceLink>
        </div>
        <div className="workspace-toolbar-actions">
          <ThemeToggle />
          <WorkspaceQuickJump href={href} />
        </div>
      </header>
      <aside className="workspace-sidebar" id="workspace-sidebar" data-expanded={menuOpen}>
        <WorkspaceLink className="brand-lockup workspace-sidebar-brand" href={href("overview")} aria-label="TeamPlanet 워크스페이스 홈">
          <img src="/teamplanet-wordmark.svg" width="257" height="40" alt="" />
        </WorkspaceLink>
        <nav className="workspace-nav" aria-label="워크스페이스 메뉴">
          <ul>{menu.map(target => (
            <li key={target}>
              <WorkspaceLink href={href(target)} aria-current={view === target || view === "participants" && target === "students" ? "page" : undefined} onClick={event => {
                if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                setMenuOpen(false);
                if (menuOpen && target === view) menuToggle.current?.focus();
              }}>
                <MenuIcon path={menuIcons[target]} />
                {workspacePages[target].label}
              </WorkspaceLink>
            </li>
          ))}</ul>
        </nav>
        <footer className="workspace-account">
          <Button variant="secondary" onClick={() => setConfirmLogout(true)}>로그아웃</Button>
          <Dialog open={confirmLogout} onClose={() => setConfirmLogout(false)} className="setup-dialog">
            <DialogBackdrop className="setup-dialog-backdrop" />
            <div className="setup-dialog-position">
              <DialogPanel className="setup-dialog-panel">
                <DialogTitle as="h2">로그아웃 하시겠습니까?</DialogTitle>
                <div className="workspace-confirm-actions">
                  {/* Focus starts on the safe choice. */}
                  <Button variant="secondary" autoFocus onClick={() => setConfirmLogout(false)}>취소</Button>
                  <Button onClick={() => { setConfirmLogout(false); logout(); }}>로그아웃</Button>
                </div>
              </DialogPanel>
            </div>
          </Dialog>
        </footer>
      </aside>
      <main ref={main} className="workspace-main" id="main-content" tabIndex={-1} aria-labelledby="workspace-title">
        <div className="workspace-content" data-view={view}>
          {view !== "overview" && <header className="workspace-heading"><h1 id="workspace-title" tabIndex={-1}>{workspacePages[view].title}</h1></header>}
          {children}
        </div>
      </main>
    </div>
  );
}

export function WorkspaceAuthFrame({ brand, children }: { brand: ReactNode; children: ReactNode }) {
  return <div className="workspace-auth">
    <header className="workspace-auth-header">{brand}</header>
    <main id="main-content" tabIndex={-1}>{children}</main>
  </div>;
}
