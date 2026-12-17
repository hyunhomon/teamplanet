import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Link, useLocation } from "@tanstack/react-router";
import { AuthController } from "../lib/auth";
import SetupWizard from "./SetupWizard";
import AnalysisDashboard from "./AnalysisDashboard";
import { WorkspaceAuthFrame, WorkspaceFrame, workspacePages } from "./WorkspaceFrame";
import WorkspaceOverview from "./WorkspaceOverview";
import { Button } from "./ui";
import ProfessorAuthForm, { secondsUntil } from "./ProfessorAuthForm";
import { setupLocation, workspaceFragment, workspaceHref, type WorkspaceView } from "../lib/setup";
import { useWorkspaceNavigation } from "./WorkspaceLink";

export default function ProfessorWorkspace() {
  const [controller] = useState(() => new AuthController());
  const signedOut = useCallback(() => controller.resetSession("세션이 만료되었습니다. 다시 로그인해 주세요."), [controller]);
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  const route = useLocation();
  const purpose = route.pathname === "/signup" ? "signup" : route.pathname === "/password-reset" ? "reset" : null;
  const previousPath = useRef(route.pathname);
  const location = setupLocation(route.searchStr);
  const hash = workspaceFragment(route.hash ? `#${route.hash}` : "");
  const go = useWorkspaceNavigation();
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
    if (previousPath.current === route.pathname) return;
    previousPath.current = route.pathname;
    const { phase, pending } = controller.getSnapshot();
    if (phase === "code" || phase === "password" || pending === "request") controller.changeEmail();
  }, [controller, route.pathname]);

  useEffect(() => {
    if (route.pathname !== "/login" && route.pathname !== "/workspace" && !purpose) return;
    if (state.phase === "authenticated") {
      void go("/workspace" + location.search + hash, true);
      document.title = `${workspacePages[location.view].title} · TeamPlanet`;
    } else if (state.phase === "signed_out" && route.pathname === "/workspace") {
      void go("/login" + location.search + hash, true);
    }
  }, [state.phase, route.href, route.pathname, purpose, location.search, location.view, hash, go]);

  const replaceSelection = useCallback((href: string) => { void go(href + hash, true); }, [go, hash]);

  const logout = async () => {
    if (await controller.logout()) channel.current?.postMessage("signed-out");
  };
  const retrySeconds = secondsUntil(state.retryAt, state.now);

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

  if (state.phase === "checking" || state.phase === "authenticated") return <WorkspaceAuthFrame>
    <div className="sr-only" role="status">{state.pending === "logout" ? "로그아웃 중" : "로그인 상태 확인 중"}</div>
  </WorkspaceAuthFrame>;

  if (state.phase === "unavailable" || state.phase === "logout_failed") return <WorkspaceAuthFrame>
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

  const destination = location.search + hash;
  return <WorkspaceAuthFrame>
    <ProfessorAuthForm key={route.pathname} controller={controller} state={state}
      purpose={purpose} destination={destination} onPasswordSaved={() => void go("/login" + destination, true)} />
  </WorkspaceAuthFrame>;
}
