import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@baro/ui";
import type { WorkspaceView } from "../lib/setup";

export const workspacePages = {
  overview: { label: "홈", title: "교수 워크스페이스", icon: "m3 10 9-7 9 7v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1Z M9 21v-7h6v7" },
  setup: { label: "수업 설정", title: "수업 설정", icon: "M4 6h16M4 12h16M4 18h16M8 3v6m8 0v6m-5 0v6" },
  participants: { label: "학생 동의", title: "학생 동의", icon: "M12 22s7-3 7-10V5l-7-3-7 3v7c0 7 7 10 7 10Z m-3-10 2 2 4-4" },
  analysis: { label: "팀 분석", title: "팀 분석", icon: "M3 3v18h18M8 16v-4m5 4V8m5 8V5" },
  inquiries: { label: "학생 문의", title: "학생 문의", icon: "M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-5 3v-3a2 2 0 0 1-1-2V6a2 2 0 0 1 2-2Z M8 9h8m-8 4h5" },
} as const;

const menuGroups = [
  { label: "워크스페이스", views: ["overview", "analysis"] },
  { label: "수업 운영", views: ["setup", "participants", "inquiries"] },
] as const;

function MenuIcon({ path }: { path: string }) {
  return <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={path} /></svg>;
}

type WorkspaceFrameProps = {
  brand: ReactNode;
  view: WorkspaceView;
  email: string;
  href(view: WorkspaceView): string;
  logout(): void;
  children: ReactNode;
};

export function WorkspaceFrame({ brand, view, email, href, logout, children }: WorkspaceFrameProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuToggle = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented || !menuToggle.current?.getClientRects().length) return;
      setMenuOpen(false);
      menuToggle.current.focus();
    }
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [menuOpen]);

  return (
    <div className="workspace-layout">
      <header className="workspace-mobile-header">
        <button ref={menuToggle} type="button" className="workspace-menu-toggle" aria-controls="workspace-sidebar" aria-expanded={menuOpen} aria-label={menuOpen ? "워크스페이스 메뉴 닫기" : "워크스페이스 메뉴 열기"} onClick={() => setMenuOpen(open => !open)}>
          <MenuIcon path={menuOpen ? "m6 6 12 12M18 6 6 18" : "M4 6h16M4 12h16M4 18h16"} />
          <span>메뉴</span>
        </button>
        {brand}
      </header>
      <aside className="workspace-sidebar" id="workspace-sidebar" data-expanded={menuOpen}>
        <div className="workspace-sidebar-brand">{brand}</div>
        <nav className="workspace-nav" aria-label="워크스페이스 메뉴">
          {menuGroups.map(group => (
            <section key={group.label} aria-label={group.label}>
              <p>{group.label}</p>
              <ul>{group.views.map(target => (
                <li key={target}>
                  <a href={href(target)} aria-current={view === target ? "page" : undefined}>
                    <MenuIcon path={workspacePages[target].icon} />
                    {workspacePages[target].label}
                  </a>
                </li>
              ))}</ul>
            </section>
          ))}
        </nav>
        <details className="workspace-account">
          <summary><MenuIcon path="M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21v-2a5 5 0 0 1 5-5h6a5 5 0 0 1 5 5v2" />교수 계정</summary>
          <div className="workspace-account-content">
            <p>{email}</p>
            <Button variant="ghost" onClick={logout}>로그아웃</Button>
          </div>
        </details>
      </aside>
      <main className="workspace-main" id="main-content" tabIndex={-1} aria-labelledby="workspace-title">
        <header className="workspace-heading"><MenuIcon path={workspacePages[view].icon} /><h1 id="workspace-title">{workspacePages[view].title}</h1></header>
        <div className="workspace-content">{children}</div>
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
