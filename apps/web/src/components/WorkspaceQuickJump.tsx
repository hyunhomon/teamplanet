import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { Button } from "@baro/ui";
import type { WorkspaceView } from "../lib/setup";

const destinations = [
  { view: "overview", label: "홈", description: "운영 현황과 다음 할 일" },
  { view: "setup", label: "수업 설정", description: "수업과 팀 등록, Slack 채널 연결" },
  { view: "participants", label: "학생 동의", description: "학생 등록과 개인 QR 동의 확인" },
  { view: "analysis", label: "팀 분석", description: "분석 실행과 결과·원문 근거 검토" },
  { view: "inquiries", label: "학생 문의", description: "문의 기한 설정과 답변" },
] as const;

function SearchIcon() {
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4 4" /></svg>;
}

export default function WorkspaceQuickJump({ href }: { href(view: WorkspaceView): string }) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLUListElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);

  const term = query.trim().normalize("NFC").toLowerCase();
  const matches = destinations.filter(({ label, description }) => `${label} ${description}`.toLowerCase().includes(term));
  const active = matches[activeIndex];
  const activeId = active ? `${id}-${active.view}` : undefined;

  const show = useCallback((source?: HTMLElement) => {
    const panel = dialog.current;
    if (!panel || panel.open || document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')) return;
    const focused = document.activeElement;
    previousFocus.current = source ?? (focused instanceof HTMLElement && focused !== document.body ? focused : trigger.current);
    setQuery("");
    setActiveIndex(0);
    panel.showModal();
    setOpen(true);
    search.current?.focus();
  }, []);

  useEffect(() => {
    function openWithShortcut(event: globalThis.KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || !(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== "k") return;
      if (!dialog.current?.open && document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')) return;
      event.preventDefault();
      show();
    }
    window.addEventListener("keydown", openWithShortcut);
    return () => window.removeEventListener("keydown", openWithShortcut);
  }, [show]);

  useEffect(() => {
    if (!open || !activeId) return;
    results.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [open, activeId]);

  function handleClose() {
    setOpen(false);
    const opener = previousFocus.current;
    previousFocus.current = null;
    if (opener?.isConnected && opener !== document.activeElement) opener.focus();
  }

  function navigateWithKeys(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || !matches.length) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActiveIndex((activeIndex + step + matches.length) % matches.length);
    } else if (event.key === "Enter" && active) {
      event.preventDefault();
      window.location.assign(href(active.view));
    }
  }

  return <>
    <Button ref={trigger} variant="ghost" className="workspace-quick-jump-trigger" aria-haspopup="dialog" aria-expanded={open} aria-controls={`${id}-dialog`} aria-keyshortcuts="Control+K Meta+K" onClick={event => show(event.currentTarget)}>
      <SearchIcon /> 빠른 이동 <kbd aria-hidden="true">Ctrl / ⌘ K</kbd>
    </Button>
    <dialog ref={dialog} id={`${id}-dialog`} className="workspace-quick-jump-dialog" aria-labelledby={`${id}-title`} onClose={handleClose}>
      <div className="workspace-quick-jump-panel">
        <header className="workspace-quick-jump-heading">
          <h2 id={`${id}-title`}>빠른 이동</h2>
          <Button variant="ghost" size="icon" className="workspace-quick-jump-close" aria-label="빠른 이동 닫기" onClick={() => dialog.current?.close()}><span aria-hidden="true">×</span></Button>
        </header>
        <div className="workspace-quick-jump-search">
          <SearchIcon />
          <input ref={search} type="text" role="combobox" aria-label="이동할 메뉴 검색" aria-autocomplete="list" aria-controls={`${id}-results`} aria-expanded={open && matches.length > 0} aria-activedescendant={open ? activeId : undefined} autoComplete="off" placeholder="찾고 싶은 메뉴를 입력하세요" value={query} onChange={event => { setQuery(event.target.value); setActiveIndex(0); }} onKeyDown={navigateWithKeys} />
        </div>
        <ul ref={results} id={`${id}-results`} className="workspace-quick-jump-results" role="listbox" aria-label="이동할 메뉴">
          {matches.map(({ view, label, description }, index) => <li key={view} role="presentation">
            <a id={`${id}-${view}`} className="workspace-quick-jump-option" href={href(view)} role="option" aria-selected={index === activeIndex} tabIndex={-1}>
              <span><strong>{label}</strong><span>{description}</span></span>
              <span aria-hidden="true">→</span>
            </a>
          </li>)}
        </ul>
        {matches.length === 0 && <p className="workspace-quick-jump-empty" role="status">일치하는 메뉴가 없습니다.</p>}
        <footer className="workspace-quick-jump-hints" aria-hidden="true"><span>↑ ↓ 이동</span><span>Enter 선택</span><span>Esc 닫기</span></footer>
      </div>
    </dialog>
  </>;
}
