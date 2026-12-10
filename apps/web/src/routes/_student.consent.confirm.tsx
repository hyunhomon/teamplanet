import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import StudentConsent from "../components/StudentConsent";

export const Route = createFileRoute("/_student/consent/confirm")({
  head: () => ({ meta: [{ title: "학생 동의서 재확인 · TeamPlanet" }] }),
  component: ConsentPage,
});

function ConsentPage() {
  return (
    <>
      <ClientOnly fallback={<p role="status">개인 동의서 안내를 확인하고 있습니다.</p>}>
        <StudentConsent />
      </ClientOnly>
      <noscript><p className="form-error">동의서를 확인하려면 JavaScript를 켜 주세요. 불가능하면 담당 교수에게 문의하세요.</p></noscript>
    </>
  );
}
