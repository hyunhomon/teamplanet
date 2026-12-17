import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/_professor/password-reset")({
  head: () => ({ meta: [{ title: "교수 비밀번호 재설정 · TeamPlanet" }] }),
});
