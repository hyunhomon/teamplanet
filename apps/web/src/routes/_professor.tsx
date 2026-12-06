import { createFileRoute, Outlet } from "@tanstack/react-router";
import BrandLink from "../components/BrandLink";
import ProfessorWorkspace from "../components/ProfessorWorkspace";
import "../styles/public.css";

type ProfessorSearch = { view?: string; course?: string; team?: string; run?: string; slack?: string };

export const Route = createFileRoute("/_professor")({
  validateSearch: (search): ProfessorSearch => ({
    view: optionalString(search.view),
    course: optionalString(search.course),
    team: optionalString(search.team),
    run: optionalString(search.run),
    slack: optionalString(search.slack),
  }),
  head: () => ({ meta: [{ name: "robots", content: "noindex" }] }),
  headers: () => ({ "Cache-Control": "no-store", "Referrer-Policy": "same-origin" }),
  component: ProfessorPage,
});

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function ProfessorPage() {
  return (
    <div className="workspace-shell">
      <a className="skip-link" href="#main-content">본문으로 이동</a>
      <div className="workspace-page">
        <ProfessorWorkspace><BrandLink /></ProfessorWorkspace>
        <Outlet />
        <noscript><p className="form-error">로그인 상태를 확인하려면 브라우저에서 JavaScript를 켜 주세요.</p></noscript>
      </div>
    </div>
  );
}
