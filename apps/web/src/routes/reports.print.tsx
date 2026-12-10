import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import BrandLink from "../components/BrandLink";
import StudentReport from "../components/StudentReport";
import "../styles/public.css";

export const Route = createFileRoute("/reports/print")({
  head: () => ({ meta: [
    { title: "학생 피드백 · TeamPlanet" },
    { name: "robots", content: "noindex,nofollow" },
    { name: "referrer", content: "no-referrer" },
  ] }),
  headers: () => ({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" }),
  component: ReportPage,
});

function ReportPage() {
  return (
    <div className="report-shell">
      <header className="public-masthead report-masthead">
        <div className="public-frame public-masthead-inner"><BrandLink /></div>
      </header>
      <ClientOnly fallback={<p className="public-frame" role="status">교수 권한과 현재 근거를 확인하고 있습니다.</p>}>
        <StudentReport />
      </ClientOnly>
      <noscript><p className="public-frame form-error">교수 권한과 원문을 검증하려면 JavaScript를 켜 주세요.</p></noscript>
    </div>
  );
}
