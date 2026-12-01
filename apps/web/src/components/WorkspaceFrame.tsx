import { useEffect, useRef, useState, type ReactNode } from "react";
import type { WorkspaceView } from "../lib/setup";
import { Button } from "./ui";
import WorkspaceQuickJump from "./WorkspaceQuickJump";

export const workspacePages = {
  overview: { label: "홈", title: "교수 워크스페이스", description: "" },
  setup: { label: "수업 설정", title: "수업 설정", description: "수업과 팀을 등록하고 공식 Slack 채널의 수집 조건을 설정하세요." },
  participants: { label: "학생 동의", title: "학생 동의", description: "학생을 등록하고 Slack 계정과 동의 상태를 확인하세요." },
  analysis: { label: "팀 분석", title: "팀 분석", description: "팀과 분석 기간을 선택하고 결과와 원문 근거를 검토하세요." },
  inquiries: { label: "학생 문의", title: "학생 문의", description: "문의 접수 기한을 설정하고 학생에게 답변하세요." },
} as const;

const menu = ["overview", "setup", "participants", "analysis", "inquiries"] as const;

function MenuIcon({ path }: { path: string }) {
  return <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={path} /></svg>;
}

type WorkspaceFrameProps = {
  view: WorkspaceView;
  email: string;
  href(view: WorkspaceView): string;
  logout(): void;
  children: ReactNode;
};

export function WorkspaceFrame({ view, email, href, logout, children }: WorkspaceFrameProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuToggle = useRef<HTMLButtonElement>(null);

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
          <a className="workspace-mobile-brand" href="/" aria-label="TeamPlanet 홈"><span className="workspace-brand-mark"><img src="/teamplanet.svg" width="24" height="24" alt="" /></span></a>
          <span className="workspace-toolbar-label">교수 워크스페이스</span>
        </div>
        <div className="workspace-toolbar-actions">
          <a className="workspace-public-link" href="/">소개 페이지 <span aria-hidden="true">→</span></a>
          <WorkspaceQuickJump href={href} />
        </div>
      </header>
      <aside className="workspace-sidebar" id="workspace-sidebar" data-expanded={menuOpen}>
        <a className="workspace-sidebar-brand" href="/" aria-label="TeamPlanet 홈">
          <span className="workspace-brand-mark"><img src="/teamplanet.svg" width="24" height="24" alt="" /></span>
          <span><strong>TeamPlanet</strong><small>교수용 워크스페이스</small></span>
        </a>
        <nav className="workspace-nav" aria-label="워크스페이스 메뉴">
          <ul>{menu.map(target => (
            <li key={target}><a href={href(target)} aria-current={view === target ? "page" : undefined}>{workspacePages[target].label}</a></li>
          ))}</ul>
        </nav>
        <footer className="workspace-account">
          <p>{email}</p>
          <Button variant="secondary" onClick={logout}>로그아웃</Button>
        </footer>
      </aside>
      <main className="workspace-main" id="main-content" tabIndex={-1} aria-labelledby="workspace-title">
        <div className="workspace-content">
          <nav className="workspace-breadcrumbs" aria-label="현재 위치">
            {view === "overview" ? <span aria-current="page">운영 홈</span> : <><a href={href("overview")}>운영 홈</a><span aria-hidden="true">/</span><span aria-current="page">{workspacePages[view].label}</span></>}
          </nav>
          {view !== "overview" && <header className="workspace-heading"><h1 id="workspace-title">{workspacePages[view].title}</h1><p>{workspacePages[view].description}</p></header>}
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
