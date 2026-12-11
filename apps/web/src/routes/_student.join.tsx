import { ClientOnly, createFileRoute } from "@tanstack/react-router";
import StudentJoin from "../components/StudentJoin";

export const Route = createFileRoute("/_student/join")({
  head: () => ({ meta: [{ title: "수업 참여 · TeamPlanet" }] }),
  component: JoinPage,
});

function JoinPage() {
  return (
    <>
      <ClientOnly fallback={<p role="status">QR을 확인하고 있습니다.</p>}>
        <StudentJoin />
      </ClientOnly>
      <noscript><p className="form-error">JavaScript를 켜 주세요.</p></noscript>
    </>
  );
}
