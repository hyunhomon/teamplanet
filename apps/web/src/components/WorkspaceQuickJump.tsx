import { Combobox, ComboboxInput, ComboboxOption, ComboboxOptions, Dialog, DialogBackdrop, DialogPanel, DialogTitle } from "@headlessui/react";
import { useEffect, useId, useRef, useState } from "react";
import type { WorkspaceView } from "../lib/setup";
import { Button } from "./ui";
import { useWorkspaceNavigation } from "./WorkspaceLink";

const destinations = [
  { view: "overview", label: "홈", description: "운영 현황과 다음 할 일" },
  { view: "setup", label: "수업 관리", description: "Slack 연결, 수업 기간, 팀 등록, 분석 역량" },
  { view: "students", label: "학생 관리", description: "QR 등록, 팀 매칭·배치, Slack 계정 연결" },
  { view: "participants", label: "학생 동의", description: "동의서 PDF, 채널 참여, 수집 상태" },
  { view: "analysis", label: "팀 분석", description: "분석 실행과 결과·원문 근거 검토" },
  { view: "inquiries", label: "학생 문의", description: "문의 기한 설정과 답변" },
] as const;

const paths = {
  search: "m21 21-4.5-4.5M19 11a8 8 0 1 1-16 0 8 8 0 0 1 16 0",
  arrow: "M5 12h14m-6-6 6 6-6 6",
  close: "m6 6 12 12M6 18 18 6",
};

function CommandIcon({ name }: { name: keyof typeof paths }) {
  return <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]} /></svg>;
}

export default function WorkspaceQuickJump({ href }: { href(view: WorkspaceView): string }) {
  const navigate = useWorkspaceNavigation();
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  const term = query.trim().normalize("NFC").toLowerCase();
  const matches = destinations.filter(({ label, description }) => `${label} ${description}`.toLowerCase().includes(term));

  useEffect(() => {
    function openWithShortcut(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || !(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== "k") return;
      if (open) {
        event.preventDefault();
        setOpen(false);
        return;
      }
      if (document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')) return;
      event.preventDefault();
      if (document.activeElement === document.body) trigger.current?.focus();
      setQuery("");
      setOpen(true);
    }
    window.addEventListener("keydown", openWithShortcut);
    return () => window.removeEventListener("keydown", openWithShortcut);
  }, [open]);

  return <>
    <Button ref={trigger} variant="ghost" className="workspace-quick-jump-trigger" aria-label="빠른 이동" aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? id : undefined} aria-keyshortcuts="Control+K Meta+K" onClick={() => { setQuery(""); setOpen(true); }}>
      <CommandIcon name="search" />
      <span>빠른 이동</span>
      <kbd aria-hidden="true">Ctrl / ⌘ K</kbd>
    </Button>
    <Dialog id={id} open={open} onClose={setOpen} className="workspace-quick-jump-dialog">
      <DialogBackdrop className="workspace-quick-jump-backdrop" />
      <div className="workspace-quick-jump-position">
        <DialogPanel className="workspace-quick-jump-panel" onKeyDownCapture={event => {
          if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
          event.preventDefault();
          event.stopPropagation();
          setOpen(false);
        }}>
          <header className="workspace-quick-jump-heading">
            <DialogTitle as="h2">빠른 이동</DialogTitle>
            <Button variant="ghost" className="workspace-quick-jump-close" aria-label="빠른 이동 닫기" onClick={() => setOpen(false)}>
              <CommandIcon name="close" />
            </Button>
          </header>
          <Combobox<WorkspaceView> immediate onChange={view => {
            if (!view) return;
            setOpen(false);
            void navigate(href(view));
          }}>
            <div className="workspace-quick-jump-search">
              <CommandIcon name="search" />
              <ComboboxInput aria-label="이동할 메뉴 검색" autoFocus autoComplete="off" className="workspace-quick-jump-input" placeholder="메뉴 이름을 입력하세요" onChange={event => setQuery(event.target.value)} />
            </div>
            <ComboboxOptions static modal={false} className="workspace-quick-jump-results" aria-label="이동할 메뉴">
              {matches.map(({ view, label, description }) => (
                <ComboboxOption key={view} value={view} className="workspace-quick-jump-option">
                  <span>{label}<small>{description}</small></span>
                  <CommandIcon name="arrow" />
                </ComboboxOption>
              ))}
            </ComboboxOptions>
            {matches.length === 0 && <p className="workspace-quick-jump-empty" role="status">일치하는 메뉴가 없습니다.</p>}
          </Combobox>
          <footer className="workspace-quick-jump-hints" aria-hidden="true"><span>↑ ↓ 이동</span><span>Enter 선택</span><span>Esc 닫기</span></footer>
        </DialogPanel>
      </div>
    </Dialog>
  </>;
}
