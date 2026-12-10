import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode, type SubmitEvent } from "react";
import { Link, useLocation } from "@tanstack/react-router";
import { AuthController } from "../lib/auth";
import SetupWizard from "./SetupWizard";
import AnalysisDashboard from "./AnalysisDashboard";
import { WorkspaceAuthFrame, WorkspaceFrame, workspacePages } from "./WorkspaceFrame";
import WorkspaceOverview from "./WorkspaceOverview";
import { Button, Input } from "./ui";
import { setupLocation, workspaceFragment, workspaceHref, type WorkspaceView } from "../lib/setup";
import { useWorkspaceNavigation } from "./WorkspaceLink";

const secondsUntil = (at: number, now: number) => Math.max(0, Math.ceil((at - now) / 1000));

export default function ProfessorWorkspace({ children: brand }: { children: ReactNode }) {
  const [controller] = useState(() => new AuthController());
  const signedOut = useCallback(() => controller.resetSession("세션이 만료되었습니다. 다시 로그인해 주세요."), [controller]);
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const route = useLocation();
  const location = setupLocation(route.searchStr);
  const hash = workspaceFragment(route.hash ? `#${route.hash}` : "");
  const go = useWorkspaceNavigation();
  const codeInput = useRef<HTMLInputElement>(null);
  const emailInput = useRef<HTMLInputElement>(null);
  const channel = useRef<BroadcastChannel | null>(null);

  useEffect(() => {
    void controller.checkSession();
    const timer = window.setInterval(() => controller.tick(), 1000);
    const recheck = () => {
      if (document.visibilityState === "visible" && controller.getSnapshot().phase === "authenticated") {
        void controller.checkSession();
      }
    };
    const restore = (event: PageTransitionEvent) => { if (event.persisted) void controller.checkSession(); };
    window.addEventListener("focus", recheck);
    document.addEventListener("visibilitychange", recheck);
    window.addEventListener("pageshow", restore);
    if (typeof BroadcastChannel !== "undefined") {
      channel.current = new BroadcastChannel("teamplanet-auth");
      channel.current.onmessage = event => {
        if (event.data === "signed-out") controller.resetSession("다른 탭에서 로그아웃했습니다. 다시 로그인해 주세요.");
      };
    }
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", recheck);
      document.removeEventListener("visibilitychange", recheck);
      window.removeEventListener("pageshow", restore);
      channel.current?.close();
      controller.dispose();
    };
  }, [controller]);

  useEffect(() => {
    if (state.phase === "code") codeInput.current?.focus();
    if (state.phase === "signed_out") { setEmail(""); setCode(""); emailInput.current?.focus(); }
    if (state.phase === "authenticated" || state.phase === "checking") { setEmail(""); setCode(""); }
  }, [state.phase]);

  useEffect(() => {
    // Leaving the professor pages (the logo link to "/") must not be pulled back to /login or /workspace.
    if (route.pathname !== "/login" && route.pathname !== "/workspace") return;
    if (state.phase === "authenticated" || state.phase === "signed_out") {
      const path = state.phase === "authenticated" ? "/workspace" : "/login";
      void go(path + location.search + hash, true);
      document.title = `${state.phase === "authenticated" ? workspacePages[location.view].title : "교수 로그인"} · TeamPlanet`;
    }
  }, [state.phase, route.href, route.pathname, location.search, location.view, hash, go]);

  const replaceSelection = useCallback((href: string) => { void go(href + hash, true); }, [go, hash]);

  const requestCode = (event: SubmitEvent<HTMLFormElement>) => { event.preventDefault(); void controller.requestCode(email); };
  const verifyCode = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    void controller.verifyCode(code).finally(() => { setCode(""); codeInput.current?.focus(); });
  };
  const logout = async () => {
    if (await controller.logout()) channel.current?.postMessage("signed-out");
  };
  const busy = state.pending !== null;
  const retrySeconds = secondsUntil(state.retryAt, state.now);
  const resendSeconds = secondsUntil(Math.max(state.retryAt, Date.parse(state.challenge?.resendAvailableAt ?? "") || 0), state.now);
  const expiresSeconds = secondsUntil(Date.parse(state.challenge?.expiresAt ?? "") || 0, state.now);
  const expiredCode = state.expiredCode || expiresSeconds === 0;

  if (state.phase === "authenticated" && state.session && route.pathname === "/workspace") {
    const { view } = location;
    const currentScope = { courseId: location.courseId, teamId: location.teamId };
    const navigate = (target: WorkspaceView) => workspaceHref(target, target === view ? location : currentScope);
    // Reopen the controller for a history entry, while replacing the selection keeps current work in place.
    const entry = `${state.session.professor.id}:${route.state.__TSR_index}:${view}`;
    return <WorkspaceFrame view={view} href={navigate} logout={() => void logout()}>
      {view === "overview" ? <WorkspaceOverview key={entry} scope={currentScope} onSignedOut={signedOut} /> : view === "analysis"
        ? <AnalysisDashboard key={entry} professorId={state.session.professor.id} initialSelection={location} onSignedOut={signedOut} replaceSelection={replaceSelection} />
        : <SetupWizard key={entry} view={view} initialSelection={location} hash={hash} onSignedOut={signedOut} replaceSelection={replaceSelection} />}
    </WorkspaceFrame>;
  }

  if (state.phase === "checking" || state.phase === "authenticated") return <WorkspaceAuthFrame brand={brand}>
    <div className="sr-only" role="status">{state.pending === "logout" ? "로그아웃 중" : "로그인 상태 확인 중"}</div>
  </WorkspaceAuthFrame>;

  if (state.phase === "unavailable" || state.phase === "logout_failed") return <WorkspaceAuthFrame brand={brand}>
    <section className="auth-card" aria-labelledby="unavailable-title">
      <h1 id="unavailable-title">{state.phase === "logout_failed" ? "로그아웃을 완료하지 못했습니다" : "로그인 상태를 확인하지 못했습니다"}</h1>
      <p className="form-error" role="alert">{state.error}</p>
      {state.phase === "logout_failed" && <p>화면의 계정 정보는 지웠지만 서버의 세션 종료는 확인되지 않았습니다. 로그아웃을 다시 시도해 주세요.</p>}
      <Button disabled={retrySeconds > 0} onClick={() => void (state.phase === "logout_failed" ? logout() : controller.checkSession())}>
        {retrySeconds > 0 ? `${retrySeconds}초 후 다시 시도` : state.phase === "logout_failed" ? "로그아웃 다시 시도" : "다시 확인"}
      </Button>
      <Link className="text-link" to="/">소개 화면으로</Link>
    </section>
  </WorkspaceAuthFrame>;

  return <WorkspaceAuthFrame brand={brand}>
    <section className="auth-card" aria-labelledby="login-title">
      <h1 id="login-title">{state.phase === "code" ? "인증 코드 입력" : "교수 워크스페이스에 로그인"}</h1>
      <p className="auth-description">{state.phase === "code" ? `${state.email} 주소로 인증 코드 발송을 요청했습니다.` : "이메일 인증으로 시작하세요. 처음 인증하면 계정이 만들어집니다."}</p>
      {state.notice && <p className="form-notice" role="status">{state.notice}</p>}
      {state.error && <p id="auth-error" className="form-error" role="alert">{state.error}</p>}
      {state.phase === "signed_out" ? (
        <form onSubmit={requestCode} aria-busy={busy}>
          <label htmlFor="email">이메일</label>
          <Input ref={emailInput} id="email" name="email" type="email" autoComplete="email" maxLength={254} required
            value={email} onChange={event => setEmail(event.target.value)} readOnly={busy}
            aria-describedby={state.error ? "auth-error" : "email-help"} />
          <p id="email-help" className="field-help">인증 코드를 받을 주소를 입력해 주세요.</p>
          <Button type="submit" disabled={busy || retrySeconds > 0}>
            {busy ? "인증 코드 요청 중…" : retrySeconds > 0 ? `${retrySeconds}초 후 요청 가능` : "인증 코드 받기"}
          </Button>
        </form>
      ) : (
        <>
          <form onSubmit={verifyCode} aria-busy={busy}>
            <label htmlFor="otp">인증 코드 6자리</label>
            <Input ref={codeInput} className="otp-input" id="otp" name="code" type="text" inputMode="numeric" autoComplete="one-time-code"
              pattern="[0-9]{6}" minLength={6} maxLength={6} required value={code}
              onChange={event => setCode(event.target.value.replace(/[^0-9]/g, ""))} readOnly={busy || expiredCode}
              aria-describedby={`code-help${state.error ? " auth-error" : ""}`} />
            <p id="code-help" className="field-help">{expiredCode ? "인증 코드가 만료되었습니다. 새 코드를 요청해 주세요." : `유효 시간 ${Math.floor(expiresSeconds / 60)}분 ${expiresSeconds % 60}초`}</p>
            <Button type="submit" disabled={busy || expiredCode || retrySeconds > 0}>
              {state.pending === "verify" ? "로그인 확인 중…" : retrySeconds > 0 ? `${retrySeconds}초 후 확인 가능` : "로그인"}
            </Button>
          </form>
          <div className="auth-actions">
            <Button variant="secondary" disabled={busy || resendSeconds > 0} onClick={() => { setCode(""); void controller.requestCode(state.email); }}>
              {state.pending === "request" ? "인증 코드 요청 중…" : resendSeconds > 0 ? `${resendSeconds}초 후 재전송` : "인증 코드 재전송"}
            </Button>
            <button className="text-button" type="button" onClick={() => { setCode(""); controller.changeEmail(); }}>다른 이메일 사용</button>
          </div>
        </>
      )}
    </section>
  </WorkspaceAuthFrame>;
}
