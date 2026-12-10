import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import StudentInquiries from "../components/StudentInquiries";

export const Route = createFileRoute("/_student/inquiries")({
  head: () => ({ meta: [{ title: "본인 문의 · TeamPlanet" }] }),
  component: InquiriesPage,
});

function InquiriesPage() {
  return (
    <>
      <ClientOnly fallback={<p role="status">본인 문의 안내를 확인하고 있습니다.</p>}>
        <StudentInquiries />
      </ClientOnly>
      <noscript><p className="form-error">JavaScript를 사용할 수 없으면 담당 교수 이메일로 문의하세요.</p></noscript>
    </>
  );
}
