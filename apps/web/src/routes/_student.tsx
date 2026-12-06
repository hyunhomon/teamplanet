import { createFileRoute, Outlet } from "@tanstack/react-router";
import BrandLink from "../components/BrandLink";
import "../styles/public.css";

export const Route = createFileRoute("/_student")({
  head: () => ({ meta: [
    { name: "robots", content: "noindex,nofollow" },
    { name: "referrer", content: "no-referrer" },
  ] }),
  headers: () => ({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" }),
  component: StudentPage,
});

function StudentPage() {
  return (
    <div className="student-page">
      <header className="public-masthead">
        <div className="public-frame public-masthead-inner">
          <BrandLink />
          <span className="student-audience">학생용</span>
        </div>
      </header>
      <main className="public-frame student-main"><Outlet /></main>
    </div>
  );
}
